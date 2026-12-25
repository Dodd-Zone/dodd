// What a new session is told about the sessions before it: the newest next step, also days later, and answers nobody
// has read. Temp workspaces only.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setPresenceNote } from "@dodd/core-lib/presence";
import { answerDecision, askDecision, buildBrief, findSessionLogs, getDecision, markDelivered, presenceNextActions, unreadAnswersLine, withSavedNextActions } from "./index.ts";
import { draftOf } from "./round-model.ts";
import { lookDigest, readDrafts, saveDraft, sendAnswers } from "./round-owner.ts";
import { askRound, getRound, readAnswers } from "./rounds.ts";
import { resumeCommandFor } from "./session-agents.ts";

const root = mkdtempSync(join(tmpdir(), "dodd-continue-"));
const [A, B, C] = ["aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002", "cccccccc-0000-4000-8000-000000000003"];
const now = new Date("2026-12-25T12:00:00Z");
let n = 0;
const fresh = () => {
  const ws = join(root, String(++n)), contentDir = join(ws, "content"), stateDir = join(ws, ".dodd");
  mkdirSync(contentDir, { recursive: true });
  const log = (folder: string, file: string, session: string, date: string, next: string | null, { status = "partial", at = `${date}T10:00:00Z` } = {}) => {
    const path = join(contentDir, "missions/alpha/sessions", folder, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `---\ntype: session\nsession_id: ${session}\nharness: codex\ndate: ${date}\nstatus: ${status}\n${next ? `next:\n  date: ${date}\n  action: ${next}\n` : ""}---\n\n# Log\n`);
    utimesSync(path, new Date(at), new Date(at));
  };
  const nexts = () => withSavedNextActions(presenceNextActions(stateDir, now, 50), contentDir, now).map((x) => x.next);
  const found = (session: string) => [...findSessionLogs(contentDir, { session_id: session })].map((m) => [m.path.split("/").at(-1), m.next?.action]);
  return { contentDir, stateDir, log, nexts, found };
};

try {
  // Of the logs in one folder the one written last counts, whichever file it is.
  {
    const { log, found, nexts } = fresh();
    log("2026-12-20-one", "summary.md", A, "2026-12-20", "Old step one");
    log("2026-12-20-one", "handoff.md", A, "2026-12-24", "New step nine");
    log("2026-12-20-one", "interaction-log.md", A, "2026-12-25", null);
    assert.deepEqual(found(A), [["handoff.md", "New step nine"]]);
    log("2026-12-20-one", "summary.md", A, "2026-12-24", "Newest step", { at: "2026-12-24T11:00:00Z" });
    assert.deepEqual(found(A), [["summary.md", "Newest step"]], "two logs of one day: the one saved later");
    log("2026-12-20-one", "summary.md", A, "2026-12-25", null, { status: "complete" });
    assert.deepEqual([found(A), nexts()], [[["summary.md", undefined]], []], "finished: the old step isn't offered any more");
  }

  // The brief names what the logs of the last 14 days leave open.
  {
    const { contentDir, stateDir, log, nexts } = fresh();
    log("2026-12-23-late", "handoff.md", A, "2026-12-23", "Build the export");
    log("2026-12-24-other", "handoff.md", B, "2026-12-24", "Check the port");
    log("2026-12-22-done", "summary.md", C, "2026-12-22", "Nothing any more", { status: "complete" });
    log("2026-12-01-old", "handoff.md", C, "2026-12-01", "Long ago");
    assert.deepEqual(nexts(), ["Check the port", "Build the export"]);
    const text = buildBrief({ now, tasks: [], decisions: [], missions: [], jobs: null, paused: null, untracked: null, needsYou: null, nextActions: withSavedNextActions([], contentDir, now), source: "test" });
    assert.match(text, /## Next actions \(2\)\n- Check the port \(codex, content\/missions\/alpha\/sessions\/2026-12-24-other\/handoff\.md\)/);

    // Of two next steps of one session, the note and the log, the one written later counts.
    setPresenceNote(stateDir, A, { next: "Write the tests" }, { now: Date.parse("2026-12-25T11:00:00Z") });
    assert.deepEqual(nexts(), ["Write the tests", "Check the port"]);
    log("2026-12-23-late", "handoff.md", A, "2026-12-25", "Open the pull request", { at: "2026-12-25T11:30:00Z" });
    assert.deepEqual(nexts(), ["Open the pull request", "Check the port"]);

    // A log that says complete ends the session's older note, not one written after it. A checkout gives an old log a
    // new file time; the day it names still counts.
    log("2026-12-23-late", "handoff.md", A, "2026-12-25", null, { status: "complete", at: "2026-12-25T11:30:00Z" });
    assert.deepEqual(nexts(), ["Check the port"]);
    setPresenceNote(stateDir, A, { next: "Answer the review" }, { now: Date.parse("2026-12-25T11:40:00Z") });
    assert.deepEqual(nexts(), ["Answer the review", "Check the port"]);
    log("2026-12-23-late", "handoff.md", A, "2026-12-23", null, { status: "complete", at: "2026-12-25T11:50:00Z" });
    assert.deepEqual(nexts(), ["Answer the review", "Check the port"]);

    // The same session finished elsewhere, and another session that finished the work in the same folder.
    log("2026-12-25-later", "summary.md", B, "2026-12-25", null, { status: "complete" });
    log("2026-12-23-late", "summary.md", C, "2026-12-25", null, { status: "complete", at: "2026-12-25T11:45:00Z" });
    rmSync(join(stateDir, "presence"), { recursive: true });
    assert.deepEqual(nexts(), []);
  }

  // Two Codex sessions of the same minute: their ids begin alike, and each keeps its next step.
  {
    const { stateDir, log, nexts } = fresh();
    const [X, Y] = ["019b5555-1111-7000-8000-0000000000a1", "019b5555-9999-7000-8000-0000000000b2"];
    setPresenceNote(stateDir, X, { next: "Finish the export" }, { now: Date.parse("2026-12-25T10:00:00Z") });
    log("2026-12-25-port", "handoff.md", Y, "2026-12-25", "Check the port", { at: "2026-12-25T11:00:00Z" });
    assert.deepEqual(nexts(), ["Check the port", "Finish the export"]);
    log("2026-12-25-port", "handoff.md", Y, "2026-12-25", "Check the port", { at: "2026-12-25T09:00:00Z" });
    assert.deepEqual(nexts(), ["Finish the export", "Check the port"]);
  }

  // A handoff as 0.66.0 wrote it says nothing about a next step, so the one of the summary still counts.
  {
    const { contentDir, log, found, nexts } = fresh();
    const old = join(contentDir, "missions/alpha/sessions/2026-12-24-old/handoff.md");
    log("2026-12-24-old", "summary.md", A, "2026-12-24", "Build the export");
    writeFileSync(old, `---\naliases:\n  - 2026-12-24-old-handoff\ntype: session\nsession_id: ${A}\ndate: 2026-12-24\nstatus: in-progress\n---\n\n# Handoff\n`);
    utimesSync(old, new Date("2026-12-24T11:00:00Z"), new Date("2026-12-24T11:00:00Z"));
    assert.deepEqual([found(A), nexts()], [[["handoff.md", "Build the export"]], ["Build the export"]]);
    log("2026-12-24-old", "summary.md", A, "2026-12-24", null, { status: "complete", at: "2026-12-24T12:00:00Z" });
    assert.deepEqual([found(A), nexts()], [[["summary.md", undefined]], []]);
  }

  // A summary after the handoff that names no next step keeps the handoff's, with its path and its time.
  {
    const { contentDir, stateDir, log, found, nexts } = fresh();
    log("2026-12-25-two", "handoff.md", A, "2026-12-25", "Build the export", { at: "2026-12-25T08:00:00Z" });
    log("2026-12-25-two", "summary.md", A, "2026-12-25", null, { at: "2026-12-25T10:00:00Z" });
    assert.deepEqual([found(A), nexts()], [[["summary.md", "Build the export"]], ["Build the export"]]);
    assert.match(withSavedNextActions([], contentDir, now)[0]!.path!, /two\/handoff\.md$/);
    setPresenceNote(stateDir, A, { next: "Write the tests" }, { now: Date.parse("2026-12-25T09:00:00Z") });
    assert.deepEqual(nexts(), ["Write the tests"]);
  }

  // A log that says complete ends the step, whatever days the two name: the file saved later counts. After a checkout,
  // which writes both at once, the days do.
  for (const [handoff, summary] of [["2026-12-26", "2026-12-25"], ["2026-12-25", "2026-12-24"]] as const) {
    const { log, nexts } = fresh();
    log("2026-12-24-one", "handoff.md", A, handoff, "Build the export", { at: "2026-12-25T09:00:00Z" });
    assert.deepEqual(nexts(), ["Build the export"]);
    log("2026-12-24-one", "summary.md", A, summary, null, { status: "complete", at: "2026-12-25T10:00:00Z" });
    assert.deepEqual(nexts(), [], `finished: handoff ${handoff}, summary ${summary}`);
    log("2026-12-24-one", "summary.md", A, summary, null, { status: "complete", at: "2026-12-25T09:00:02Z" });
    assert.deepEqual(nexts(), ["Build the export"]);
    log("2026-12-24-one", "summary.md", A, "2026-12-23", "Old step", { at: "2026-12-25T09:00:02Z" });
    assert.deepEqual(nexts(), ["Build the export"]);
  }

  // The same when the log that says complete is in a later folder.
  {
    const { log, nexts } = fresh();
    log("2026-12-24-one", "handoff.md", A, "2026-12-26", "Build the export", { at: "2026-12-25T09:00:00Z" });
    log("2026-12-25-two", "summary.md", A, "2026-12-25", null, { status: "complete", at: "2026-12-25T10:00:00Z" });
    assert.deepEqual(nexts(), []);
  }

  // A task closed by hand in its file has no time of closing: the row warns as long as the log counts.
  {
    const { contentDir, log } = fresh();
    log("2026-12-24-one", "handoff.md", A, "2026-12-24", "Build the export");
    const [row] = withSavedNextActions([], contentDir, now, [{ id: "T-0012", sessions: [A], status: "done" }]);
    assert.match(JSON.stringify(row), /its task T-0012 is closed, check first/);
  }

  // A closed task doesn't hide the step: its row says so, behind the open ones, until four days after the close.
  {
    const { contentDir, log } = fresh();
    log("2026-12-24-task", "handoff.md", A, "2026-12-24", "Build the export", { at: "2026-12-24T11:00:00Z" });
    log("2026-12-23-older", "handoff.md", B, "2026-12-23", "Check the port");
    const rows = (...done: (string | undefined)[]) => withSavedNextActions([], contentDir, now, done.map((done_at, i) => ({ id: `T-${i + 1}`, sessions: [A], done_at })))
      .map((r) => `${r.next}${/;.*/.exec(r.seen)?.[0] ?? ""}`);
    const [port, plain] = ["Check the port", "Build the export"];
    assert.deepEqual([rows(), rows("2026-12-24T12:00:00Z", undefined)], [[plain, port], [plain, port]]);
    assert.deepEqual(rows("2026-12-24T11:02:00Z"), [port, `${plain}; its task T-1 is closed, check first`]);
    assert.deepEqual(rows("2026-12-24T11:02:00Z", "2026-12-20T10:00:00Z"), [port, `${plain}; its tasks are closed, check first`]);
    assert.equal(rows("2026-12-20T10:00:00Z").length, 2, "closed long before the step was saved: four days from the save");
    const later = (day: string) => withSavedNextActions([], contentDir, new Date(`${day}T12:00:00Z`), [{ id: "T-1", sessions: [A], done_at: "2026-12-24T18:00:00Z" }]).map((r) => r.next);
    assert.deepEqual([later("2026-12-28"), later("2026-12-29")], [[port, plain], [port]]);
  }

  // Saved after midnight under the day the session began: newer than its note of that night.
  {
    const { stateDir, log, nexts } = fresh();
    setPresenceNote(stateDir, A, { next: "Write the tests" }, { now: new Date("2026-12-25T00:10:00").getTime() });
    log("2026-12-24-night", "handoff.md", A, "2026-12-24", "Build the export", { at: "2026-12-25T01:30:00" });
    assert.deepEqual(nexts(), ["Build the export"]);
  }

  // The newest first, also when older notes of sessions are many, and the rest is counted.
  {
    const { contentDir, stateDir, log, nexts } = fresh();
    for (let i = 1; i <= 6; i++) setPresenceNote(stateDir, `dddddddd-0000-4000-8000-00000000000${i}`, { next: `Note ${i}` }, { now: Date.parse(`2026-12-25T0${i}:00:00Z`) });
    log("2026-12-25-now", "handoff.md", A, "2026-12-25", "Build the export", { at: "2026-12-25T09:00:00Z" });
    assert.deepEqual(nexts(), ["Build the export", "Note 6", "Note 5", "Note 4", "Note 3", "Note 2", "Note 1"]);
    const text = buildBrief({ now, tasks: [], decisions: [], missions: [], jobs: null, paused: null, untracked: null, needsYou: null, nextActions: withSavedNextActions(presenceNextActions(stateDir, now, 50), contentDir, now), source: "test" });
    assert.match(text, /## Next actions \(7\)\n- Build the export [^]*\n- and 4 more /);
  }

  // An answer that came after the session ended is in the brief until someone reads it.
  {
    const { stateDir } = fresh();
    mkdirSync(stateDir, { recursive: true });
    const line = () => unreadAnswersLine(stateDir);
    const ask = (question: string, asked_by: { kind: "session" | "job"; ref: string }) => askDecision(stateDir, { question, options: ["CSV", "Parquet"], asked_by });
    const q = ask("Which export\nformat do we use for the reports?", { kind: "session", ref: A });
    assert.equal(line(), "", "still open: it waits for the user, not for a session");
    answerDecision(stateDir, q.id, "Parquet");
    answerDecision(stateDir, ask("Of a job?", { kind: "job", ref: "nightly" }).id, "CSV");
    assert.equal(line(), `Answered, not read yet (decision_get, round_get): ${q.id} Which export format do …`);
    assert.equal(unreadAnswersLine(stateDir, new Date(Date.now() + 15 * 86_400_000)), "");
    setPresenceNote(stateDir, A, { doing: "Reports" });
    assert.equal(line(), "", "the session that asked is at work: it reads its own answer");
    rmSync(join(stateDir, "presence"), { recursive: true });

    const round = askRound(stateDir, { title: "Version 2", settles: "What comes first.", asked_by: { kind: "session", ref: B }, questions: [{ question: "The name?", kind: "text" }, { question: "The day?", kind: "text" }] }).id;
    saveDraft(stateDir, round, "1", null, { text: "Shelf" });
    assert.doesNotMatch(line(), /Version 2/, "typed, not sent");
    const asked = getRound(stateDir, round).questions[0]!;
    sendAnswers(stateDir, round, { 1: lookDigest(asked, draftOf(asked, readDrafts(stateDir, round))) });
    assert.ok(line().includes(`${round} Version 2`) && line().includes(q.id) && line().length <= 160, line());
    assert.doesNotMatch(line(), /Shelf|Parquet/, "the answer itself is read with a record of the reading");
    readAnswers(stateDir, round, "codex");
    assert.doesNotMatch(line(), /Version 2/);
    markDelivered(stateDir, [getDecision(stateDir, q.id)!]);
    assert.equal(line(), "");
  }

  // A command is offered only for a well-formed session id.
  assert.equal(resumeCommandFor(A, "codex"), `codex resume ${A}`);
  for (const id of ["a b", "a/b", "-a", ""]) assert.equal(resumeCommandFor(id), null, JSON.stringify(id));

  console.log("[continue work selftest] OK   newest step, steps of the last days, unread answers, reopen command");
} finally {
  rmSync(root, { recursive: true, force: true });
}
