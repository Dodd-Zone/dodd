// Actions a project view can be granted (gh-contract 4.6, tests N1-N3): task.get,
// task.update and knowledge.propose, through the same grant binding a host uses. A view
// of ATLAS gets the same out-of-scope answer for ORBIT's work as for work that does not
// exist, task.update needs a current if_updated and cannot move a task, and
// knowledge.propose only proposes, with the view recorded as the origin.
//
//   node --import tsx src/project-actions.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { spawnSync } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { ActionConfirmRequired, ActionError, bindActionGrant, confirmDigest, type ActionActor } from "@dodd/core-lib/actions";
import { taskActionContext, taskGetAction, taskUpdateAction } from "@dodd/tasks/actions";
import { openTaskStore } from "@dodd/tasks";
import { knowledgeProposeAction, projectDataSaveAction, projectFeedReadAction, projectTriggerAction, reviewLink, type ProjectActionContext } from "./actions.ts";
import { refreshFeed } from "./project-feeds.ts";
import { readProjectFile } from "./project-files.ts";
import type { ToolInputSchema } from "@dodd/core-lib/pack-tools";
import { createProjectContextService } from "./index.ts";
import { place } from "@dodd/core-lib/lock-owner";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-actions-")));
const contentDir = path.join(root, "content");
const stateDir = path.join(root, ".dodd");
const put = (relative: string, text: string) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const code = (expected: ActionError["code"]) => (error: unknown) => {
  assert(error instanceof ActionError, String(error));
  assert.equal(error.code, expected);
  assert.deepEqual(Object.keys(error), ["code"], "no detail about the target");
  return true;
};
const parseRefused = code("invalid");
let passed = 0;
const check = async (name: string, run: () => unknown) => { await run(); passed++; console.log(`ok ${passed}: ${name}`); };

try {
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas\n");
  put("content/projects/orbit/project.yaml", "version: 1\nkey: ORBIT\nname: Orbit\n");
  const atlasGuide = put("content/projects/atlas/README.md", "# Atlas\nOriginal guidance.\n");
  const atlasMethod = put("content/projects/atlas/method.md", "Original method.\n");
  const orbitGuide = put("content/projects/orbit/README.md", "# Orbit\nOrbit guidance.\n");
  put("project-context.yaml", [
    "version: 1", "sources:",
    "  - {id: atlas-guide, path: projects/atlas/README.md, owner: ATLAS}",
    "  - {id: atlas-method, path: projects/atlas/method.md, owner: ATLAS}",
    "  - {id: orbit-guide, path: projects/orbit/README.md, owner: ORBIT}", "",
  ].join("\n"));
  const store = openTaskStore({ contentDir, stateDir });
  const atlasTask = store.create({ title: "Atlas task", project: "ATLAS" }, "Notes.");
  const orbitTask = store.create({ title: "Orbit task", project: "ORBIT" });
  const loose = store.create({ title: "No project" });
  const service = createProjectContextService({ workspaceRoot: root });
  const digestOf = (sourceId: string, project = "ATLAS") => service.read({ project, sourceId }).source.provenance!.digest;

  // The host builds the actor from its grant store, never from the request.
  let grant: Extract<ActionActor, { kind: "granted" }> | null = {
    kind: "granted", id: "view:ATLAS/app", workspace: contentDir, projects: ["ATLAS"],
    actions: ["task.get", "task.update", "knowledge.propose"],
  };
  const { actor: _, ...taskScope } = taskActionContext({ contentDir, stateDir }, null);
  const view = {
    get: bindActionGrant(taskGetAction, taskScope, () => grant),
    update: bindActionGrant(taskUpdateAction, taskScope, () => grant),
    propose: bindActionGrant(knowledgeProposeAction, { workspace: contentDir, workspaceRoot: root }, () => grant),
  };
  const bytes = (file: string) => fs.readFileSync(file);

  check("N1 ATLAS's view reads and updates only ATLAS tasks; ORBIT, unfiled and missing tasks get one answer", () => {
    assert.equal(view.get.invoke({ id: atlasTask.id }).value.id, atlasTask.id);
    const orbitFile = path.join(contentDir, orbitTask.path), before = bytes(orbitFile);
    for (const id of [orbitTask.id, loose.id, "T-9999", orbitTask.key!]) {
      assert.throws(() => view.get.invoke({ id }), code("out-of-scope"));
      assert.throws(() => view.update.invoke({ id, if_updated: orbitTask.updated, patch: { title: "Taken" } }), code("out-of-scope"));
    }
    assert.deepEqual(bytes(orbitFile), before);
  });

  check("N1 ATLAS's view cannot propose on an ORBIT source; the answer equals a source that does not exist", () => {
    const stateBefore = fs.existsSync(path.join(stateDir, "knowledge-updates")) ? fs.readdirSync(path.join(stateDir, "knowledge-updates")).length : 0;
    let orbit: unknown, missing: unknown;
    try { view.propose.invoke({ sourceId: "orbit-guide", expectedDigest: digestOf("orbit-guide", "ORBIT"), text: "# Orbit\nTaken.\n", reason: "Cross-project." }); } catch (e) { orbit = e; }
    try { view.propose.invoke({ sourceId: "no-such-source", expectedDigest: "0".repeat(64), text: "x\n", reason: "Guess." }); } catch (e) { missing = e; }
    assert(code("out-of-scope")(orbit));
    assert.deepEqual(orbit, missing);
    assert.equal(fs.readFileSync(orbitGuide, "utf8"), "# Orbit\nOrbit guidance.\n");
    const stateAfter = fs.existsSync(path.join(stateDir, "knowledge-updates")) ? fs.readdirSync(path.join(stateDir, "knowledge-updates")).length : 0;
    assert.equal(stateAfter, stateBefore);
  });

  check("N1 the grant is read on every call: another workspace, a missing action or a revoke refuses at once", () => {
    const current = grant!;
    grant = { ...current, workspace: path.join(root, "elsewhere") };
    assert.throws(() => view.get.invoke({ id: atlasTask.id }), code("out-of-scope"));
    grant = { ...current, actions: ["task.get"] };
    assert.equal(view.update.available(), false);
    assert.throws(() => view.update.invoke({ id: atlasTask.id, if_updated: atlasTask.updated, patch: { title: "x" } }), code("out-of-scope"));
    assert.throws(() => view.propose.invoke({ sourceId: "atlas-guide", expectedDigest: digestOf("atlas-guide"), text: "x\n", reason: "r" }), code("out-of-scope"));
    grant = { ...current, projects: ["ATLAS", "ORBIT"] };
    assert.throws(() => view.propose.invoke({ sourceId: "atlas-guide", expectedDigest: digestOf("atlas-guide"), text: "x\n", reason: "r" }), code("out-of-scope"));
    grant = null;
    assert.throws(() => view.update.invoke({ id: atlasTask.id, if_updated: atlasTask.updated, patch: { title: "x" } }), code("unauthenticated"));
    grant = current;
    // The write actions are for granted views only; the local transports keep their own routes.
    assert.throws(() => taskUpdateAction.invoke({ ...taskScope, actor: { kind: "dashboard" } }, { id: atlasTask.id, if_updated: atlasTask.updated, patch: { title: "x" } }), code("out-of-scope"));
    assert.throws(() => knowledgeProposeAction.invoke({ workspace: contentDir, workspaceRoot: root, actor: { kind: "local-mcp" } }, { sourceId: "atlas-guide", expectedDigest: digestOf("atlas-guide"), text: "x\n", reason: "r" }), code("out-of-scope"));
  });

  check("N2 task.update needs if_updated, refuses a stale one, and cannot change the project or the task's links", () => {
    const file = path.join(contentDir, atlasTask.path), before = bytes(file);
    assert.throws(() => view.update.invoke({ id: atlasTask.id, patch: { title: "No revision" } }), parseRefused);
    assert.throws(() => view.update.invoke({ id: atlasTask.id, if_updated: "2000-01-01T00:00:00.000Z", patch: { title: "Stale" } }), code("stale"));
    for (const patch of [{ project: "ORBIT" }, { project: null }, { links: ["missions/m1"] }, { refs: ["roadmaps/r1"] }, { sessions: ["s1"] }, { worktree: "x" }, { title: "ok", project: "ORBIT" }]) {
      assert.throws(() => view.update.invoke({ id: atlasTask.id, if_updated: atlasTask.updated, patch }), parseRefused, JSON.stringify(patch));
    }
    assert.throws(() => view.update.invoke({ id: atlasTask.id, if_updated: atlasTask.updated, patch: { status: "no-such-status" } }), code("invalid"));
    assert.deepEqual(bytes(file), before);
    const done = view.update.invoke({ id: atlasTask.id, if_updated: atlasTask.updated, patch: { title: "Atlas task, renamed", body: "New notes." } });
    assert.equal(done.value.title, "Atlas task, renamed");
    assert.equal(done.value.project, "ATLAS");
    assert.deepEqual(done.receipt, { action: "task.update", target: atlasTask.id, revision: done.value.updated });
    assert.notEqual(done.value.updated, atlasTask.updated);
    // The revision the view used is now stale.
    assert.throws(() => view.update.invoke({ id: atlasTask.id, if_updated: atlasTask.updated, patch: { title: "Again" } }), code("stale"));
    // A task the owner moves to ORBIT leaves the view's reach.
    store.update(atlasTask.id, { project: "ORBIT" });
    assert.throws(() => view.update.invoke({ id: atlasTask.id, if_updated: store.get(atlasTask.id)!.updated, patch: { title: "Gone" } }), code("out-of-scope"));
    store.update(atlasTask.id, { project: "ATLAS" });
  });

  check("N3 knowledge.propose records a proposal from the view and never applies it", () => {
    const before = fs.readFileSync(atlasGuide, "utf8");
    assert.throws(() => view.propose.invoke({ project: "ORBIT", sourceId: "atlas-guide", expectedDigest: digestOf("atlas-guide"), text: "x\n", reason: "r" }), parseRefused);
    assert.throws(() => view.propose.invoke({ localPath: root, sourceId: "atlas-guide", expectedDigest: digestOf("atlas-guide"), text: "x\n", reason: "r" }), parseRefused);
    assert.throws(() => view.propose.invoke({ sourceId: "atlas-guide", expectedDigest: "0".repeat(64), text: "# Atlas\nStale.\n", reason: "r" }), code("stale"));
    assert.throws(() => view.propose.invoke({ sourceId: "atlas-guide", expectedDigest: digestOf("atlas-guide"), text: before, reason: "Unchanged." }), code("invalid"));
    const made = view.propose.invoke({ sourceId: "atlas-guide", expectedDigest: digestOf("atlas-guide"), text: "# Atlas\nGuidance from the view.\n", reason: "The view's suggestion." });
    assert.deepEqual(Object.keys(made.value).sort(), ["id", "project", "review", "status"]);
    assert.equal(made.value.project, "ATLAS");
    assert.equal(made.value.review, reviewLink("ATLAS", made.value.id));
    const review = service.getUpdate({ project: "ATLAS", proposalId: made.value.id });
    assert.equal((review as { origin?: string }).origin, "view:ATLAS/app");
    assert.equal(review.status, "proposed");
    assert.equal(fs.readFileSync(atlasGuide, "utf8"), before, "the source is unchanged");
    assert(!fs.existsSync(path.join(stateDir, "knowledge-updates", `${made.value.id}.receipt.json`)), "no receipt");
    const stored = JSON.parse(fs.readFileSync(path.join(stateDir, "knowledge-updates", `${made.value.id}.json`), "utf8"));
    assert.deepEqual(stored.evidence, { projects: ["ATLAS"], linkedProjects: [], localPaths: [] }, "the project is the grant's; no path");
    // A related set goes through the same action.
    const set = view.propose.invoke({ reason: "Both files.", files: [
      { sourceId: "atlas-guide", expectedDigest: digestOf("atlas-guide"), text: "# Atlas\nSet guidance.\n" },
      { sourceId: "atlas-method", expectedDigest: digestOf("atlas-method"), text: "Set method.\n" },
    ] });
    assert.equal((service.getUpdate({ project: "ATLAS", proposalId: set.value.id }) as { origin?: string }).origin, "view:ATLAS/app");
    assert.equal(fs.readFileSync(atlasMethod, "utf8"), "Original method.\n");
    // An agent's proposal through the service carries no origin.
    const agent = service.proposeUpdate({ project: "ATLAS", sourceId: "atlas-method", expectedDigest: digestOf("atlas-method"), text: "Agent method.\n", reason: "Agent." });
    assert.equal((service.getUpdate({ project: "ATLAS", proposalId: agent.id }) as { origin?: string }).origin, undefined);
  });

  // ---- G6b: saves, feeds and triggers, with the capability set a host computes.
  const notes: ToolInputSchema = { type: "object", properties: { text: { type: "string", maxLength: 4000 } }, required: ["text"], additionalProperties: false };
  const empty: ToolInputSchema = { type: "object", properties: {}, additionalProperties: false };
  const hits: { auth?: string; body: string }[] = [];
  const server = http.createServer((req, res) => { let b = ""; req.on("data", (c) => { b += c; }); req.on("end", () => { hits.push({ auth: req.headers.authorization, body: b }); res.writeHead(204); res.end(); }); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.DODD_FIXTURE_DEPLOY_TOKEN = "deploy-secret-51c0";
  put(".dodd/machine.yaml", JSON.stringify({ version: 1, providers: { http: {
    btc: { kind: "feed", url: `${base}/price.json`, projects: ["ATLAS"], allowLoopback: true },
    orbitfeed: { kind: "feed", url: `${base}/o.json`, projects: ["ORBIT"], allowLoopback: true },
    deploy: { kind: "trigger", url: `${base}/hooks/deploy?sig=hidden`, projects: ["ATLAS"], allowLoopback: true, effect: "Starts the staging deploy", headers: { Authorization: { env: "DODD_FIXTURE_DEPLOY_TOKEN" } } },
  } } }));
  let viewCaps: NonNullable<ProjectActionContext["view"]> = { saves: { notes }, feeds: ["btc", "orbitfeed"], triggers: { deploy: empty } };
  let confirmed: string | undefined;
  const hostScope = () => ({ workspace: contentDir, workspaceRoot: root, view: viewCaps, confirmed });
  const bind = <A extends { available: (c: never) => boolean; invoke: (c: never, i: unknown) => unknown }>(action: A) =>
    ({ invoke: (input: unknown) => (action.invoke as (c: ProjectActionContext, i: unknown) => unknown)({ ...hostScope(), actor: grant }, input) });
  grant = { ...grant!, actions: ["project.data.save", "project.feed.read", "project.trigger"] };
  const save = bind(projectDataSaveAction), feedRead = bind(projectFeedReadAction), trigger = bind(projectTriggerAction);
  const saved = path.join(contentDir, "projects/atlas/_local/app/notes.json");
  const git = (...args: string[]) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });

  await check("N4 project.data.save refuses a schema violation, an oversize body, an ungranted name, a link and a target Git does not ignore", () => {
    git("init", "-q");
    assert.throws(() => save.invoke({ name: "notes", value: { text: "x" } }), code("not-ignored"));
    assert(!fs.existsSync(saved));
    put(".gitignore", "/.dodd/\n**/_local/\n");
    assert.throws(() => save.invoke({ name: "notes", value: { text: 5 } }), code("invalid"));
    assert.throws(() => save.invoke({ name: "notes", value: { text: "x", extra: true } }), code("invalid"));
    assert.throws(() => save.invoke({ name: "notes", value: { text: "x".repeat(4001) } }), code("invalid"));
    viewCaps = { ...viewCaps, saves: { notes: { type: "object", properties: { text: { type: "string" } }, additionalProperties: false } } };
    assert.throws(() => save.invoke({ name: "notes", value: { text: "x".repeat(300 * 1024) } }), code("invalid"));
    viewCaps = { ...viewCaps, saves: { notes } };
    assert.throws(() => save.invoke({ name: "other", value: { text: "x" } }), code("out-of-scope"));
    assert.throws(() => save.invoke({ name: "../notes", value: { text: "x" } }), parseRefused);
    // A save with no value never writes text that is not JSON, even when every property is optional.
    viewCaps = { ...viewCaps, saves: { notes: { type: "object", properties: { text: { type: "string" } }, additionalProperties: false } } };
    assert.throws(() => save.invoke({ name: "notes" }), parseRefused);
    viewCaps = { ...viewCaps, saves: { notes } };
    assert(!fs.existsSync(saved));
    const first = save.invoke({ name: "notes", value: { text: "First note." } }) as { value: { revision: string } };
    assert.deepEqual(JSON.parse(fs.readFileSync(saved, "utf8")), { text: "First note." });
    assert.throws(() => save.invoke({ name: "notes", value: { text: "Late." }, ifRevision: "none" }), code("stale"));
    save.invoke({ name: "notes", value: { text: "Second." }, ifRevision: first.value.revision });
    assert.throws(() => save.invoke({ name: "notes", value: { text: "Third." }, ifRevision: first.value.revision }), code("stale"));
    // A lock whose process is gone is taken over, also one without a place (Dodd up to 0.66.3). One of another system on
    // this workspace stays: that its process number means nothing here says nothing about it.
    const lock = path.join(root, ".dodd/locks/project-saves.lock");
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const under = (holder: object) => { fs.writeFileSync(lock, JSON.stringify(holder)); return save.invoke({ name: "notes", value: { text: "Second." } }); };
    under({ pid: gone });
    under({ pid: gone, at: place() });
    assert(!fs.existsSync(lock));
    assert.throws(() => under({ pid: gone, at: "another-system this-pc" }), code("stale"));
    assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).at, "another-system this-pc");
    // Two minutes old: no save takes that long, so it was left behind.
    const old = new Date(Date.now() - 120_000);
    fs.utimesSync(lock, old, old);
    save.invoke({ name: "notes", value: { text: "Second." } });
    assert(!fs.existsSync(lock));
    const during = (step: () => void, run: () => unknown) => {
      const open = fs.openSync;
      fs.openSync = ((...args: Parameters<typeof open>) => { if (/notes\.json\..*\.tmp$/.test(String(args[0]))) step(); return open(...args); }) as typeof open;
      syncBuiltinESMExports();
      try { return run(); } finally { fs.openSync = open; syncBuiltinESMExports(); }
    };
    // The lock names its place while the save writes. One of a process that runs here stays while it is new.
    let held = "";
    during(() => { held = fs.readFileSync(lock, "utf8"); }, () => save.invoke({ name: "notes", value: { text: "Second." } }));
    assert.deepEqual([JSON.parse(held).pid, JSON.parse(held).at], [process.pid, place()]);
    if (process.platform === "linux") assert.equal(JSON.parse(held).boot, fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim());
    const left = (holder: object | string, secondsAgo: number) => { fs.writeFileSync(lock, typeof holder === "string" ? holder : JSON.stringify(holder)); const at = new Date(Date.now() - secondsAgo * 1000); fs.utimesSync(lock, at, at); };
    const saves = (text: string) => { save.invoke({ name: "notes", value: { text } }); assert.equal(JSON.parse(fs.readFileSync(saved, "utf8")).text, text); };
    const refused = () => { const before = fs.readFileSync(saved, "utf8"); assert.throws(() => save.invoke({ name: "notes", value: { text: "Late." } }), code("stale")); assert.equal(fs.readFileSync(saved, "utf8"), before); };
    const there = { pid: gone, at: "another-system this-pc" };
    left({ pid: process.ppid, at: place() }, 50);
    refused();
    // 50 seconds are not enough for one of another system either.
    left(there, 50);
    refused();
    // A process number that runs here can be another program's by now, and a container that starts again gives its program the same one.
    for (const pid of [process.ppid, process.pid]) { left({ pid, at: place() }, 120); saves(`Number ${pid === process.pid ? "of its own" : "used again"}.`); }
    left(there, 70);
    saves("Seventy seconds are enough.");
    // The clock was set back since: a lock, one without a text and a takeover guard that are dated ahead don't block for good.
    left(there, -10_800);
    saves("Dated ahead.");
    left("", -10_800);
    saves("Empty and dated ahead.");
    left({ pid: gone, at: place() }, 0);
    fs.writeFileSync(`${lock}.takeover`, "1\n");
    fs.utimesSync(`${lock}.takeover`, new Date(Date.now() + 10_800_000), new Date(Date.now() + 10_800_000));
    saves("Guard dated ahead.");
    // This system's clock is wrong: a new lock of another system is still new, and an old one old.
    const now = Date.now;
    for (const [off, age] of [[120_000, 0], [-10_800_000, 120]]) {
      left(there, age);
      Date.now = () => now() + off;
      try { if (age) saves("Own clock behind."); else refused(); } finally { Date.now = now; }
    }
    // Nor is a takeover guard that another process has just made taken for an old one: the save waits until it is gone.
    const wait = Atomics.wait, guard = `${lock}.takeover`;
    for (const off of [120_000, -120_000]) {
      left({ pid: gone, at: place() }, 0);
      fs.writeFileSync(guard, "1\n");
      let waited = false;
      Atomics.wait = (() => { waited ||= fs.existsSync(guard); fs.rmSync(guard, { force: true }); return "timed-out"; }) as typeof wait;
      Date.now = () => now() + off;
      try { saves(`Guard, ${off}.`); } finally { Date.now = now; Atomics.wait = wait; }
      assert(waited);
    }
    // Another machine with the same name and place is told apart by its start.
    if (process.platform === "linux") { left({ pid: gone, at: place(), boot: "another-start" }, 0); refused(); }
    fs.rmSync(lock, { force: true });
    // Paused for so long that another save took the lock, before its temporary file is made or right before the rename: it is told, and the other's file and lock stay.
    const theirs = JSON.stringify({ pid: process.ppid, at: place(), token: "theirs" });
    const beforeText = fs.readFileSync(saved, "utf8");
    assert.throws(() => during(() => fs.writeFileSync(lock, theirs), () => save.invoke({ name: "notes", value: { text: "Too late." } })), code("stale"));
    assert.deepEqual([fs.readFileSync(saved, "utf8"), fs.readFileSync(lock, "utf8")], [beforeText, theirs]);
    fs.rmSync(lock);
    const rename = fs.renameSync;
    let paused = true;
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
      if (paused && /notes\.json\..*\.tmp$/.test(String(from))) { paused = false; const at = new Date(Date.now() - 120_000); fs.utimesSync(lock, at, at); saves("The later one."); }
      return rename(from, to);
    }) as typeof rename;
    syncBuiltinESMExports();
    try { assert.throws(() => save.invoke({ name: "notes", value: { text: "Too late." } }), code("stale")); } finally { fs.renameSync = rename; syncBuiltinESMExports(); }
    assert.equal(JSON.parse(fs.readFileSync(saved, "utf8")).text, "The later one.");
    // The paused one goes on so late that it drops the unfinished file of the one that has the lock now: that one is told to save again, not that it has no right.
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { if (/notes\.json\..*\.tmp$/.test(String(from))) fs.rmSync(from); return rename(from, to); }) as typeof rename;
    syncBuiltinESMExports();
    try { refused(); } finally { fs.renameSync = rename; syncBuiltinESMExports(); }
    // A file that is replaced right after it was opened (another save) is read as it was, not refused. Windows doesn't replace a file that is open.
    const fstat = fs.fstatSync, was = fs.readFileSync(saved, "utf8");
    if (process.platform !== "win32") fs.fstatSync = ((fd: number) => { fs.writeFileSync(`${saved}.new`, was); fs.renameSync(`${saved}.new`, saved); return fstat(fd); }) as typeof fstat;
    try { assert.equal(readProjectFile(path.join(contentDir, "projects/atlas"), "_local/app/notes.json", 1000).bytes.toString("utf8"), was); } finally { fs.fstatSync = fstat; }
    // One with a second name (a hard link) can be a file of another place: it isn't read.
    fs.linkSync(saved, `${saved}.twin`);
    assert.throws(() => readProjectFile(path.join(contentDir, "projects/atlas"), "_local/app/notes.json", 1000), (e: unknown) => (e as { code?: string }).code === "invalid");
    fs.rmSync(`${saved}.twin`);
    // A paused save that still gets its rename in, right before its unfinished file would go: the next one sees that revision.
    const seen = createHash("sha256").update(fs.readFileSync(saved)).digest("hex"), unfinished = `${saved}.1.1.tmp`, remove = fs.rmSync;
    fs.writeFileSync(unfinished, '{"text":"Just in time."}\n');
    fs.rmSync = ((file: fs.PathLike, options?: fs.RmOptions) => { if (String(file) === unfinished) fs.renameSync(unfinished, saved); return remove(file, options); }) as typeof remove;
    syncBuiltinESMExports();
    try { assert.throws(() => save.invoke({ name: "notes", value: { text: "Too early." }, ifRevision: seen }), code("stale")); } finally { fs.rmSync = remove; syncBuiltinESMExports(); }
    assert.equal(JSON.parse(fs.readFileSync(saved, "utf8")).text, "Just in time.");
    // The folder for old locks can belong to another user (a container's root): a lock that was left is taken over all the same.
    left(there, 120);
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { if (String(from) === lock) throw Object.assign(new Error("no"), { code: "EACCES" }); return rename(from, to); }) as typeof rename;
    try { saves("Old folder of another user."); } finally { fs.renameSync = rename; }
    // ...but not one that another save has made since, while the move was tried.
    left(there, 120);
    const newer = JSON.stringify({ pid: process.ppid, at: place(), token: "newer" });
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { if (String(from) === lock) { fs.writeFileSync(lock, newer); throw Object.assign(new Error("no"), { code: "EACCES" }); } return rename(from, to); }) as typeof rename;
    try { refused(); } finally { fs.renameSync = rename; }
    assert.equal(fs.readFileSync(lock, "utf8"), newer);
    fs.rmSync(lock);
    // Nothing stays behind: no lock, no unfinished file, no file for each save.
    assert.deepEqual([fs.readdirSync(path.dirname(saved)), fs.readdirSync(path.dirname(lock)).filter((n) => n !== "old")], [["notes.json"], []]);
    const olds = () => { try { return fs.readdirSync(path.join(path.dirname(lock), "old")).length; } catch { return 0; } }, count = olds();
    saves("One more.");
    assert.equal(olds(), count);
    // A lock that can't be given back doesn't undo the save.
    const rm = fs.rmSync;
    fs.rmSync = ((file: fs.PathLike, options?: fs.RmOptions) => { if (String(file) === lock) throw Object.assign(new Error("no"), { code: "EROFS" }); return rm(file, options); }) as typeof rm;
    try { saves("Kept."); } finally { fs.rmSync = rm; }
    fs.rmSync(lock);
    // ORBIT's view has its own folder; a _local link out of the project is refused.
    const orbitLocal = path.join(contentDir, "projects/orbit/_local");
    fs.mkdirSync(path.join(root, "outside"), { recursive: true });
    fs.symlinkSync(path.join(root, "outside"), orbitLocal, process.platform === "win32" ? "junction" : "dir");
    const current = grant!;
    grant = { ...current, id: "view:ORBIT/app", projects: ["ORBIT"] };
    try { assert.throws(() => save.invoke({ name: "notes", value: { text: "x" } }), code("out-of-scope")); }
    finally { grant = current; if (process.platform === "win32") fs.rmdirSync(orbitLocal); else fs.unlinkSync(orbitLocal); }
    assert.deepEqual(fs.readdirSync(path.join(root, "outside")), []);
  });

  await check("project.feed.read returns the cached value of a granted feed; ORBIT's feed and an ungranted one are out-of-scope", async () => {
    assert.deepEqual((feedRead.invoke({ name: "btc" }) as { value: unknown }).value, { state: "pending" });
    await refreshFeed(root, "ATLAS", "btc", { fetch: async () => new Response(JSON.stringify({ value: 1, updatedAt: "2026-12-14T08:00:00Z" }), { status: 200 }) });
    assert.equal(((feedRead.invoke({ name: "btc" }) as { value: { state: string } }).value).state, "ok");
    await refreshFeed(root, "ATLAS", "btc", { force: true, fetch: async () => new Response("no", { status: 500 }) });
    const failed = (feedRead.invoke({ name: "btc" }) as { value: { state: string; reason?: string } }).value;
    assert.deepEqual([failed.state, typeof failed.reason, "value" in failed], ["error", "string", false], "a failed request: why, and no value");
    assert.throws(() => feedRead.invoke({ name: "orbitfeed" }), code("out-of-scope"));
    viewCaps = { ...viewCaps, feeds: [] };
    assert.throws(() => feedRead.invoke({ name: "btc" }), code("out-of-scope"));
    viewCaps = { ...viewCaps, feeds: ["btc", "orbitfeed"] };
  });

  await check("N5 project.trigger needs the owner's confirm of this exact input and destination; a frame-made digest or another input is refused", async () => {
    let asked: ActionConfirmRequired | undefined;
    try { trigger.invoke({ name: "deploy", input: {} }); } catch (e) { asked = e as ActionConfirmRequired; }
    assert(asked instanceof ActionConfirmRequired);
    assert.deepEqual(asked.prompt, { action: "project.trigger", destination: `${base}/hooks/deploy`, effect: "Starts the staging deploy" });
    assert(!JSON.stringify(asked.prompt).includes("hidden"), "never the query");
    assert.equal(hits.length, 0, "nothing was sent");
    assert.throws(() => trigger.invoke({ name: "deploy", input: { extra: 1 } }), code("invalid"), "an invalid input is refused before the owner is asked");
    confirmed = confirmDigest("project.trigger", { name: "deploy", input: { other: true } }, `${base}/hooks/deploy`);
    assert.throws(() => trigger.invoke({ name: "deploy", input: {} }), (e) => e instanceof ActionConfirmRequired);
    // A confirmation field in the input itself is not a confirmation.
    confirmed = undefined;
    assert.throws(() => trigger.invoke({ name: "deploy", input: {}, confirmed: asked.digest }), parseRefused);
    assert.equal(hits.length, 0);
    // The digest binds the full URL: a changed query after the click voids it and nothing is sent.
    const machine = (deployUrl: string, projects = ["ATLAS"]) => put(".dodd/machine.yaml", JSON.stringify({ version: 1, providers: { http: {
      btc: { kind: "feed", url: `${base}/price.json`, projects: ["ATLAS"], allowLoopback: true },
      orbitfeed: { kind: "feed", url: `${base}/o.json`, projects: ["ORBIT"], allowLoopback: true },
      deploy: { kind: "trigger", url: deployUrl, projects, allowLoopback: true, effect: "Starts the staging deploy", headers: { Authorization: { env: "DODD_FIXTURE_DEPLOY_TOKEN" } } },
    } } }));
    machine(`${base}/hooks/deploy?sig=other`);
    confirmed = asked.digest;
    assert.throws(() => trigger.invoke({ name: "deploy", input: {} }), (e) => e instanceof ActionConfirmRequired && e.digest !== asked!.digest);
    assert.equal(hits.length, 0);
    // The digest binds the project: ORBIT's view gets another digest for the same trigger and input.
    machine(`${base}/hooks/deploy?sig=hidden`, ["ATLAS", "ORBIT"]);
    const atlasGrant = grant!;
    grant = { ...atlasGrant, id: "view:ORBIT/app", projects: ["ORBIT"] };
    confirmed = undefined;
    let orbitAsked: ActionConfirmRequired | undefined;
    try { trigger.invoke({ name: "deploy", input: {} }); } catch (e) { orbitAsked = e as ActionConfirmRequired; }
    assert(orbitAsked instanceof ActionConfirmRequired && orbitAsked.digest !== asked.digest);
    confirmed = asked.digest;
    assert.throws(() => trigger.invoke({ name: "deploy", input: {} }), (e) => e instanceof ActionConfirmRequired, "ATLAS's confirmation does not work for ORBIT");
    grant = atlasGrant;
    machine(`${base}/hooks/deploy?sig=hidden`);
    assert.equal(hits.length, 0);
    // The receipt and result come after the request finished.
    const sent = (await trigger.invoke({ name: "deploy", input: {} })) as { value: unknown; receipt: unknown };
    assert.deepEqual(sent.value, { ok: true, status: 204 });
    assert.deepEqual(sent.receipt, { action: "project.trigger", target: "trigger:ATLAS/deploy", revision: undefined });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].auth, "deploy-secret-51c0");
    assert(!JSON.stringify(sent).includes("deploy-secret"));
    confirmed = undefined;
    const current = grant!;
    grant = { ...current, id: "view:ORBIT/app", projects: ["ORBIT"] };
    assert.throws(() => trigger.invoke({ name: "deploy", input: {} }), code("out-of-scope"));
    grant = current;
  });
  server.close();

  console.log(`Project view actions passed (${passed} checks).`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
