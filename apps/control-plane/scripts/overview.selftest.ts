// @selftest react-server
// Self-test: what Overview shows (lib/pages/overview.ts, lib/data/overview.ts), on a made-up workspace:
//   - its numbers are the shared counts', and the words under them say no more than those do;
//   - Coming up holds the open tasks and dated roadmap steps of the next 7 days, each once;
//   - the runs of 24 hours, the packs, the last backup; a run that ended well but needs a look is "check";
//   - only what is finished, and stayed so, is in "Since yesterday";
//   - a source that is missing is empty; one that is damaged or not allowed is named for its part, by the name the other pages have
//     for it and without a path, the others stay, and the read after the repair is right again;
//   - what only makes the decisions waiting uncertain is said at that number, and no part misses anything;
//   - reading it writes nothing, and reads each task file once.
// Run: node --conditions=react-server --import tsx scripts/overview.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { OverviewPage, OverviewPart } from "../lib/pages/overview";
import type { PageView } from "../lib/pages/page-view";
import { calmZone } from "./lib/calm-zone";

registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

/** A second process, for the store of job runs: it is opened once for the life of a process. */
const child = process.env.OVERVIEW_SELFTEST_WORKSPACE;
const workspace = child ?? fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-overview-")));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", TZ: child ? process.env.TZ : calmZone() });
for (const key of ["DODD_STAGING", "DODD_WORKSPACE", "DODD_GH_ACCOUNTS"]) delete process.env[key];

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text));
};
let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`OK   ${name}`); };
type View = PageView<OverviewPage>;

async function main() {
  const { loadOverviewPage } = await import("../lib/pages/overview");
  // Outside a request nothing is kept between two calls.
  const load = (): Promise<View> => loadOverviewPage();
  if (child) return console.log(`\nVIEW ${JSON.stringify(await load())}`);

  // The jobs are read once for the life of the process, so they come first.
  put("dodd.config.yaml", "moduleRoots: [mods, acme/modules]\njobs:\n  nightly: { enabled: true }\n  digest: { enabled: true }\n  weekly: { enabled: true }\n");
  for (const [job, label] of [["nightly", "Nightly review"], ["digest", "Digest"], ["weekly", "Weekly report"]]) {
    put(`mods/made-up/jobs/${job}/config.yaml`, `name: ${job}\ndescription: Made up.\nfrequency: daily\ntime: "03:00"\ntimezone: UTC\ndisplay: { name: "${label}", label: "N", color: "#22d3ee" }\nrunner: node\nexec: { command: node, args: [run.mjs], base: job }\nallowedTools: []\nmodel: none\ntimeoutMin: 5\nenabled: false\nmanagedBy: jobs\ningestsExternalContent: false\noutput: ops-runs/x.md\n`);
    put(`mods/made-up/jobs/${job}/run.mjs`, "");
  }
  put("mods/made-up/dodd.module.yaml", "name: made-up\n");
  const pack = (version: string) => put("acme/package.json", { name: "acme", version });
  const git = (...args: string[]) => assert.equal(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=fixture", ...args], { cwd: at("acme") }).status, 0, args.join(" "));
  pack("1.2.0");
  put("acme/dodd.pack.yaml", "id: acme\nlabel: Acme\n");
  put("acme/modules/feed/dodd.module.yaml", "name: feed\n");
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "One");
  git("tag", "v1.2.0");

  await check("a new workspace: every number is 0, nothing is missing, and no backup is said to be none", async () => {
    const v = await load();
    assert.equal(v.error, undefined);
    assert.deepEqual([v.waiting.value, v.overdue.value, v.dueToday.value, v.failing.value], [0, 0, 0, 0]);
    assert.deepEqual([v.projects, v.coming, v.done], [{ rows: [], more: 0, quiet: 0, unsure: false }, [], []]);
    assert.deepEqual(v.health, { jobs: { dots: [], ok: 0, ended: 0, trouble: [], idle: "off" }, packs: { names: ["Acme"], behind: [], partial: false }, backup: "none", push: null });
    assert.deepEqual(Object.values(v.missing).flat(), []);
    assert.equal(v.flow!.length, 14);
  });

  const { addDays } = await import("@dodd/tasks/derive");
  const { openTaskStore, askDecision, taskResolver, recordActivity } = await import("@dodd/tasks");
  const { workspaceToday } = await import("../lib/data/tasks");
  const today = workspaceToday(), day = (n: number) => addDays(today, n);
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

  const NAMES = { ATLAS: "Payments platform", ORBIT: "Webhook delivery", NOVA: "Invoice engine", HELIX: "Memory index", PULSE: "Audit log", VERGE: "Key rotation", KITE: "Sandbox", MISTRAL: "Quiet one" };
  const settings = `projects:\n${Object.entries(NAMES).map(([key, name]) => `  - { key: ${key}, name: ${name} }\n`).join("")}`;
  put("content/tasks/settings.yaml", settings);
  const store = openTaskStore({ contentDir: at("content"), stateDir: at(".dodd") });
  const late = store.create({ title: "Late one", project: "ATLAS", due: day(-6) });
  store.create({ title: "Late two", project: "ORBIT", due: day(-1) });
  store.create({ title: "Now", project: "ATLAS", due: today, owner: "ai" });
  const linked = store.create({ title: "Linked to a step", project: "NOVA", due: day(1), owner: "ai" });
  store.create({ title: "Last day", project: "ATLAS", due: day(7) });
  store.create({ title: "Too far", project: "ATLAS", due: day(8) });
  store.create({ title: "Finished early", project: "ATLAS", due: day(2), status: "done" });
  for (const key of ["HELIX", "PULSE", "VERGE", "KITE"]) store.create({ title: `Due in ${key}`, project: key, due: today });
  store.create({ title: "No such project", project: "Some label", due: day(-2) });
  const question = askDecision(at(".dodd"), { question: "Which way?", options: ["Left", "Right"], asked_by: { kind: "task", ref: late.id } }, { resolveTask: taskResolver(store) });
  const STREAM = "content/roadmaps/plan/streams/core.yaml";
  const stream = `stream: core\ntitle: Core\nphases:\n  - id: "1"\n    title: Ship\n    items:\n      - { step: "1.1", title: Cut over, status: doing, due: "${day(3)}", owner: ai }\n      - { step: "1.2", title: Same as the task, status: todo, due: "${day(1)}", task: ${linked.id} }\n      - { step: "1.3", title: Done before, status: done, note: "Proof: seen", due: "${day(3)}" }\n      - { step: "1.4", title: No date, status: todo }\n`;
  put("content/roadmaps/plan/roadmap.yaml", "title: Plan\nstatus: active\nproject: ORBIT\n");
  put(STREAM, stream);
  put("content/roadmaps/other/streams/a.yaml", "stream: a\ntitle: Other\nphases: []\n");

  await check("the numbers are the shared counts', with the line under each", async () => {
    const { loadCounts } = await import("../lib/data/counts");
    const v = await load(), c = await loadCounts();
    assert.deepEqual([v.waiting.value, v.overdue.value, v.dueToday.value], [c.total.waiting.now, c.total.overdue.now, c.total.dueToday.now]);
    assert.deepEqual([v.waiting.value, v.waiting.note], [1, "1 question"]);
    const { dueLine, kindsLine } = await import("../lib/pages/overview");
    const none = { agent: 0, tomorrow: 0 };
    assert.deepEqual([dueLine({ now: 0, partial: false }, none), dueLine({ now: 2, partial: false }, none)], ["0 tomorrow", "of which 0 agent · 0 tomorrow"]);
    assert.deepEqual([dueLine({ now: 0, partial: true }, none), dueLine({ now: 2, partial: true }, none), dueLine({ now: 2, partial: true }, { agent: 1, tomorrow: 3 })], ["", "", "of which 1 agent · 3 tomorrow"], "while a task can't be read, a 0 isn't known");
    assert.equal(kindsLine(Object.entries({ proposal: 9, owner: 6, candidate: 2, feedback: 2, activation: 1, lesson: 1, newer: 1 }).map(([kind, count]) => ({ kind, count }))), "6 actions · 9 ideas · 3 lessons · 2 feedback · 1 approval · 1 other", "what only the owner can do first");
    const { loadReviewPage } = await import("../lib/pages/review");
    const review = await loadReviewPage();
    assert.equal(review.counts.waiting, v.waiting.value, "the page behind the link lists as many");
    assert.deepEqual([v.overdue.value, v.overdue.note], [3, "oldest 6 days"]);
    assert.deepEqual([v.dueToday.value, v.dueToday.note], [5, "of which 1 agent · 1 tomorrow"]);
    assert.equal(v.waiting.change, undefined, "what waited yesterday isn't known for certain");
    assert.equal(typeof v.overdue.change, "number");
    assert.deepEqual(v.flow!.at(-1), { date: today, opened: c.flow!.at(-1)!.opened, closed: 1 });
  });

  await check("six projects in the order of the counts, the rest as a number, and no row for a mere label", async () => {
    const { projects } = await load();
    assert.deepEqual(projects!.rows.slice(0, 2).map((p) => [p.key, p.name, p.open, p.overdue, p.dueToday, p.decisions, p.state]), [["ATLAS", "Payments platform", 4, 1, 1, 1, "Needs attention"], ["ORBIT", "Webhook delivery", 1, 1, 0, 0, "Needs attention"]]);
    assert.equal(projects!.rows.length, 6);
    assert.deepEqual([projects!.more, projects!.quiet, projects!.unsure], [0, 2, false], "NOVA has only a task of tomorrow");
    // The list behind the link begins with the active ones.
    for (const status of ["paused", "archived"]) put(`content/projects/${status}/project.yaml`, `version: 1\nkey: ${status.toUpperCase()}\nname: ${status}\nstatus: ${status}\n`);
    assert.equal((await load()).projects!.quiet, 2, "a paused and an archived one don't count");
    for (const status of ["paused", "archived"]) fs.rmSync(at(`content/projects/${status}`), { recursive: true });
  });

  await check("Coming up: tomorrow to the seventh day, tasks and steps, a step with a listed task only once", async () => {
    const { coming } = await load();
    assert.deepEqual(coming!.map((c) => [c.date, c.key, c.title, c.owner, c.status.is]), [
      [day(1), linked.key, "Linked to a step", "ai", "open"], [day(3), "ORBIT", "Roadmap step: Cut over", "ai", "doing"], [day(7), "ATLAS-3", "Last day", "me", "open"],
    ]);
    assert.deepEqual(coming!.map((c) => c.href), [`/tasks?task=${linked.id}`, "/roadmaps/plan#stream-core", `/tasks?task=${coming![2]!.id}`]);
  });

  const { getJobsService } = await import("../lib/jobs");
  const runs = getJobsService().store;
  const ran = (jobName: string, status: "success" | "failed", hours: number, more: object = {}) => {
    const id = runs.startRun({ jobName, trigger: "cron", startedAt: ago(hours) });
    runs.finishRun(id, { status, endedAt: ago(hours), ...more });
    return id;
  };
  await check("Health: the runs of 24 hours, a failure that leads to its log, and a result that needs a look", async () => {
    ran("nightly", "failed", 30);
    ran("nightly", "success", 20);
    const failed = ran("nightly", "failed", 3);
    ran("nightly", "failed", 2, { error: "refused: run lock busy" });
    const degraded = ran("digest", "success", 5, { degraded: true, deniedTools: ["WebFetch"] });
    ran("digest", "success", 4);
    const v = await load(), jobs = v.health.jobs!;
    assert.deepEqual([...jobs.dots].sort(), ["failed", "ok"], "one for each job: its last run, and a refused run ran nothing");
    assert.deepEqual([jobs.ok, jobs.ended], [2, 4]);
    assert.deepEqual(jobs.trouble.map((t) => [t.label, t.is, t.refused, t.since, t.href]), [["Nightly review", "failed", false, false, `/system?job=nightly&run=${failed}`], ["Digest", "check", true, true, `/system?job=digest&run=${degraded}`]]);
    assert.deepEqual([v.failing.value, v.failing.latest?.label], [1, "Nightly review"]);
  });

  await check("Health: a weekly job's last run counts until it runs again, however old it is", async () => {
    let dots: string[] = [];
    const weekly = async () => { const v = await load(); dots = [...v.health.jobs!.dots].sort(); return [v.failing.value, ...v.health.jobs!.trouble.filter((t) => t.job === "weekly").map((t) => [t.is, t.since, t.href, ...(t.refused ? ["refused"] : []), ...(t.now ? [t.now] : [])])]; };
    const look = ran("weekly", "success", 70, { degraded: true });
    assert.deepEqual(await weekly(), [1, ["check", false, `/system?job=weekly&run=${look}`]]);
    const failed = ran("weekly", "failed", 50), named = ["failed", false, `/system?job=weekly&run=${failed}`];
    assert.deepEqual(await weekly(), [2, named], "the number and Health say the same");
    const again = runs.startRun({ jobName: "weekly", trigger: "cron", startedAt: ago(0) });
    assert.deepEqual(await weekly(), [1, [...named, "running"]], "while it runs again the counts, as Jobs, don't call it failing; Health still names it, and says so");
    assert.deepEqual(dots, ["failed", "failed", "ok"], "and its dot says the same");
    runs.finishRun(again, { status: "success" });
    assert.deepEqual(await weekly(), [1]);
    assert.deepEqual(dots, ["failed", "ok", "ok"]);
  });

  await check("Health: the packs and the last backup", async () => {
    put(".dodd/state-backup.json", { schema: "x", partials: [], last: { dest: at("away"), finishedAt: ago(8), files: 3 } });
    const { health } = await load();
    assert.deepEqual(health.packs, { names: ["Acme"], behind: [], partial: false });
    git("tag", "v1.3.0");
    pack("1.2.1");
    assert.deepEqual((await load()).health.packs, { names: ["Acme"], behind: ["Acme 1.3.0"], partial: false });
    fs.rmSync(at("acme/.git"), { recursive: true });
    pack("1.2.2");
    assert.deepEqual((await load()).health.packs, { names: ["Acme"], behind: null, partial: false }, "without its releases nothing says that it is current");
    assert.equal(Object.keys(health.backup as object).join(), "at", "where the backup is, is not sent to the page");
  });

  await check("a push that was stopped on purpose, until a good one", async () => {
    const STOP = ".dodd/cache/content-push-stop.json", push = async () => (await load()).health.push;
    const own = (...args: string[]) => assert.equal(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=fixture", ...args], { cwd: workspace }).status, 0, args.join(" "));
    assert.equal(await push(), null, "there is no record");
    const stop = { why: "key", files: ["content/inbox/note.md"], more: 0 };
    put(STOP, { ...stop, at: ago(1), selection: ["content"] });
    assert.deepEqual(await push(), stop, "also where the workspace isn't in Git; when it was and what was asked for stay here");
    for (const damaged of ["{", "null", "[]", { why: "key", files: [] }, { at: "soon", why: "key" }, { at: ago(1), why: 7 }]) {
      put(STOP, damaged);
      const v = await load();
      assert.deepEqual([v.health.push, v.missing.health], [null, []], JSON.stringify(damaged));
    }
    put(STOP, { at: ago(1), why: "new", files: [1, "a.md"], more: "x", extra: true });
    assert.deepEqual(await push(), { why: "new", files: ["a.md"], more: 0 });
    const failed = { at: ago(1), since: ago(1), files: [], more: 0, selection: [] };
    put(STOP, failed);
    assert.equal(await push(), null, "one failure that can pass by itself has no reason yet");
    put(STOP, { ...failed, why: "network", since: ago(5) });
    assert.deepEqual(await push(), { why: "network", files: [], more: 0 });
    own("init", "-q", "-b", "main");
    own("commit", "-q", "--allow-empty", "-m", "One");
    own("init", "-q", "--bare", "remote.git");
    own("remote", "add", "origin", at("remote.git"));
    put(STOP, { ...stop, at: ago(-1) });
    own("push", "-q", "origin", "main");
    assert.deepEqual(await push(), stop, "a push from before the stop");
    put(STOP, { ...stop, at: ago(1) });
    assert.equal(await push(), null, "a push by hand after it");
    put(STOP, { ...failed, why: "rights" });
    assert.equal(await push(), null, "also after one that failed");
    own("update-ref", "-m", "fetch origin: fast-forward", "refs/remotes/origin/main", "HEAD");
    // The log of origin/main has whole seconds and the clock can be set back, so a record also says which line was on top.
    const seen = () => spawnSync("git", ["reflog", "show", "--date=unix", "--format=%H %gd %gs", "-n", "1", "refs/remotes/origin/main"], { cwd: workspace, encoding: "utf8" }).stdout.trim();
    const hand = (time: number) => {
      own("commit", "-q", "--allow-empty", "-m", "More");
      assert.equal(spawnSync("git", ["push", "-q", "origin", "main"], { cwd: workspace, env: { ...process.env, GIT_COMMITTER_DATE: `@${time} +0000` } }).status, 0);
    };
    const second = () => Math.floor(Date.now() / 1000);
    const record = () => ({ ...stop, at: new Date().toISOString(), seen: seen() });
    for (const [name, time] of [["in the same second", second()], ["after the clock was set back", second() - 86_400]] as const) {
      put(STOP, record());
      assert.deepEqual(await push(), stop, `nothing was pushed since the record (${name})`);
      hand(time);
      assert.equal(await push(), null, `a push by hand ${name}`);
    }
    hand(second() + 86_400);
    put(STOP, record());
    assert.deepEqual(await push(), stop, "a push from before the clock was set back");
    put(STOP, { ...stop, at: ago(1), seen: "gone from the log" });
    assert.equal(await push(), null, "a line that the log no longer has: the times decide");
    // With log.showSignature Git checks the signature of each entry it lists, which for a long log takes longer than the page waits.
    // Here the one check does: the program that stands for gpg takes 6 s.
    const git = (args: string[], input?: string) => {
      const made = spawnSync("git", args, { cwd: workspace, encoding: "utf8", input });
      assert.equal(made.status, 0, made.stderr);
      return made.stdout.trim();
    };
    const who = "t <fixture> 1 +0000";
    const signed = git(["hash-object", "-t", "commit", "-w", "--stdin"], `tree ${git(["rev-parse", "HEAD^{tree}"])}\nparent ${git(["rev-parse", "HEAD"])}\nauthor ${who}\ncommitter ${who}\n`
      + "gpgsig -----BEGIN PGP SIGNATURE-----\n c2ln\n -----END PGP SIGNATURE-----\n\nSigned\n");
    put(STOP, record());
    git(["update-ref", "refs/heads/main", signed]);
    git(["push", "-q", "origin", "main"]);
    put("slow-gpg", "#!/bin/sh\nsleep 6\n");
    fs.chmodSync(at("slow-gpg"), 0o755);
    git(["config", "gpg.program", at("slow-gpg").replaceAll("\\", "/")]);
    git(["config", "log.showSignature", "true"]);
    assert.equal(await push(), null, "a push by hand of a signed commit, with log.showSignature");
    fs.rmSync(at("slow-gpg"));
    for (const made of [STOP, "remote.git", ".git"]) fs.rmSync(at(made), { recursive: true });
  });

  await check("Since yesterday: only what is finished and stayed so", async () => {
    const log = (event: object, who = { actor: "claude", via: "mcp" }) => fs.appendFileSync(at(`.dodd/activity/${today.slice(0, 7)}.jsonl`), `${JSON.stringify({ ...who, ...event })}\n`);
    fs.mkdirSync(at(".dodd/activity"), { recursive: true });
    const minutes = (n: number) => ago(n / 60);
    log({ at: minutes(50), kind: "task.status", ref: late.id, title: "ATLAS-1 Late one", detail: "todo -> done" });
    log({ at: minutes(49), kind: "task.status", ref: "T-0900", title: "ATLAS-9 By me", detail: "todo -> done" }, { actor: "dashboard", via: "page" });
    log({ at: minutes(48), kind: "task.status", ref: "T-0901", title: "ATLAS-8 Opened again", detail: "todo -> done" });
    log({ at: minutes(47), kind: "task.status", ref: "T-0901", title: "ATLAS-8 Opened again", detail: "done -> doing" });
    log({ at: minutes(46), kind: "task.status", ref: "T-0902", title: "ATLAS-7 Given up", detail: "todo -> dropped" });
    log({ at: minutes(45), kind: "roadmap.step", ref: "plan#core", title: "Cut over", detail: "doing -> done", href: "/roadmaps/plan#stream-core" });
    log({ at: minutes(44), kind: "roadmap.step", ref: "plan#core", title: "Started", detail: "todo -> doing", href: "/roadmaps/plan#stream-core" });
    log({ at: minutes(43), kind: "mission.status", ref: "launch", title: "Launch", detail: "active -> complete" });
    log({ at: ago(30), kind: "mission.status", ref: "old", title: "Too old", detail: "active -> complete" });
    put(".dodd/updates/history/one.json", { schema: 1, source: "updater", state: "updated", attempt: "a1", at: minutes(42), what: ["core 1.0.0 -> 1.1.0"] });
    const { done, missing } = await load();
    assert.deepEqual(missing.done, []);
    assert.deepEqual(done.map((d) => [d.key, d.title, d.href]), [
      [null, "Installed core 1.1.0", "/system?tab=versions"], [null, 'Finished mission "Launch"', "/missions/launch"],
      ["ORBIT", 'Completed "Cut over"', "/roadmaps/plan#stream-core"], ["ATLAS", "Closed ATLAS-1 Late one by Agent", `/tasks?task=${late.id}`],
    ]);
  });

  await check("Since yesterday: everything of the day is read, however much happened", async () => {
    const file = at(`.dodd/activity/${today.slice(0, 7)}.jsonl`), was = fs.readFileSync(file);
    const mine = Array.from({ length: 1_100 }, (_, i) => JSON.stringify({ at: new Date(Date.now() - i * 1_000).toISOString(), actor: "dashboard", via: "page", kind: "task.status", ref: `T-1${String(i).padStart(3, "0")}`, title: `ATLAS-1${i} Mine`, detail: "todo -> done" }));
    fs.appendFileSync(file, `${mine.join("\n")}\n`);
    const { done, missing } = await load();
    assert.deepEqual([done!.map((d) => d.title).includes('Finished mission "Launch"'), missing.done], [true, []]);
    fs.writeFileSync(file, was);
  });

  put("content/projects/moss/project.yaml", "version: 1\nkey: MOSS\nname: Docs site\n");
  await check("reading it writes nothing, and reads each task file at most once", async () => {
    const tree = () => fs.readdirSync(workspace, { recursive: true, encoding: "utf8" }).sort().map((f) => { const s = fs.statSync(at(f)); return `${f}:${s.mtimeMs}:${s.size}`; });
    await load(); // what the first page of a new workspace writes for the menu is not this page's
    // New dates for the task files: the store reads each again, however long the checks above took. It does so every time while a
    // file changed a moment ago, as that may change once more under the same date.
    const some = new Date(Date.now() - 60_000);
    for (const f of fs.readdirSync(at("content/tasks"))) fs.utimesSync(at(`content/tasks/${f}`), some, some);
    await new Promise((go) => setTimeout(go, 2_100));
    const before = tree(), read = fs.readFileSync, seen = new Map<string, number>();
    fs.readFileSync = ((file: string, ...more: []) => {
      if (/T-\d{4}/.test(String(file))) seen.set(String(file), (seen.get(String(file)) ?? 0) + 1);
      return read(file, ...more);
    }) as typeof fs.readFileSync;
    syncBuiltinESMExports();
    try {
      await load();
    } finally {
      fs.readFileSync = read;
      syncBuiltinESMExports();
    }
    assert.deepEqual(tree(), before);
    assert.ok([...seen.values()].every((n) => n === 1), JSON.stringify([...seen]));
    assert.ok(seen.size > 10, "the reads were seen");
  });

  // ---- sources that can't be read

  const { closeContentWatchers } = await import("../lib/content-watch");
  const { recheckContributions } = await import("../lib/data/contributions");
  /** The parts without their clock, to see that the others stay and that all is well again after the repair. */
  const parts = ({ asOf: _asOf, ...v }: View) => JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
  const well = parts(await load());
  const { eachOnce, rowNumbers } = await import("../lib/pages/words");
  /** The alert: each source once. */
  const said = (v: View) => eachOnce(Object.values(v.missing).flat());
  /** `part` names what is missing; `lost`: the fields that may differ meanwhile. */
  const broken = async (name: string, part: OverviewPart, lost: (keyof OverviewPage)[], spoil: () => void, repair: () => void, look: (v: View) => void = () => {}) => {
    await check(name, async () => {
      spoil();
      let v: View;
      try {
        v = await load();
      } finally {
        repair();
      }
      assert.equal(v.error, undefined, "the page stays");
      assert.ok(v.missing[part]?.length, `${part} names what is missing`);
      const words = JSON.stringify(v.missing);
      assert.ok(!words.includes(workspace) && !/EACCES|ENOTDIR|JSON at/.test(words), words);
      // One fault has one name. A tasks folder that may only be listed lets nobody look at the settings in it, which is said of these.
      assert.deepEqual(said(v).map((s) => s.name), name.includes("tasks folder that may only be listed") ? ["Tasks", "Task settings"] : [v.missing[part]![0]!.name], `one name: ${words}`);
      look(v);
      const now = parts(v);
      for (const field of Object.keys(well)) if (field !== "missing" && !lost.includes(field as never)) assert.deepEqual(now[field], well[field], `${field} stays`);
      assert.deepEqual(parts(await load()), well, "the next read is right again");
    });
  };
  const damage = (rel: string, text = "{ not: [valid") => {
    const was = fs.readFileSync(at(rel), "utf8");
    // A write reaches the watchers a moment later; closing them forgets what they kept at once.
    return [text, was].map((now) => () => { closeContentWatchers(); fs.writeFileSync(at(rel), now); }) as [() => void, () => void];
  };
  const forbid = (rel: string, mode = 0) => {
    // Node's folder watcher on Linux throws where nobody can catch it when a folder under it is shut. The right to read a
    // file comes back under open watchers and without a new date, so nothing that was kept meanwhile may be shown after.
    const stat = fs.statSync(at(rel));
    return [mode, stat.mode & 0o777].map((now) => () => { if (now === mode || stat.isDirectory()) closeContentWatchers(); fs.chmodSync(at(rel), now); }) as [() => void, () => void];
  };
  const taskFile = `content/tasks/${fs.readdirSync(at("content/tasks")).find((f) => f.startsWith(late.id))}`;
  const questionFile = `.dodd/decisions/${question.id}.json`;
  const month = `.dodd/activity/${today.slice(0, 7)}.jsonl`;
  const OF_TASKS: (keyof OverviewPage)[] = ["waiting", "overdue", "dueToday", "projects", "coming", "flow", "done"];
  const atLeast = (v: View) => assert.deepEqual([v.overdue.partial, v.overdue.change, v.dueToday.partial], [true, undefined, true], "at least, and not compared");
  const noTasks = (v: View) => assert.deepEqual([v.overdue.value, v.dueToday.value, v.projects, v.coming, v.flow], [null, null, null, null, null]);

  const rowsOf = (v: View, field: "overdue" | "dueToday" | "decisions") => v.projects!.rows.map((p) => rowNumbers(p)[field].count);
  const dueUnsure = (v: View) => { atLeast(v); assert.ok(![...rowsOf(v, "overdue"), ...rowsOf(v, "dueToday")].includes(0), "a project's 0 isn't known either"); assert.deepEqual(v.missing.coming!.map((m) => m.name), ["Tasks"], "what is due may be missing"); };
  const projectsUnsure = (name: string, file: RegExp) => (v: View) => {
    assert.equal(v.projects!.unsure, true);
    assert.deepEqual(v.missing.projects!.map((m) => m.name), [name]);
    assert.match(v.missing.projects![0]!.reason, file);
  };
  const MOSS = "content/projects/moss/project.yaml", CONFIG = "dodd.config.yaml", PACK = "acme/modules/feed/dodd.module.yaml";
  /** A request of a pack may wait unseen: at least, not compared, and the alert of Health says why. */
  const waitingAtLeast = (v: View) => { const { change: _change, ...was } = well.waiting as OverviewPage["waiting"]; assert.deepEqual(v.waiting, { ...was, partial: true }); };
  const noConfig = (v: View) => {
    waitingAtLeast(v);
    assert.deepEqual([v.failing.value, v.failing.latest, v.health.packs], [null, null, null], "not known, and not 0");
    assert.equal(v.failing.note, "", "the alert says why, and the number not once more");
    for (const part of ["numbers", "health"] as const) assert.deepEqual([...new Set(v.missing[part]!.map((m) => m.name))], [CONFIG], "one fault, one name");
  };
  const packLost = (names: string[]) => (v: View) => { waitingAtLeast(v); assert.deepEqual([v.health.packs!.names, v.health.packs!.partial, v.missing.health!.map((m) => m.name)], [names, true, ["Packs"]]); };
  /** The modules are looked at every 2 seconds. */
  const anew = ([spoil, repair]: readonly [() => void, () => void]) => [spoil, repair].map((step) => () => { step(); recheckContributions(); }) as [() => void, () => void];
  /** The same without a new look after the repair: what is open again shows at once. */
  const atOnce = ([spoil, repair]: readonly [() => void, () => void]) => [() => { spoil(); recheckContributions(); }, repair] as [() => void, () => void];
  /** A file's error is kept by its date and size (packages/job-config/src/workspace-config.ts), so here the date changes with the rights. */
  const dated = ([shut, open]: readonly [() => void, () => void]) => [shut, open].map((step, i) => () => { step(); const when = new Date(Date.now() - 60_000 * (i + 2)); fs.utimesSync(at(CONFIG), when, when); }) as [() => void, () => void];

  await broken("a damaged task file", "numbers", OF_TASKS, ...damage(taskFile, "---\nid: [\n---\n"), (v) => {
    dueUnsure(v);
    assert.deepEqual(said(v), [{ name: "Tasks", reason: "1 task file can't be read. What is due may be missing. Some rows of \"Since yesterday\" have an old name or no project." }], "the fault once, then what is missing for it");
  });
  await broken("damaged task settings", "projects", [...OF_TASKS], ...damage("content/tasks/settings.yaml", "projects: ["), (v) => { projectsUnsure("Task settings", /settings\.yaml/)(v); assert.deepEqual([v.missing.done!.map((m) => m.name), v.missing.numbers], [["Task settings"], []], "one name for one fault"); });
  await broken("a damaged project file", "projects", ["projects"], ...damage(MOSS, "version: 1\nkey: MOSS\nname: ["), projectsUnsure("Project MOSS",/content\/projects\/moss\/project\.yaml/));
  await broken("a damaged dodd.config.yaml", "health", ["failing", "health", "waiting"], ...atOnce(damage(CONFIG, "jobs: [")), noConfig);
  await broken("a damaged module of a pack", "health", ["health", "waiting"], ...anew(damage(PACK, "name: [")), packLost([]));
  await broken("a damaged manifest of a pack", "health", ["health", "waiting"], ...anew(damage("acme/dodd.pack.yaml", "id: [")), (v) => { waitingAtLeast(v); assert.equal(v.health.packs!.partial, true); });
  await broken("a damaged roadmap", "coming", ["coming", "waiting", "projects"], ...damage(STREAM, "stream: core\nphases: [\n  due: "), (v) => {
    assert.equal(v.coming!.length, 2, "the tasks stay");
    assert.match(said(v)[0]!.reason, /^The roadmap plan can't be read in full\. A dated step may be missing\. Some rows of "Since yesterday" /);
    assert.ok(!rowsOf(v, "decisions").includes(0));
  });
  await broken("a damaged question", "numbers", ["waiting", "projects"], ...damage(questionFile), (v) => {
    assert.deepEqual([v.waiting.partial, v.projects!.unsure, v.missing.numbers!.map((m) => m.name)], [true, true, ["Questions"]]);
    assert.doesNotMatch(v.waiting.note, /can't/, "the alert says why, and the number not once more");
    assert.deepEqual([...new Set(rowsOf(v, "decisions"))], [null], "not known in any project, and never 0");
    for (const p of v.projects!.rows) assert.equal(p.state, p.overdue ? "Needs attention" : "Unknown", p.key);
  });
  await check("a project that is gone: its update can be declined in Review, so nothing is said; an interrupted set stands at the number, without an alert that Retry can't answer; a damaged record has one", async () => {
    const { createProjectContextService } = await import("@dodd/project-context");
    put("content/projects/gone/project.yaml", "version: 1\nkey: GONE\nname: Gone\n");
    for (const id of ["one", "two"]) put(`content/projects/gone/${id}.md`, "# One\n");
    put("project-context.yaml", "version: 1\nsources:\n  - { id: one, path: projects/gone/one.md, owner: GONE }\n  - { id: two, path: projects/gone/two.md, owner: GONE }\nprojects: {}\ndiscover: { frontmatter: false }\n");
    const context = createProjectContextService({ workspaceRoot: workspace }), change = (sourceId: string) => ({ sourceId, expectedDigest: createHash("sha256").update("# One\n").digest("hex"), text: "# More\n" });
    context.proposeUpdate({ project: "GONE", ...change("one"), reason: "Says more" });
    const set = context.proposeRelatedUpdate({ project: "GONE", files: [change("one"), change("two")], reason: "Both say more" }), receipt = `.dodd/knowledge-updates/${set.id}.receipt.json`;
    fs.rmSync(at("content/projects/gone"), { recursive: true });
    fs.rmSync(at("project-context.yaml"));
    const open = await load();
    put(receipt, JSON.stringify({ status: "intent", revisionSetDigest: set.revisionSetDigest, files: set.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "pending" })) }));
    const v = await load();
    put(".dodd/feedback", "a file in place of the folder");
    const both = await load();
    fs.rmSync(at(".dodd/feedback"));
    put(receipt, "{");
    const torn = await load();
    fs.rmSync(at(".dodd/knowledge-updates"), { recursive: true });
    assert.deepEqual([open.waiting.partial, /without/.test(open.waiting.note), Object.values(open.missing).flat(), open.projects!.unsure], [false, false, [], false], "both can be declined");
    assert.equal(v.waiting.partial, true);
    assert.match(v.waiting.note, / · 1 interrupted update without a project$/);
    assert.deepEqual([Object.values(v.missing).flat(), v.projects!.unsure], [[], false]);
    assert.match(both.waiting.note, / · The feedback reports can't be read · 1 interrupted update without a project$/, "it hides no fault");
    assert.deepEqual([torn.missing.numbers!.map((m) => [m.name, m.reason]), torn.projects!.unsure], [[["Knowledge updates", "1 undecided knowledge update of a renamed or removed project can't be shown: its record is damaged."]], false]);
    assert.doesNotMatch(torn.waiting.note, /without/);
    assert.deepEqual(parts(await load()), well);
  });
  await check("feedback reports that can't be read: the number says so, and nothing else of the page is unsure", async () => {
    put(".dodd/feedback", "a file in place of the folder");
    const v = await load();
    fs.rmSync(at(".dodd/feedback"));
    assert.equal(v.waiting.partial, true);
    assert.match(v.waiting.note, / · The feedback reports can't be read$/);
    assert.deepEqual([Object.values(v.missing).flat(), v.projects!.unsure], [[], false]);
    assert.deepEqual(parts(await load()), well);
  });
  await check("a damaged record of approvals is named, and makes the projects unsure only when one of them has an app", async () => {
    const record = ".dodd/activation/state.json";
    assert.ok(!fs.existsSync(at(record)), "there is none yet");
    put(record, "{");
    const v = await load();
    assert.deepEqual([v.waiting.partial, v.missing.numbers!.map((m) => m.name), v.projects!.unsure], [true, ["Activation"], false]);
    put("content/projects/moss/app/index.html", "<p>Made up</p>\n");
    const withApp = await load();
    fs.rmSync(at("content/projects/moss/app"), { recursive: true });
    fs.rmSync(at(record));
    assert.deepEqual([withApp.missing.numbers!.map((m) => m.name), withApp.projects!.unsure], [["Activation"], true]);
    assert.deepEqual(parts(await load()), well);
  });
  await broken("a damaged update receipt", "done", ["done"], ...damage(".dodd/updates/history/one.json"));
  await broken("a damaged record of backups", "health", ["health"], ...damage(".dodd/state-backup.json"), (v) => assert.equal(v.health.backup, null));

  // Rights: Windows has no chmod, and root may read everything.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    await broken("a task file that may not be read", "numbers", OF_TASKS, ...forbid(taskFile), dueUnsure);
    await broken("a tasks folder that may not be read", "numbers", OF_TASKS, ...forbid("content/tasks"), noTasks);
    await broken("a tasks folder that may only be listed", "numbers", OF_TASKS, ...forbid("content/tasks", 0o444));
    await broken("task settings that may not be read", "projects", OF_TASKS, ...forbid("content/tasks/settings.yaml"));
    await broken("a project file that may not be read", "projects", ["projects"], ...forbid(MOSS), projectsUnsure("Project moss",/content\/projects\/moss\/project\.yaml/));
    await broken("a project's folder that may not be read", "projects", ["projects"], ...forbid("content/projects/moss"), projectsUnsure("Project moss",/content\/projects\/moss\/project\.yaml/));
    await broken("a folder of projects that may not be read", "projects", ["projects", "waiting"], ...forbid("content/projects"), projectsUnsure("content/projects",/content\/projects can't be used/));
    await broken("a dodd.config.yaml that may not be read", "health", ["failing", "health", "waiting"], ...atOnce(dated(forbid(CONFIG))), noConfig);
    await broken("a module's file that may not be read", "health", ["health", "waiting"], ...atOnce(forbid(PACK)), (v) => { waitingAtLeast(v); assert.equal(v.health.packs!.partial, true, "also while the module of before is still in use"); });
    for (const folder of ["acme", "acme/modules", "acme/modules/feed"]) await broken(`a pack's folder that may not be read: ${folder}`, "health", ["health", "waiting"], ...atOnce(forbid(folder)), (v) => { waitingAtLeast(v); assert.ok(!v.health.packs || v.health.packs.partial); });
    await broken("a roadmaps folder that may not be read", "coming", ["coming", "waiting", "projects", "done"], ...forbid("content/roadmaps"));
    await broken("a roadmap that may only be listed", "coming", ["coming", "waiting", "projects", "done"], ...forbid("content/roadmaps/plan", 0o444));
    await broken("a file of a roadmap that may not be read", "coming", ["coming", "waiting", "projects"], ...forbid(STREAM));
    await broken("a questions folder that may not be read", "numbers", ["waiting", "projects", "coming", "done"], ...forbid(".dodd/decisions"), (v) => {
      assert.equal(v.coming!.length, 2, "a roadmap is put together with the questions, so its step goes with them");
      assert.match(said(v)[0]!.reason, /Your roadmap steps are missing\..*The dated steps of the roadmap plan are missing(\.|$)/, "the fault isn't said again for each roadmap");
      assert.doesNotMatch(said(v)[0]!.reason, /roadmaps? (plan )?can't be read/, "its own files are well");
    });
    await check("a mission that may not be read has one name, for the projects and for Since yesterday", async () => {
      put("content/missions/cold/README.md", "---\ntitle: Cold store\nproject: ATLAS\nstatus: complete\n---\n");
      const log = fs.readFileSync(at(month), "utf8");
      fs.appendFileSync(at(month), `${JSON.stringify({ at: new Date().toISOString(), actor: "claude", via: "mcp", kind: "mission.status", ref: "cold", title: "Cold store", detail: "active -> complete", href: "/missions/cold" })}\n`);
      const [shut, open] = forbid("content/missions/cold/README.md");
      shut(); // before any read: the Feed keeps what it has read of a mission
      closeContentWatchers();
      const v = await load();
      open();
      assert.ok((await load()).done!.some((d) => d.title === 'Finished mission "Cold store"'));
      assert.deepEqual([v.missing.projects!.length, v.missing.done!.length, said(v).map((s) => s.name)], [1, 1, ["Missions and sessions"]], JSON.stringify(v.missing));
      fs.writeFileSync(at(month), log);
      fs.rmSync(at("content/missions/cold"), { recursive: true });
      closeContentWatchers();
      assert.deepEqual(parts(await load()), well);
    });
    await broken("an activity log that may not be opened", "done", ["done"], ...forbid(".dodd/activity"));
    await broken("receipts that may only be listed", "done", ["done"], ...forbid(".dodd/updates/history", 0o444));
    await check("a mission that may not be read: its roadmap's step has its project again with the right to read it", async () => {
      put("content/missions/launch/README.md", "---\ntitle: Launch\nproject: NOVA\n---\n");
      put("content/roadmaps/launch/roadmap.yaml", "title: Launch\nstatus: active\nmissions: [launch]\n");
      put("content/roadmaps/launch/streams/a.yaml", `stream: a.1 b\ntitle: A\nphases:\n  - id: "1"\n    title: One\n    items:\n      - { step: "1.1", title: Announce, status: todo, due: "${day(2)}" }\n`);
      const step = async () => (await load()).coming!.find((c) => c.title === "Roadmap step: Announce")!, key = async () => (await step()).key;
      assert.equal((await step()).href, "/roadmaps/launch#stream-a-1-b", "the anchor as the roadmap's page writes it");
      const [shut, open] = forbid("content/missions/launch/README.md");
      shut();
      const without = await key();
      open();
      assert.deepEqual([without, await key()], [null, "NOVA"]);
      // Moved to another project: the watcher says so a moment later, not after 30 seconds.
      put("content/missions/launch/README.md", "---\ntitle: Launch\nproject: ORBIT\n---\n");
      for (let i = 0; i < 50 && (await key()) !== "ORBIT"; i += 1) await new Promise((go) => setTimeout(go, 100));
      assert.equal(await key(), "ORBIT");
      for (const made of ["content/missions/launch", "content/roadmaps/launch"]) fs.rmSync(at(made), { recursive: true });
      closeContentWatchers();
    });
    await broken("a record of backups that may not be read", "health", ["health"], ...forbid(".dodd/state-backup.json"), (v) => assert.equal(v.health.backup, null));
  }

  await check("the store of job runs, damaged or not allowed: failing is not known, the rest stays", () => {
    const db = fs.readdirSync(at(".dodd"), { recursive: true, encoding: "utf8" }).find((f) => /\.(db|sqlite)$/.test(f))!;
    const copy = fs.mkdtempSync(path.join(tmpdir(), "dodd-overview-runs-"));
    try {
      const elsewhere = path.join(copy, "ws");
      fs.cpSync(workspace, elsewhere, { recursive: true });
      const file = path.join(elsewhere, ".dodd", db);
      for (const side of ["-wal", "-shm"]) fs.rmSync(file + side, { force: true });
      const read = () => {
        const run = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url)], { encoding: "utf8", env: { ...process.env, OVERVIEW_SELFTEST_WORKSPACE: elsewhere } });
        const line = run.stdout.split("\n").find((l) => l.startsWith("VIEW "));
        assert.ok(line, run.stderr.slice(-2000));
        return JSON.parse(line.slice(5)) as View;
      };
      const look = (v: View) => {
        assert.deepEqual([v.failing.value, v.health.jobs, v.overdue.value], [null, null, 3]);
        for (const part of ["numbers", "health"] as const) assert.deepEqual(v.missing[part]!.map((m) => m.name), ["Run state"]);
        assert.equal(v.failing.note, "");
        assert.ok(!JSON.stringify(v.missing).includes(copy));
      };
      fs.writeFileSync(file, "not a database, and long enough to be read as the head of one".repeat(100));
      look(read());
      if (process.platform !== "win32" && process.getuid?.() !== 0) {
        fs.chmodSync(file, 0);
        look(read());
      }
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });

  console.log(`overview selftest: OK (${passed} checks)`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  try {
    if (!child) fs.rmSync(workspace, { recursive: true, force: true });
  } catch (error) {
    // This process has the store of job runs open until it ends, and Windows keeps a folder with an open file.
    if (process.platform !== "win32") throw error;
  }
  process.exit(process.exitCode ?? 0);
});
