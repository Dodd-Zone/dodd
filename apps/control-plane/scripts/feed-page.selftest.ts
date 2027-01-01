// @selftest react-server
// Self-test: what the Feed page says (lib/pages/feed-words.ts) and where a row leads (lib/pages/feed.ts), on a made-up workspace.
//   - each change is made by the code that really makes it, so that a new wording in the log is noticed here;
//   - every event there is has a sentence, which claims no more than the event says; an unknown one is said by the entry's title;
//   - a record that is gone has no link, and a note that left the Inbox leads to its place there; a question is found by its id and leads to where it is now;
//   - a source that is missing is empty; one that is damaged or not allowed is named, and read again once it is fine;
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
process.on("exit", () => {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (err) {
    if (process.platform !== "win32") throw err; // Windows keeps a watched folder until the process has ended
  }
});

/** The last day of 2026 as a change made now says it: with its year once that is over, by the UTC time in the log. */
const LAST_DAY = new Date().getUTCFullYear() === 2026 ? "31 Dec" : "31 Dec 2026";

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
  const { plain, readFeedAddress, sentence, SENTENCES, wordsOf } = await import("../lib/pages/feed-words");
  const { renamedQuery } = await import("../lib/old-addresses");
  const { recheckContributions } = await import("../lib/data/contributions");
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
    await next(); tasks.addComment(store, at.contentDir, at.stateDir, id, { text: "**Looks good:** ship it,\n\n- and mind the `retry` guard.", author: { kind: "agent", name: "codex" } });
    await next(); tasks.addComment(store, at.contentDir, at.stateDir, id, { text: "Yes", author: { kind: "me" } } as never);
    await next(); store.update(id, { status: "done" });
    await next(); store.create({ title: "Without anything" });
    assert.equal(key, "ATLAS-1");
    assert.deepEqual((await says("type=task")), [
      `ATLAS-1 "Duplicate refund on retry" created | ${href}`,
      `ATLAS-1 "Duplicate refund on retry" due date moved to ${LAST_DAY}, also changed: notes | ${href}`,
      `ATLAS-1 "Duplicate refund on retry" moved to Doing | ${href}`,
      `ATLAS-1 "Duplicate refund on retry" linked to a session | ${href}`,
      `codex commented on ATLAS-1 "Duplicate refund on retry": Looks good: ship it, and mind the retry guard. | ${href}`,
      `Comment on ATLAS-1 "Duplicate refund on retry": Yes | ${href}`,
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
    await next(); const processed = tasks.archiveNote(at.contentDir, note.id, { became: ["T-0002"] });
    await next(); const gone = tasks.captureNote(at.contentDir, "Not needed", "agent");
    await next(); const archived = tasks.archiveNote(at.contentDir, gone.id, { reason: "duplicate" });
    const notes = await says("type=inbox");
    assert.deepEqual(notes.map((s) => s.split(" | ")[0]), ['Note captured "Talking points"', 'Note changed "Talking points": text', 'Note "Talking points" became T-0002', 'Note captured "Not needed"', 'Note archived "Not needed": duplicate']);
    const leads = (all: string[]) => all.map((s) => s.split(" | ")[1]);
    assert.deepEqual(leads(notes), ["-", "-", `/inbox?status=processed&note=${encodeURIComponent(processed)}`, "-", `/inbox?status=archived&note=${encodeURIComponent(archived)}`]);

    // One file name for two notes of a day: capture gives none twice now, but older logs have such notes. The rows of the old note must
    // not open the new one.
    await next(); const first = tasks.captureNote(at.contentDir, "Todo: call bank", "capture");
    await next(); const old = tasks.archiveNote(at.contentDir, first.id, { became: ["T-0002"] });
    const archive = path.join(at.contentDir, "inbox", "triaged");
    fs.renameSync(archive, `${archive}-away`);
    await next(); const second = tasks.captureNote(at.contentDir, "Todo: buy milk", "capture");
    fs.renameSync(`${archive}-away`, archive);
    assert.equal(second.id, first.id);
    await next(); tasks.updateNote(at.contentDir, second.id, { fields: { colour: "red" } });
    const again = (await says("type=inbox")).slice(5);
    const open2 = `/inbox?note=${encodeURIComponent(second.id)}`;
    assert.deepEqual(leads(again), ["-", `/inbox?status=processed&note=${encodeURIComponent(old)}`, open2, open2], again.join("\n"));
    // Each of these addresses opens its own note there, by the rules of the Inbox's list.
    const { notes: listed } = (await import("../lib/data/inbox")).readInbox(at.contentDir);
    for (const lead of leads([...notes, ...again]).filter((s) => s !== "-")) {
      const query = new URL(lead!, "http://dodd.invalid").searchParams;
      const id = query.get("note");
      const found = listed.find((n) => n.id === id) ?? listed.find((n) => n.file === id);
      assert.deepEqual([found?.file, found?.status], [id, query.get("status") ?? "waiting"]);
    }
    assert.ok(again[3]!.startsWith('Note changed "Todo"') && again[3]!.includes("colour"), `a changed property is no second capture: ${again[3]}`);
    fs.rmSync(path.join(at.contentDir, second.id));

    const ask = (question: string) => tasks.askDecision(at.stateDir, { question, options: ["Friday", "Monday"], asked_by: { kind: "session", ref: "someone" } });
    const [open, answered, withdrawn, same] = [ask("Ship on which day?"), ask("Freeze when?"), ask("Still needed?"), ask("Freeze when?")];
    await next(); tasks.answerDecision(at.stateDir, answered!.id, "Friday");
    await next(); tasks.withdrawDecision(at.stateDir, withdrawn!.id, "decided elsewhere");
    const asked = await says("type=review");
    const history = (id: string) => `/review?tab=history&item=question%3A${id}`;
    for (const row of [`Asked "Ship on which day?" | /?question=${open!.id}`, `Asked "Freeze when?" | ${history(answered!.id)}`, `Asked "Freeze when?" | /?question=${same!.id}`, `Answered "Freeze when?": Friday | ${history(answered!.id)}`, `Withdrew "Still needed?": decided elsewhere | ${history(withdrawn!.id)}`]) {
      assert.ok(asked.includes(row), `${row}\nis not in\n${asked.join("\n")}`);
    }

    // A round's rows lead to its page, for as long as it is there.
    const { askRound, withdrawFromRound } = await import("@dodd/tasks/rounds");
    const round = askRound(at.stateDir, { title: "How version 2 starts", settles: "The start.", asked_by: { kind: "session", ref: "someone" }, questions: [{ question: "Ship it?", kind: "text" }, { question: "When?", kind: "text" }] });
    await next(); withdrawFromRound(at.stateDir, round.id, { question: "2", reason: "Doubled", by: "agent" });
    const ofRound = async () => (await says("type=review")).filter((s) => s.includes("How version 2 starts"));
    assert.deepEqual(await ofRound(), [`Asked 2 questions: "How version 2 starts" | /review/round/${round.id}`, `Withdrew question 2 of "How version 2 starts" | /review/round/${round.id}`]);
    fs.rmSync(path.join(at.stateDir, "decisions", `${round.id}.json`));
    assert.ok((await ofRound()).every((s) => s.endsWith("| -")), "one that is gone leads nowhere");

    // A kept report's row opens it for as long as it is there. A rejected one's says that and no more, and two are two.
    const feedback = await import("@dodd/tasks/feedback");
    const kept = feedback.addFeedback(at.stateDir, feedback.parseNewFeedback({ kind: "idea", happened: "Made up" }), { who: "agent", label: null, session: null });
    tasks.recordActivity(at.stateDir, { kind: "feedback.kept", ref: kept.id, title: "Feedback report kept" });
    for (let i = 0; i < 2; i += 1) { await next(); tasks.recordActivity(at.stateDir, { kind: "feedback.rejected", title: "Feedback report rejected" }); }
    const reports = async () => (await says("type=review")).filter((s) => s.includes("feedback"));
    const rejected = Array(2).fill("Rejected a feedback report | -");
    assert.deepEqual(await reports(), [`Kept a feedback report | /review?tab=history&item=feedback%3A${kept.id}`, ...rejected]);
    fs.rmSync(path.join(at.stateDir, "feedback"), { recursive: true });
    assert.deepEqual(await reports(), ["Kept a feedback report | -", ...rejected]);

    // What became of a question since does not change what its older rows say.
    tasks.withdrawDecision(at.stateDir, answered!.id, "not any more");
    assert.ok((await says("type=review")).includes(`Answered "Freeze when?": Friday | ${history(answered!.id)}`));

    updateRoadmapStep({ ...at, slug: "plan", streamId: "core", stepId: "S-1", status: "in-progress" });
    tasks.recordActivity(at.stateDir, { kind: "mission.status", ref: "2026-12-01-refunds", title: "2026-12-01-refunds", detail: "active -> on-hold" });
    assert.deepEqual(await says("type=roadmap"), ['Step "Retry payouts" moved to In progress | /roadmaps/plan#stream-core']);
    assert.deepEqual(await says("type=mission"), ['"Refund flow cleanup" moved to On hold | /missions/2026-12-01-refunds']);
    fs.renameSync(path.join(ws, "content/missions/2026-12-01-refunds"), path.join(ws, "content/gone"));
    assert.deepEqual(await says("type=mission"), ['"2026-12-01-refunds" moved to On hold | -'], "one that is gone keeps the name of its line");
    fs.renameSync(path.join(ws, "content/gone"), path.join(ws, "content/missions/2026-12-01-refunds"));
    // The roadmap's page writes a stream's anchor without dots.
    tasks.recordActivity(at.stateDir, { kind: "roadmap.step", ref: "plan#core.v2", title: "Newer", detail: "todo -> done", href: "/roadmaps/plan#stream-core.v2" });
    assert.ok((await says("type=roadmap")).includes('Step "Newer" moved to Done | /roadmaps/plan#stream-core-v2'));
  });

  /** A row as the feed's data gives it, with only what the test names. */
  const made = (event: string, title: string, rest: Partial<FeedRow> = {}): FeedRow =>
    ({ id: "x", at: "", type: "task", title, detail: null, who: null, whoLabel: null, project: null, href: null, event, ref: null, change: null, ...rest });
  const say = (...row: Parameters<typeof made>) => plain(sentence(made(...row)));

  await t.test("every event has its sentence", () => {
    const S = "c1a0de00-0000-4000-8000-000000000001";
    const cases: [string, string, Partial<FeedRow>, string][] = [
      ["task.created", "ATLAS-7 Retry payouts", {}, 'ATLAS-7 "Retry payouts" created'],
      ["task.created", "ATLAS-7 Retry payouts", { detail: "notes" }, 'ATLAS-7 "Retry payouts" created'],
      ["task.created", "T-0007 Retry payouts", { detail: "Atlas: phase 2" }, 'T-0007 "Retry payouts" created'],
      ["task.edited", "T-0007 Retry payouts", { detail: "due, notes", change: { fields: ["due", "notes"] } }, 'T-0007 "Retry payouts" changed: due date, notes'],
      ["task.edited", "T-0007 Retry payouts", { at: "2026-12-19T09:00:00.000Z", change: { fields: ["due"], due: { from: "2026-12-20", to: "2026-12-24" } } }, 'T-0007 "Retry payouts" due date moved to 24 Dec'],
      ["task.edited", "T-0007 Retry payouts", { at: "2026-12-19T09:00:00.000Z", change: { fields: ["due"], due: { from: null, to: "2027-01-08" } } }, 'T-0007 "Retry payouts" due date set to 8 Jan 2027'],
      ["task.edited", "T-0007 Retry payouts", { at: "2026-12-19T09:00:00.000Z", change: { fields: ["title", "due", "notes"], due: { from: "2026-12-20", to: null } } }, 'T-0007 "Retry payouts" due date removed, also changed: title, notes'],
      ["task.edited", "T-0007 Retry payouts", { at: "2026-12-19T09:00:00.000Z", change: { fields: ["due", "notes"], due: { from: "2026-12-20", to: "2026-12-20" } } }, 'T-0007 "Retry payouts" changed: due date, notes'],
      ["task.edited", "T-0007 Retry payouts", {}, 'T-0007 "Retry payouts" changed'],
      ["task.status", "T-0007 Retry payouts", { detail: "To do -> Doing", change: { from: "todo", to: "doing" } }, 'T-0007 "Retry payouts" moved to Doing'],
      ["task.status", "T-0007 Retry payouts", {}, 'T-0007 "Retry payouts" changed its status'],
      ["task.closed", "T-0007 Retry payouts", { change: { from: "todo", to: "done" } }, 'T-0007 "Retry payouts" closed'],
      ["task.reopened", "T-0007 Retry payouts", { change: { from: "done", to: "todo" } }, 'T-0007 "Retry payouts" reopened'],
      ["task.comment", "T-0007 Retry payouts", { detail: "me: -> done" }, 'Comment on T-0007 "Retry payouts": -> done'],
      ["task.comment", "T-0007", { detail: "dodd: answer to Q-1 (revision 1): Friday" }, "dodd commented on T-0007: answer to Q-1 (revision 1): Friday"],
      ["task.comment", "T-0007 Retry payouts", {}, 'Comment on T-0007 "Retry payouts"'],
      ["task.session", "T-0007 Retry payouts", { detail: "session c1a0de00 linked" }, 'T-0007 "Retry payouts" linked to a session'],
      ["task.deleted", "T-0007 Retry payouts", { detail: "moved to the trash" }, 'T-0007 "Retry payouts" moved to the trash'],
      ["task.restored", "T-0007 Retry payouts", {}, 'T-0007 "Retry payouts" restored from the trash'],
      ["tasks.settings", "Task settings saved", { detail: "statuses" }, "Task settings saved: statuses"],
      ["mission.status", "Refunds", { detail: "Draft -> On hold", change: { from: "draft", to: "on-hold" } }, '"Refunds" moved to On hold'],
      ["mission.status", "Refunds", {}, '"Refunds" changed its status'],
      ["roadmap.step", "Retry payouts", { change: { from: "todo", to: "done" } }, 'Step "Retry payouts" moved to done'],
      ["decision.asked", "Freeze when?", { detail: "by job digest" }, 'Asked "Freeze when?"'],
      ["decision.answered", "Freeze when?", { detail: "Friday" }, 'Answered "Freeze when?": Friday'],
      ["decision.withdrawn", "Freeze when?", { detail: "decided elsewhere" }, 'Withdrew "Freeze when?": decided elsewhere'],
      ["decision.closed", "Freeze when?", { detail: "Friday" }, 'Question "Freeze when?" closed'],
      ["round.asked", "How version 2 starts", { detail: "8" }, 'Asked 8 questions: "How version 2 starts"'],
      ["round.asked", "How version 2 starts", { detail: "1" }, 'Asked 1 question: "How version 2 starts"'],
      ["round.sent", "How version 2 starts", { detail: "3" }, 'Replied to 3 questions of "How version 2 starts"'],
      ["round.sent", "How version 2 starts", { detail: "1" }, 'Replied to 1 question of "How version 2 starts"'],
      ["round.replied", "How version 2 starts", { detail: "5" }, 'Replied to question 5 of "How version 2 starts"'],
      ["round.withdrawn", "How version 2 starts", { detail: "5" }, 'Withdrew question 5 of "How version 2 starts"'],
      ["round.withdrawn", "How version 2 starts", {}, 'Withdrew "How version 2 starts"'],
      ["review.approved", "Confirm signatures", { detail: "approved", ref: "lesson:confirm" }, 'Approved lesson "Confirm signatures"'],
      ["review.applied", "Retry policy", { ref: "update:ATLAS/u1" }, 'Applied knowledge update "Retry policy"'],
      ["review.declined", "Record the port", { detail: "declined", ref: "update:ATLAS/u2" }, 'Declined knowledge update "Record the port"'],
      ["review.rejected", "Retry policy", { ref: "proposal:p-1" }, 'Rejected idea "Retry policy"'],
      ["review.merged", "Confirm signatures", { ref: "candidate:c-1" }, 'Merged lesson candidate "Confirm signatures"'],
      ["review.done", "Turn it on", { ref: "activation:a-1" }, 'Marked "Turn it on" as done'],
      ["review.task", "Weekly digest", { ref: "proposal:p-1" }, 'Made a task from idea "Weekly digest"'],
      ["review.lesson", "Weekly digest", { ref: "candidate:c-1" }, 'Made a lesson from lesson candidate "Weekly digest"'],
      ["review.issue", "Weekly digest", { ref: "proposal:p-1" }, 'Sent idea "Weekly digest" as an issue'],
      ["review.approved", "Confirm signatures", {}, 'Approved "Confirm signatures"'],
      ["feedback.kept", "Feedback report kept", { ref: "F-0123456789ab" }, "Kept a feedback report"],
      ["feedback.rejected", "Feedback report rejected", {}, "Rejected a feedback report"],
      ["outcome.unpublished", "A shareable outcome was not written", { detail: "failed" }, "A shareable outcome was not written: failed"],
      ["inbox.captured", "Todo", { detail: "capture" }, 'Note captured "Todo"'],
      ["inbox.edited", "Todo", { detail: "colour", change: { fields: ["name", "title", "text", "property:colour"] } }, 'Note changed "Todo": file name, title, text, colour'],
      ["inbox.edited", "Todo", { detail: "colour" }, 'Note changed "Todo"'],
      ["inbox.triaged", "Todo", { detail: "became T-0002, T-0003" }, 'Note "Todo" became T-0002, T-0003'],
      ["inbox.triaged", "Todo", {}, 'Note "Todo" processed'],
      ["inbox.archived", "Todo", { detail: "duplicate" }, 'Note archived "Todo": duplicate'],
      ["inbox.archived", "Todo", {}, 'Note archived "Todo"'],
      ["inbox.deleted", "Todo", { detail: "moved to the trash" }, 'Note "Todo" moved to the trash'],
      ["inbox.restored", "Todo", { detail: "restored from the trash" }, 'Note "Todo" restored from the trash'],
      ["inbox.restored", "Todo", { detail: "back from the archive" }, 'Note "Todo" moved back to the Inbox'],
      ["session.started", "Retry payouts", { ref: S }, '"Retry payouts" started'],
      ["session.started", "Session c1a0de00", { ref: S }, "Session c1a0de00 started"],
      ["session.started", "Session c1a0de00 started (codex) in atlas", { ref: S }, "Session c1a0de00 started in atlas"],
      ["session.started", "Session c1a0de00 started (codex) in atlas", {}, "Session c1a0de00 started in atlas"],
      ["session.started", "Session planning", {}, '"Session planning" started'],
      ["session.started", "12 sessions started in acme/atlas", { detail: "since 10:00" }, "12 sessions started in acme/atlas since 10:00"],
      ["session.started", "12 sessions started and none ended", { ref: S }, '"12 sessions started and none ended" started'],
      ["session.dismissed", "session c1a0de00 dismissed", { ref: S, detail: "a test" }, "Session c1a0de00 dismissed: a test"],
      ["session.dismissed", "Retry payouts", { ref: S }, '"Retry payouts" dismissed'],
      ["session.dismissed", "session c1a0de00 dismissed", {}, "A session dismissed"],
      ["job.ran", "Daily brief ran", {}, "Daily brief ran"],
      ["job.ran", "Daily brief ran", { detail: "manual" }, "Daily brief ran by hand"],
      ["job.ran", "Daily brief ran", { detail: "catchup" }, "Daily brief ran late, to catch up"],
      ["job.ran", "Daily brief ran 6 times", { detail: "since 14:05" }, "Daily brief ran 6 times since 14:05"],
      ["job.degraded", "Daily brief ran degraded", {}, "Daily brief ran, check the result"],
      ["job.degraded", "Daily brief ran degraded 3 of 9 times", { detail: "since 06:00: 1 source left out" }, "Daily brief had 3 of 9 runs to check since 06:00: 1 source left out"],
      ["job.degraded", "Daily brief ran degraded 4 times", { detail: "since 06:00" }, "Daily brief had 4 runs to check since 06:00"],
      ["job.degraded", "Daily brief ran degraded", { detail: "1 source left out" }, "Daily brief ran, check the result: 1 source left out"],
      ["job.skipped", "Backup skipped 5 times", { detail: "since 06:00: paused" }, "Backup skipped 5 times since 06:00: paused"],
      ["job.failed", "Backup failed 41 times", { detail: "since 10:00: exit 1" }, "Backup failed 41 times since 10:00: exit 1"],
      ["job.failed", "Backup failed 2 of 4 times", { detail: "since 10:00" }, "Backup failed 2 of 4 times since 10:00"],
      ["job.skipped", "Backup skipped", { detail: "paused" }, "Backup skipped: paused"],
      ["job.failed", "Backup failed", { detail: "exit 1" }, "Backup failed: exit 1"],
      ["job.failed", "Backup failed", {}, "Backup failed"],
      ["job.enabled", "Backup switched on", {}, "Backup switched on"],
      ["job.enabled", "Backup switched off", {}, "Backup switched off"],
      ["job.disabled", "Backup switched off", {}, "Backup switched off"],
      ["job.note", "Backup: note set", { detail: "Mind the disk" }, "Backup: note set: Mind the disk"],
      ["job.schedule", "Backup: schedule changed", { detail: "0 3 * * * (UTC)" }, "Backup: schedule changed: 0 3 * * * (UTC)"],
      ["jobs.paused", "Scheduled jobs paused", {}, "Scheduled jobs paused"],
      ["jobs.resumed", "Scheduled jobs resumed", {}, "Scheduled jobs resumed"],
      ["release.installed", "Installed core 0.61.0", { detail: "core 0.60.0 -> 0.61.0" }, "Dodd core 0.61.0 installed"],
      ["release.installed", "Installed core 0.61.0", { detail: "core 0.60.0 -> 0.61.0, dodd-pack-notes new -> 1.0.0" }, "Dodd core 0.61.0 installed: Dodd core 0.60.0 to 0.61.0, Notes new to 1.0.0"],
      ["release.installed", "Installed 2 pack releases", { detail: "one 1.0.0 -> 1.1.0, two new -> 2.0.0" }, "Installed 2 pack releases: one 1.0.0 to 1.1.0, two new to 2.0.0"],
    ];
    for (const [event, title, rest, words] of cases) assert.equal(say(event, title, rest), words);
    assert.deepEqual([...new Set(cases.map(([event]) => event))].sort(), Object.keys(SENTENCES).sort());
    for (const event of ["task.later", "constructor", "job.run"]) assert.equal(say(event, "ATLAS-7 Its own words", { detail: "todo -> done" }), "ATLAS-7 Its own words");
    assert.deepEqual(sentence(made("job.failed", "Backup failed", { detail: "exit 1" })).map((p) => p.as), ["key", undefined, "failed", undefined]);
    assert.deepEqual(sentence(made("job.failed", "Backup failed 41 of 90 times", { detail: "since 10:00: exit 1" })).map((p) => p.text), ["Backup", " ", "failed 41 of 90 times", " since 10:00: exit 1"]);
    for (const event of Object.keys(SENTENCES)) assert.doesNotMatch(say(event, "Bare"), /undefined|null/, event);

    // On a phone a long title gives its end up for what happened, and only for that.
    const long = "A title that goes on for as long as anybody could type it, and then for some more words";
    const without = (...gone: string[]) => (event: string, title: string, rest: Partial<FeedRow> = {}) =>
      sentence(made(event, title, rest)).map((p, i, all) => (!gone.includes(p.as ?? "") ? p.text : gone.includes(all[i - 1]!.as ?? "") ? "" : "…")).join("");
    const phone = without("rest", "end"), middle = without("end");
    const edited = { detail: "notes", change: { fields: ["notes"] } };
    for (const [said, begins, ends] of [
      [phone("task.edited", `T-0007 ${long}`, edited), 'T-0007 "A title that goes on for as long as', '…" changed: notes'],
      [phone("task.comment", `T-0007 ${long}`, { detail: "me: Yes" }), 'Comment on T-0007 "A title that goes on for as', '…": Yes'],
      [phone("mission.status", `ATLAS-7 ${long}`), '"ATLAS-7 A title that goes on for', '…" changed its status'], // a key at its beginning belongs to the title of a mission
    ]) assert.ok(said!.startsWith(begins!) && said!.endsWith(ends!) && said!.length <= 73, said);
    assert.equal(say("task.edited", `T-0007 ${long}`, edited), `T-0007 "${long}" changed: notes`, "the whole sentence is there");
    assert.equal(wordsOf(made("task.edited", `T-0007 ${long}`, edited)), `T-0007 "${long}" changed: notes`, "the search reads all of it");
    assert.equal(phone("inbox.archived", long, { detail: "The same words stand in another note that is older than this one" }), 'Note archived "A title that goes on for…": The same words stand in another note that is older than this one');
    const longer = `${long}, although nobody asked for them`;
    assert.equal(middle("task.edited", `T-07 ${long}`, edited), `T-07 "${long}" changed: notes`, "it fits into a list of middle width");
    assert.match(middle("task.edited", `T-0007 ${longer}`, edited), /^T-0007 "A title .* for some.*…" changed: notes$/);
    assert.ok(middle("task.edited", `T-0007 ${longer}`, edited).length <= 111 && phone("task.edited", `T-0007 ${longer}`, edited).length <= 73);
    assert.equal(say("task.edited", `T-0007 ${longer}`, edited), `T-0007 "${longer}" changed: notes`);
    assert.equal(middle("inbox.archived", long, { detail: "x".repeat(200) }), `Note archived "A title that goes on for…": ${"x".repeat(200)}`, "both ends are cut at the same place");
    assert.equal(phone("decision.asked", long), `Asked "${long}"`, "nothing is said after it");
    const capitals = phone("task.edited", `T-0007 ${long.toUpperCase()}`, edited);
    assert.ok(capitals.endsWith('…" changed: notes') && capitals.length <= 66, `capitals need more room: ${capitals}`);
    const lower = "moves the api of the orders to the new queue before the end of the year";
    const some = "Moves the API of the Orders to the New Queue before the End of the Year";
    assert.equal(phone("task.edited", `T-0007 ${some}`, edited).toLowerCase(), phone("task.edited", `T-0007 ${lower}`, edited).toLowerCase(), "a few capitals take nothing away");
    assert.equal(phone("task.edited", "T-0007 Retry payouts", edited), 'T-0007 "Retry payouts" changed: notes', "it fits");
    const wide = "銀行の応答が遅いときに支払いをもう一度送るまでの待ち時間を決めて、記録に残す仕事";
    const said = phone("task.edited", `T-0007 ${wide}`, edited);
    assert.ok(said.endsWith('…" changed: notes') && [...said].filter((sign) => sign > "\u3000").length <= 24, `a wide sign takes the room of two: ${said}`);
    assert.ok(phone("task.edited", `T-0007 ${"サーバー・".repeat(12)}`, edited).length < 55, "the long mark and the middle dot are wide, too");
    assert.equal(phone("inbox.archived", `${"a".repeat(23)}👩‍💻${"b".repeat(60)}`, { detail: "c".repeat(80) }), `Note archived "${"a".repeat(23)}…": ${"c".repeat(80)}`, "a sign of several characters is not cut in two");
    for (const at of [22, 23, 24, 25]) assert.doesNotMatch(sentence(made("inbox.archived", `${"a".repeat(at)}${"🙂".repeat(30)}`, { detail: "b".repeat(80) }))[0]!.text, /[\uD800-\uDBFF]$/, "no half sign");

    // A new kind of line in the code that writes the log needs a sentence here.
    const repo = path.join(import.meta.dirname, "../../..");
    const areas = new Set(Object.keys(SENTENCES).map((event) => event.split(".")[0]));
    const written = ["packages", "apps/control-plane/app", "apps/control-plane/lib", "services", "plugins"].flatMap((dir) =>
      (fs.readdirSync(path.join(repo, dir), { recursive: true }) as string[])
        .filter((f) => /\.(ts|mjs|js)$/.test(f) && !/node_modules|selftest|fixture|\bdist\b/.test(f))
        .map((f) => fs.readFileSync(path.join(repo, dir, f), "utf8"))
        .filter((text) => text.includes("recordActivity("))
        .flatMap((text) => [...text.matchAll(/\bkind: ?["'`]([a-z]+)\.([a-z]+)["'`]/g)].filter((m) => areas.has(m[1])).map((m) => `${m[1]}.${m[2]}`)));
    assert.ok(written.length > 10, `${written.length} kinds found`);
    // Review writes "review." and the outcome, so its kinds stand in the type.
    const outcomes = /\boutcome: ((?:"[a-z]+"(?: \| )?)+);/.exec(fs.readFileSync(path.join(repo, "apps/control-plane/lib/review-record.ts"), "utf8"))?.[1]?.match(/[a-z]+/g) ?? [];
    assert.ok(outcomes.includes("declined"), `${outcomes.length} outcomes found`);
    assert.deepEqual([...new Set([...written, ...outcomes.map((outcome) => `review.${outcome}`)])].filter((event) => !Object.hasOwn(SENTENCES, event)), []);
  });

  await t.test("a line of the log can't lead elsewhere, nor say a path", async () => {
    for (const href of ["javascript:alert(1)", "https://example.com/x", "//example.com/x", "/\\example.com"]) {
      for (const kind of ["task.deleted", "roadmap.step", "outcome.unpublished", "tasks.settings", "job.note", "review.later"]) tasks.recordActivity(at.stateDir, { kind, ref: "gone", title: "Faraway", detail: "x", href });
    }
    const hrefs = (await load("q=Faraway")).rows.map((r) => r.href);
    assert.equal(hrefs.length, 24);
    assert.ok(hrefs.every((href) => href === null || /^\/(tasks\/settings|system)/.test(href)), JSON.stringify(hrefs));
    // The whole error stays in the job's panel.
    const { feedRunRows } = tasks;
    const [failed] = feedRunRows([{ id: 1, job: "backup", name: "Backup", status: "failed", trigger: "cron", at: "2026-12-20T03:00:00.000Z", error: "ENOENT: no such file, open '/srv/made up/atlas/notes.md'\n    at /srv/made/up.js:1" }]);
    const words = plain(sentence({ ...made("", ""), ...failed! }));
    assert.equal(words, "Backup failed: ENOENT: no such file, open 'notes.md'");
  });

  await t.test("a release has the pack's own name, as on Versions", async () => {
    const pack = (id: string, manifest: string) => {
      put(`packs/dodd-pack-${id}/dodd.pack.yaml`, `id: ${id}\n${manifest}`);
      put(`packs/dodd-pack-${id}/package.json`, `{ "name": "dodd-pack-${id}", "version": "1.1.0" }\n`);
      put(`packs/dodd-pack-${id}/modules/${id}/dodd.module.yaml`, `name: ${id}\n`);
      return `  - ${JSON.stringify(path.join(ws, "packs", `dodd-pack-${id}`, "modules"))}\n`;
    };
    const roots = pack("notes", 'label: Team notebook\nschema: dodd.pack/1\nversion: 1.1.0\npackApi: 1\nhost: { core: ">=0.41.0 <0.42.0" }\n') + pack("old", "label: Card box\n");
    put("dodd.config.yaml", `moduleRoots:\n${roots}`);
    recheckContributions();
    const receipt = (what: string[]) => put(".dodd/updates/history/n.json", JSON.stringify({ schema: 1, source: "updater", attempt: "n1", state: "updated", startedAt: "2026-12-19T08:00:00.000Z", at: "2026-12-19T08:01:00.000Z", what }));
    receipt(["dodd-pack-notes 1.0.0 -> 1.1.0"]);
    assert.deepEqual(await says("type=release"), ["Team notebook 1.1.0 installed | /system?tab=versions"]);
    receipt(["core 0.60.0 -> 0.61.0", "dodd-pack-notes 1.0.0 -> 1.1.0", "dodd-pack-old 1.0.0 -> 1.1.0", "dodd-pack-gone 1.0.0 -> 2.0.0"]);
    assert.deepEqual(await says("type=release"), ["Dodd core 0.61.0 installed: Dodd core 0.60.0 to 0.61.0, Team notebook 1.0.0 to 1.1.0, Card box 1.0.0 to 1.1.0, Gone 1.0.0 to 2.0.0 | /system?tab=versions"], "one that does not run, one without a contract, one that is gone");
    fs.rmSync(path.join(ws, ".dodd/updates/history/n.json"));
    put("dodd.config.yaml", "moduleRoots: []\n");
    recheckContributions();
  });

  await t.test("the search finds the words of a row, and a pack with a damaged file keeps the name of its repository", async () => {
    put("packs/dodd-pack-torn/dodd.pack.yaml", "id: torn\n");
    put("packs/dodd-pack-torn/package.json", "null\n");
    put("packs/dodd-pack-torn/modules/torn/dodd.module.yaml", "name: torn\n");
    put("dodd.config.yaml", `moduleRoots:\n  - ${JSON.stringify(path.join(ws, "packs", "dodd-pack-torn", "modules"))}\n`);
    recheckContributions();
    put(".dodd/updates/history/n.json", JSON.stringify({ schema: 1, source: "updater", attempt: "n1", state: "updated", startedAt: "2026-12-19T08:00:00.000Z", at: "2026-12-19T08:01:00.000Z", what: ["core 0.60.0 -> 0.61.0", "dodd-pack-torn 1.0.0 -> 1.1.0"] }));
    const { id } = store.create({ title: "Rate table", due: "2026-12-30" });
    await next(); store.update(id, { due: "2026-12-31" });
    const row = `${id} "Rate table" due date moved to ${LAST_DAY} | /tasks?task=${id}`;
    const release = "Dodd core 0.61.0 installed: Dodd core 0.60.0 to 0.61.0, Torn 1.0.0 to 1.1.0 | /system?tab=versions";
    const found = (words: string, more = "") => says(`q=${encodeURIComponent(words)}${more}`);
    assert.deepEqual([await found("dodd CORE"), await found("torn 1.1.0 installed"), await found("to 1.1.0")], [[release], [], [release]]);
    assert.deepEqual([await found(`"rate table" due date moved to ${LAST_DAY.toLowerCase()}`), await found(`"rate table" created`)], [[row], [`${id} "Rate table" created | /tasks?task=${id}`]]);
    fs.rmSync(path.join(ws, ".dodd/updates/history/n.json"));
    put("dodd.config.yaml", "moduleRoots: []\n");
    recheckContributions();
  });

  await t.test("who: an empty Me knows since when it is recorded", async () => {
    const empty = await load("who=me");
    assert.deepEqual([empty.rows, empty.recordedSince], [[], undefined], "no line says how it came in: no date");
    tasks.withActivityActor("codex", () => tasks.captureNote(at.contentDir, "From an agent"), "mcp");
    const { rows: [line] } = await load("who=agent");
    assert.deepEqual([line!.who, (await load("who=me")).recordedSince], ["agent", line!.at]);
    assert.equal((await load("")).recordedSince, undefined);
  });

  await t.test("the address: unknown values stay on both sides and find nothing, old names move", async () => {
    const values = readFeedAddress(["ATLAS"], "type=job,task,nothing&project=none,ATLAS,GONE&who=me&since=14d&limit=70&q=%20refund%20");
    assert.deepEqual(values, { q: "refund", type: ["job", "nothing", "task"], project: ["ATLAS", "GONE", "none"], who: ["me"], since: "", limit: "50" });
    assert.equal((await load("type=all")).read, JSON.stringify(readFeedAddress(["ATLAS"], "")));
    for (const q of ["project=GONE&type=task", "type=nothing", "who=nobody"]) { const { read, rows } = await load(q); assert.deepEqual([read, rows], [JSON.stringify(readFeedAddress([], q)), []], q); }
    for (const [old, now] of [["days=1", "since=24h"], ["days=30&area=decision", "since=30d&type=review"], ["area=task&q=x", "q=x&type=task"]]) assert.equal(renamedQuery("/activity", old!), now);
  });

  await t.test("a source that can't be read is named, the others stay", { skip: process.platform === "win32" || process.getuid?.() === 0 ? "needs file modes that count" : false }, async () => {
    put(".dodd/updates/history/a.json", JSON.stringify({ schema: 1, source: "updater", attempt: "a1", state: "updated", startedAt: "2026-12-20T08:00:00.000Z", at: "2026-12-20T08:01:00.000Z", what: ["core 0.1.0 -> 0.2.0"] }));
    put("content/tasks/settings.yaml", "projects: []\n");
    const note = tasks.captureNote(at.contentDir, "Still here", "capture");
    const asked = tasks.askDecision(at.stateDir, { question: "Last one?", options: ["Yes", "No"], asked_by: { kind: "session", ref: "someone" } });
    const file = (dir: string, starts: string) => `${dir}/${fs.readdirSync(path.join(ws, dir)).find((f) => f.startsWith(starts))}`;
    const view = async () => {
      const { error, partial, rows, projects } = await loadFeedPage("limit=500");
      assert.equal(error, undefined);
      return { partial: (partial ?? []).map((p) => p.name), reasons: (partial ?? []).map((p) => p.reason).join(" "), rows: JSON.stringify([projects, rows]), count: rows.length };
    };
    const base = await view();
    assert.deepEqual(base.partial, []);
    const triaged = `content/inbox/triaged/${fs.readdirSync(path.join(at.contentDir, "inbox/triaged"))[0]}`;
    /** Its name in the alert, a file and what damages it, the folders above it, and what of it only the page looks at. */
    const sources: [string, string, string | null, string[]][] = [
      ["Tasks", file("content/tasks", "T-0002"), "---\ntitle: [\n---\n", ["content/tasks"]],
      ["Task settings", "content/tasks/settings.yaml", "projects: [\n", []],
      ["Projects", "content/projects/atlas/project.yaml", "version: [\n", ["content/projects", "content/projects/atlas"]],
      ["Missions", "content/missions/2026-12-01-refunds/README.md", "---\ntitle: [\n---\n", ["content/missions", "content/missions/2026-12-01-refunds"]],
      ["Roadmaps", "content/roadmaps/plan/README.md", null, ["content/roadmaps"]],
      ["Questions", `.dodd/decisions/${asked.id}.json`, "{", [".dodd/decisions"]],
      ["Inbox", `content/${note.id}`, "---\ncaptured: [\n---\n", ["content/inbox", triaged]],
      ["Activity", file(".dodd/activity", "20"), "not a line\n", [".dodd/activity"]],
      ["Releases", ".dodd/updates/history/a.json", "{", [".dodd/updates/history"]],
    ];
    const wrong: string[] = [];
    for (const [name, rel, damaged, folders] of sources) {
      const full = path.join(ws, rel);
      const named = async (what: string) => {
        const got = await view();
        // What was read before and has not changed since is still true: then nothing is missing.
        if (!got.partial.includes(name) && got.rows !== base.rows) wrong.push(`${name}, ${what}: not named (${got.partial})`);
        if (got.reasons.includes(ws)) wrong.push(`${name}, ${what}: ${got.reasons}`);
        if (!got.count) wrong.push(`${name}, ${what}: no rows`);
      };
      const fine = async (what: string) => {
        if ((await view()).rows !== base.rows) wrong.push(`${name}, ${what}: not as before once it is fine again`);
      };
      fs.renameSync(full, `${full}.kept`);
      const gone = await view();
      if (gone.partial.length) wrong.push(`${name}, missing: ${gone.partial} named`);
      fs.renameSync(`${full}.kept`, full);
      if (damaged !== null) {
        const bytes = fs.readFileSync(full);
        fs.writeFileSync(full, damaged);
        await named("damaged");
        fs.writeFileSync(full, bytes);
        await fine("damaged");
      }
      for (const [target, mode] of [...(damaged === null ? [] : [[rel, 0o000]]), ...folders.flatMap((f) => [[f, 0o000], [f, 0o444]])] as [string, number][]) {
        const place = path.join(ws, target);
        const before = fs.statSync(place).mode;
        fs.chmodSync(place, mode);
        try {
          await named(`${target} with mode ${mode.toString(8)}`);
        } finally {
          fs.chmodSync(place, before);
        }
        await fine(`${target} with mode ${mode.toString(8)}`);
      }
    }
    assert.deepEqual(wrong, []);

    // The Project filter's list is not known then: a chosen project must not turn into all of them.
    const rel = path.join(ws, "content/projects/atlas/project.yaml");
    fs.chmodSync(rel, 0);
    assert.deepEqual(JSON.parse((await loadFeedPage("project=ATLAS")).read).project, ["ATLAS"]);
    fs.chmodSync(rel, 0o644);
  });
});
