// @selftest react-server
// Self-test: what the Feed page says (lib/pages/feed-words.ts) and where a row leads (lib/pages/feed.ts), on a made-up workspace.
//   - each change is made by the code that really makes it, so that a new wording in the log is noticed here;
//   - a record that is gone has no link; a question leads to where it is now;
//   - "Who: Me" without a row knows since when Dodd has recorded it, and says no date when it does not;
//   - what the address holds, old names included.
// In a browser: e2e/specs/33-feed.spec.mjs. Run: node --conditions=react-server --import tsx scripts/feed-page.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { FeedRow } from "@dodd/tasks";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-feed-page-")));
for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"]) process.env[name] = path.join(root, "homes", name);
Object.assign(process.env, { DODD_HOME: path.join(root, "ws"), DODD_SCHEDULER: "0" });
for (const name of ["DODD_ACTOR", "DODD_WORKSPACE"]) delete process.env[name];
const ws = path.join(root, "ws");
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));

test("what the Feed page says", async (t) => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas\n");
  put("content/roadmaps/plan/README.md", "---\ntype: roadmap\ntitle: Plan\n---\n");
  put("content/roadmaps/plan/streams/core.yaml", 'stream: core\ntitle: Core\nphases:\n  - id: "1"\n    title: Build\n    items:\n      - { id: S-1, title: Retry payouts, status: todo }\n');
  put("content/missions/2026-12-01-refunds/README.md", "---\ntype: mission\ntitle: Refund flow cleanup\nstatus: active\n---\n");
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const tasks = await import("@dodd/tasks");
  const { updateRoadmapStep } = await import("@dodd/roadmaps");
  const { loadFeedPage } = await import("../lib/pages/feed");
  const { plain, readFeedAddress, sentence } = await import("../lib/pages/feed-words");
  const { renamedQuery } = await import("../lib/old-addresses");
  const at = { contentDir: path.join(ws, "content"), stateDir: path.join(ws, ".dodd") };
  const store = tasks.openTaskStore(at);
  const load = async (query = "") => {
    const view = await loadFeedPage(query);
    assert.deepEqual([view.error, view.partial], [undefined, []]);
    return view;
  };
  /** The rows, the oldest first, as "sentence | address". */
  const says = async (query = "") => (await load(query)).rows.map((r) => `${plain(r.say)} | ${r.href ?? "-"}`).reverse();
  /** The log has one time for changes of the same millisecond; the feed then goes by id. */
  const next = () => new Promise((go) => setTimeout(go, 3));

  await t.test("tasks, as the task store writes them", async () => {
    const { id, key } = store.create({ title: "Duplicate refund on retry", project: "ATLAS", due: "2026-12-30" });
    const href = `/tasks?task=${id}`;
    await next(); store.update(id, { due: "2026-12-31", body: "More." });
    await next(); store.update(id, { status: "doing" });
    await next(); store.linkSession(id, "c1a0de00-0000-4000-8000-000000000001", { harness: "codex" });
    await next(); tasks.addComment(store, at.contentDir, at.stateDir, id, { text: "Looks good: ship it.", author: { kind: "agent", name: "codex" } });
    await next(); tasks.addComment(store, at.contentDir, at.stateDir, id, { text: "Yes", author: { kind: "me" } } as never);
    await next(); store.update(id, { status: "done" });
    await next(); store.create({ title: "Without anything" });
    assert.equal(key, "ATLAS-1");
    assert.deepEqual((await says("type=task")), [
      `ATLAS-1 "Duplicate refund on retry" created | ${href}`,
      `ATLAS-1 "Duplicate refund on retry" changed: due date, notes | ${href}`,
      `ATLAS-1 "Duplicate refund on retry" moved to doing | ${href}`,
      `${id} "Duplicate refund on retry" linked to a session | ${href}`,
      `codex commented on ${id} "Duplicate refund on retry": Looks good: ship it. | ${href}`,
      `Comment on ${id} "Duplicate refund on retry": Yes | ${href}`,
      `ATLAS-1 "Duplicate refund on retry" closed | ${href}`,
      'T-0002 "Without anything" created | /tasks?task=T-0002',
    ]);
    store.trash(id);
    const rows = await says("type=task&project=none");
    assert.ok(rows.filter((s) => s.includes("Duplicate refund")).every((s) => s.endsWith("| -")), rows.join("\n"));
    assert.ok(rows.includes('ATLAS-1 "Duplicate refund on retry" moved to the trash | -'));
  });

  await t.test("notes, questions, roadmap steps, missions", async () => {
    const note = tasks.captureNote(at.contentDir, "Talking points: for the NOVA review", "capture");
    await next(); tasks.updateNote(at.contentDir, note.id, { body: "Longer." });
    await next(); tasks.archiveNote(at.contentDir, note.id, { became: ["T-0002"] });
    const gone = tasks.captureNote(at.contentDir, "Not needed", "agent");
    await next(); const archived = tasks.archiveNote(at.contentDir, gone.id, { reason: "duplicate" });
    const notes = await says("type=inbox");
    assert.deepEqual(notes.map((s) => s.split(" | ")[0]), ['Note captured "Talking points"', 'Note changed "Talking points": content', 'Note "Talking points" became T-0002', 'Note captured "Not needed"', 'Note archived "Not needed": duplicate']);
    assert.deepEqual([notes[0]!.split(" | ")[1], notes[4]!.split(" | ")[1]], ["-", `/inbox?note=${encodeURIComponent(archived)}`]);

    const ask = (question: string) => tasks.askDecision(at.stateDir, { question, options: ["Friday", "Monday"], asked_by: { kind: "session", ref: "someone" } });
    const [open, answered, withdrawn] = [ask("Ship on which day?"), ask("Freeze when?"), ask("Still needed?")];
    await next(); tasks.answerDecision(at.stateDir, answered!.id, "Friday");
    await next(); tasks.withdrawDecision(at.stateDir, withdrawn!.id, "decided elsewhere");
    const asked = await says("type=review");
    const history = (id: string) => `/review?tab=history&item=question%3A${id}`;
    for (const row of [`Asked "Ship on which day?" | /?question=${open!.id}`, `Asked "Freeze when?" | ${history(answered!.id)}`, `Answered "Freeze when?": Friday | ${history(answered!.id)}`, `Withdrew "Still needed?": decided elsewhere | ${history(withdrawn!.id)}`]) {
      assert.ok(asked.includes(row), `${row}\nis not in\n${asked.join("\n")}`);
    }

    updateRoadmapStep({ ...at, slug: "plan", streamId: "core", stepId: "S-1", status: "in-progress" });
    tasks.recordActivity(at.stateDir, { kind: "mission.status", ref: "2026-12-01-refunds", title: "Refund flow cleanup", detail: "draft -> active" });
    assert.deepEqual(await says("type=roadmap"), ['Step "Retry payouts" moved to in-progress | /roadmaps/plan#stream-core']);
    assert.deepEqual(await says("type=mission"), ['"Refund flow cleanup" moved to active | /missions/2026-12-01-refunds']);
    fs.renameSync(path.join(ws, "content/missions/2026-12-01-refunds"), path.join(ws, "content/gone"));
    assert.deepEqual(await says("type=mission"), ['"Refund flow cleanup" moved to active | -']);
  });

  await t.test("jobs, releases, sessions and decisions, by the rows of the feed's data", () => {
    const row = (type: FeedRow["type"], title: string, detail: string | null = null, href: string | null = null) => sentence({ id: "x", at: "", type, title, detail, who: null, whoLabel: null, project: null, href });
    const item = (key: string) => `/review?tab=history&item=${encodeURIComponent(key)}`;
    const cases: [ReturnType<typeof row>, string][] = [
      [row("job", "Daily brief ran"), "Daily brief ran"],
      [row("job", "Daily brief ran", "manual"), "Daily brief ran by hand"],
      [row("job", "Daily brief ran 6 times", "since 02:05 PM"), "Daily brief ran 6 times since 14:05"],
      [row("job", "Daily brief ran 2 times", "since 12:30 AM"), "Daily brief ran 2 times since 00:30"],
      [row("job", "Daily brief ran 2 times", "since 06:00"), "Daily brief ran 2 times since 06:00"],
      [row("job", "Backup failed", "exit 1"), "Backup failed: exit 1"],
      [row("job", "Backup skipped", "paused"), "Backup skipped: paused"],
      [row("job", "Backup switched off"), "Backup switched off"],
      [row("job", "Backup: schedule changed", "0 3 * * * (UTC)"), "Backup: schedule changed: 0 3 * * * (UTC)"],
      [row("job", "Scheduled jobs paused"), "Scheduled jobs paused"],
      [row("release", "Installed core 0.61.0", "core 0.60.0 -> 0.61.0"), "core 0.61.0 installed"],
      [row("release", "Installed 2 pack releases", "one 1.0.0 -> 1.1.0, two new -> 2.0.0"), "Installed 2 pack releases: one 1.0.0 to 1.1.0, two new to 2.0.0"],
      [row("session", "Retry payouts"), '"Retry payouts" started'],
      [row("session", "Session c1a0de00"), "Session c1a0de00 started"],
      [row("session", "Session c1a0de00 started (codex) in atlas"), "Session c1a0de00 started in atlas"],
      [row("session", "session c1a0de00 dismissed", "a test"), "Session c1a0de00 dismissed: a test"],
      [row("review", "Confirm signatures", "approved", item("lesson:confirm-signatures")), 'Approved lesson "Confirm signatures"'],
      [row("review", "ORBIT retry policy", "applied", item("update:ORBIT/u1")), 'Applied knowledge update "ORBIT retry policy"'],
      [row("review", "Weekly digest", "issue", item("proposal:p-1")), 'Sent proposal "Weekly digest" as an issue'],
      [row("review", "Freeze when?", "Friday", item("question:Q-1")), 'Closed the question "Freeze when?": Friday'],
      [row("review", "A shareable outcome was not written", "failed"), "A shareable outcome was not written: failed"],
      [row("task", "T-0003", "dodd: answer to Q-1 (revision 1): Friday"), "dodd commented on T-0003: answer to Q-1 (revision 1): Friday"],
    ];
    for (const [parts, words] of cases) assert.equal(plain(parts), words);
    assert.deepEqual(row("job", "Backup failed", "exit 1").map((p) => p.as), ["key", undefined, "failed", undefined]);
  });

  await t.test("who: an empty Me knows since when it is recorded", async () => {
    const empty = await load("who=me");
    assert.deepEqual([empty.rows, empty.recordedSince], [[], undefined], "no line says how it came in: no date");
    tasks.withActivityActor("codex", () => tasks.captureNote(at.contentDir, "From an agent"), "mcp");
    const { rows: [line] } = await load("who=agent");
    assert.deepEqual([line!.who, (await load("who=me")).recordedSince], ["agent", line!.at]);
    assert.equal((await load("")).recordedSince, undefined);
  });

  await t.test("the address: unknown values are dropped on both sides, old names move", async () => {
    const values = readFeedAddress(["ATLAS"], "type=job,task,nothing&project=none,ATLAS,GONE&who=me&since=14d&limit=70&q=%20refund%20");
    assert.deepEqual(values, { q: "refund", type: ["job", "task"], project: ["ATLAS", "none"], who: ["me"], since: "", limit: "50" });
    assert.equal((await load("project=GONE&type=all")).read, JSON.stringify(readFeedAddress(["ATLAS"], "")));
    for (const [old, now] of [["days=1", "since=24h"], ["days=30&area=decision", "since=30d&type=review"], ["area=task&q=x", "q=x&type=task"]]) assert.equal(renamedQuery("/activity", old!), now);
  });
});
