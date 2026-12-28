// @selftest react-server
// Self-test: what the Sessions page reads and draws (lib/pages/sessions.ts, lib/pages/session-fields.ts), over made-up homes (e2e/fixtures/sessions.mjs).
//   - it begins with the owner's own sessions, and what agents started stands only under "Started by";
//   - each part of the address, a value that no filter has, and how many rows are asked for;
//   - which rows stand in the list: subagents only while they are unfolded, by hand, by the open one or by a search that found only them;
//   - a session is found by its id, whatever its address says of where it ran;
//   - "untracked" in the brief and in Needs you is only what the owner started;
//   - a source that is missing is empty; one that is damaged or not allowed is named, without a path.
// In a browser: e2e/specs/42-sessions-list.spec.mjs. Run: node --conditions=react-server --import tsx scripts/sessions-page.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AGENTS, claudeId, files, OWN, RETRY, SUBAGENT, SUBAGENTS, writeMany, writeSessions } from "../e2e/fixtures/sessions.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-sessions-page-")));
const ws = path.join(root, "ws");
const homes = path.join(root, "homes");
for (const name of ["AGY_HOME", "ANTIGRAVITY_HOME"]) process.env[name] = path.join(homes, name);
for (const name of ["DODD_ACTOR", "DODD_WORKSPACE"]) delete process.env[name];
Object.assign(process.env, { DODD_HOME: ws, DODD_SCHEDULER: "0" }, writeSessions(ws, homes));
process.on("exit", () => {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (err) {
    if (process.platform !== "win32") throw err; // Windows keeps a watched folder until the process has ended
  }
});

test("the Sessions page", async (t) => {
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { loadSessionsPage: load } = await import("../lib/pages/sessions");
  const { forgetSessions } = await import("../lib/data/session-list");
  /** Reads the files, not what the list kept of them. */
  const loadSessionsPage = (address: string) => {
    forgetSessions();
    return load(address);
  };
  const { foundIn, lengthWords, listed, rowOf, searchLine, sessionAddress, tellsMore } = await import("../lib/pages/session-fields");
  const titles = async (address: string) => (await loadSessionsPage(address)).rows.map((r) => r.title);

  await t.test("begins with the owner's own, newest first", async () => {
    const view = await loadSessionsPage("");
    assert.deepEqual([view.error, view.partial], [undefined, []]);
    assert.deepEqual(view.rows.map((r) => r.title), OWN);
    assert.deepEqual([view.total, view.all, view.more, view.search], [7, 10, false, null]);
    assert.deepEqual(view.projects, ["ATLAS", "HELIX", "NOVA", "ORBIT", "PULSE", "VERGE"]);
    assert.deepEqual(view.rows.map((r) => [r.project, r.taskKey]), [["ATLAS", "ATLAS-142"], ["ATLAS", null], ["ORBIT", "ORBIT-44"], ["NOVA", "NOVA-88"], ["HELIX", "HELIX-214"], ["PULSE", "PULSE-088"], ["VERGE", "VERGE-31"]], "from the task, else from the mission of the session log");
    assert.deepEqual(view.rows.map((r) => r.where), ["claude-code", "codex", "t3", "claude-code", "codex", "claude-code", "t3"]);
  });

  await t.test("the address", async () => {
    assert.deepEqual((await titles("by=agents")).sort(), [...AGENTS].sort());
    assert.equal((await titles("by=all")).length, 10);
    assert.deepEqual(await titles("status=active"), [OWN[0]]);
    assert.equal((await titles("status=past")).length, 6);
    assert.deepEqual(await titles("where=t3"), [OWN[2], OWN[6]]);
    assert.deepEqual(await titles("where=codex,t3&project=HELIX,VERGE"), [OWN[4], OWN[6]]);
    assert.deepEqual(await titles("where=job"), [], "a job's run is not the owner's");
    assert.deepEqual(await titles("where=job&by=all"), [AGENTS[0]]);
    for (const wrong of ["status=nonsense", "by=nonsense", "where=antigravity", "project=GONE"]) {
      const view = await loadSessionsPage(wrong);
      assert.deepEqual([view.rows.length, view.total, view.all, view.more], [0, 0, 10, false], `${wrong} is not "everything"`);
    }
  });

  await t.test("the search reads what was said, also by subagents", async () => {
    const until = Date.now() + 30_000;
    let view = await loadSessionsPage("q=timeout");
    while (view.search!.searched < view.search!.of && Date.now() < until) {
      await new Promise((go) => setTimeout(go, 200));
      view = await loadSessionsPage("q=timeout");
    }
    assert.deepEqual(view.rows.map((r) => r.title).sort(), [OWN[0], OWN[1], OWN[4], OWN[5], OWN[6]].sort());
    assert.match(view.rows.find((r) => r.id === RETRY)!.excerpt!, /timeout/);
    const [parent] = (await loadSessionsPage("q=settlement")).rows;
    assert.deepEqual([parent.id, parent.matches, parent.excerpt], [RETRY, 0, null], "only a subagent said it");
    const rows = listed([parent], {}, null);
    assert.deepEqual(rows.map((r) => r.title), [OWN[0], ...SUBAGENTS], "so they stand below it");
    assert.deepEqual(rows.map((r) => Boolean(r.excerpt)), [false, true, false], "and the one that said it has the place");
  });

  await t.test("a search that is not at its end says why", () => {
    const line = (searched: number, building: boolean, reason: string | null = null) => searchLine({ searched, of: 7, building, reason });
    assert.equal(line(2, true), "Searched 2 of 7 sessions. The others follow by themselves.");
    assert.equal(line(0, false, "The search index can't be written."), "Searched 0 of 7 sessions. The search index can't be written.");
    assert.equal(line(6, false), "Searched 6 of 7 sessions. The files of the others can't be read.");
    assert.equal(line(0, true, "The search index was damaged. It is being built again."), "Searched 0 of 7 sessions. The search index was damaged. It is being built again.");
  });

  await t.test("which rows stand in the list", async () => {
    const { rows } = await loadSessionsPage("");
    const shown = (folds: Record<string, boolean>, open: string | null) => listed(rows, folds, open).filter((r) => r.parent !== null).map((r) => r.title);
    assert.deepEqual(shown({}, null), []);
    assert.deepEqual(shown({ [RETRY]: true }, null), SUBAGENTS);
    assert.deepEqual(shown({}, SUBAGENT), SUBAGENTS, "the open one is in view");
    assert.deepEqual(shown({ [RETRY]: false }, SUBAGENT), [], "what was folded by hand stays so");
    const all = listed(rows, { [RETRY]: true }, null);
    assert.equal(rowOf(all, SUBAGENT)?.title, SUBAGENTS[0]);
    assert.equal(rowOf(all, `claude-code:${claudeId(2)}`)?.id, `t3:${claudeId(2)}`, "a link that doesn't know where it ran");
    assert.equal(rowOf(all, "claude-code:nothing"), undefined);
    assert.equal(new Set(all.map((r) => r.id)).size, all.length);
    assert.equal(sessionAddress(`claude:${claudeId(1)}`), RETRY);
    assert.equal(listed([{ ...rows[0], title: "(empty session)" }], {}, null)[0].title, "Untitled session");
  });

  await t.test("a run that failed a moment ago is no longer at work", async () => {
    const { buildSessionList, NO_INDEX } = await import("../lib/session-list");
    const run = { key: "claude:1", sessionId: "1", where: "job", tool: "claude", title: "nightly", startedBy: "agent", startedAt: null, lastAt: new Date().toISOString(), project: null, task: null, taskKey: null, mission: null, children: [] } as const;
    const live = (outcome: "failed" | null) => buildSessionList([{ ...run, outcome, children: [] }], { by: "all" }, NO_INDEX, Date.now()).rows.map((r) => [r.live, r.outcome]);
    assert.deepEqual([live("failed"), live(null)], [[[false, "failed"]], [[true, null]]]);
  });

  await t.test("the words", () => {
    assert.deepEqual([null, 0, 29_000, 48 * 60_000, 60 * 60_000, 65 * 60_000].map(lengthWords), ["", "under 1 min", "under 1 min", "48 min", "1h 00 min", "1h 05 min"]);
    assert.deepEqual(foundIn("The timeouts of a time-out", "time timeout"), ["The ", "timeout", "s of a ", "time", "-out"]);
    assert.deepEqual(foundIn("Overtime (a+b)", "time a+b"), ["Overtime (", "a+b", ")"], "words are found where they begin");
    assert.deepEqual(foundIn("nothing", "?"), ["nothing"]);
    assert.deepEqual(["Queue worker", "… worker socket …", "The worker waits"].map((text) => tellsMore(text, "Queue worker socket timeout")), [false, false, true]);
  });

  await t.test("Show more asks for the next ones", async () => {
    writeMany(homes, 60);
    const first = await loadSessionsPage("");
    assert.deepEqual([first.rows.length, first.total, first.more], [50, 67, true]);
    const second = await loadSessionsPage("limit=100");
    assert.deepEqual([second.rows.length, second.more], [67, false]);
  });

  await t.test("what waits for the owner counts only sessions that the owner started", async () => {
    const { untrackedSessions } = await import("../lib/data/sessions");
    const labels = (await untrackedSessions()).map((s) => s.label ?? "");
    assert.equal(labels.length, 60, "the ones of the test before: no task or log names them");
    assert.ok(labels.every((l) => /^Session \d+ of many/.test(l)), "and none of the agents', which no task or log names either");
  });

  await t.test("a source that can't be read is named", async () => {
    const { codexHome } = files(homes);
    fs.renameSync(codexHome, `${codexHome}-away`);
    const missing = await loadSessionsPage("");
    assert.deepEqual([missing.partial, missing.rows.some((r) => r.where === "codex")], [[], false], "a folder that is not there is empty");
    fs.writeFileSync(codexHome, "");
    const damaged = await loadSessionsPage("");
    assert.deepEqual(damaged.partial?.map((p) => p.name), ["Codex"]);
    assert.ok(damaged.rows.length > 0, "the others stay");
    fs.rmSync(codexHome);
    fs.renameSync(`${codexHome}-away`, codexHome);

    const settings = path.join(ws, "content", "tasks", "settings.yaml");
    const was = fs.readFileSync(settings);
    fs.writeFileSync(settings, "projects: [\n");
    const view = await loadSessionsPage("project=HELIX");
    assert.deepEqual([view.partial?.map((p) => p.name), view.projects], [["Projects"], ["HELIX"]]);
    assert.deepEqual(view.rows.map((r) => r.title), [OWN[4]], "the chosen project stays chosen");
    fs.writeFileSync(settings, was);

    const task = path.join(ws, "content", "tasks", "T-0900-broken.md");
    fs.writeFileSync(task, "---\ntitle: [\n---\n");
    const tasks = await loadSessionsPage("");
    fs.rmSync(task);
    assert.deepEqual([tasks.partial?.map((p) => p.name), tasks.rows[0].taskKey], [["Tasks"], "ATLAS-142"], "a task file that can't be read may belong to one of them");
    assert.ok(!JSON.stringify([damaged.partial, view.partial, tasks.partial]).includes(path.basename(root)), "no path");
  });
});
