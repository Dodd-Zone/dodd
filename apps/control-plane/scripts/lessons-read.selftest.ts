// Self-test: what the Lessons page reads (lib/data/lesson-list.ts, lib/pages/lessons.ts), over a made-up workspace.
//   - every lesson stands in the list once, by how it does: waiting, recurring, working, never used, not in use;
//   - what can't be read is named and no number is made up for it; the rest stays;
//   - paused lessons are listed as waiting; opening writes nothing.
// Run: node --conditions=react-server --import tsx scripts/lessons-read.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { lessonFile, stateFile, writeLesson, writeLessons } from "../e2e/fixtures/lessons.mjs";

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-lessons-list-"));
process.env.DODD_HOME = ws;
after(() => fs.rmSync(ws, { recursive: true, force: true }));
const files = () => fs.readdirSync(ws, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = path.join(e.parentPath, e.name); return [f, fs.statSync(f).mtimeMs]; });

test("the lessons are read once and as they are", async () => {
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  writeLessons(ws, await import("@dodd/lessons"));
  const { readLessonList } = await import("../lib/data/lesson-list");
  const { loadLessonsPage } = await import("../lib/pages/lessons");

  const before = files();
  const page = await loadLessonsPage();
  assert.deepEqual([files(), page.partial, page.error], [before, [], undefined], "nothing is written, nothing is missing");
  assert.deepEqual(page.rows.map((l) => [l.state, l.id, l.deliveries, l.recurrences]), [
    ["waiting", "name-the-ledger", 0, 0],
    ["recurring", "check-bank-cutoff-times", 18, 3], ["recurring", "verify-webhook-replays", 14, 2], ["recurring", "log-upstream-timeout-code", 22, 1],
    ["working", "prefer-small-prs", 41, 0], ["working", "use-idempotency-keys-refunds", 29, 0], ["working", "check-eu-vat-rounding", 15, 0], ["working", "run-soak-test-before-release", 0, 0],
    ["unused", "audit-legacy-csv-exporter", 0, 0], ["unused", "verify-helix-archive-bucket", 0, 0],
    ["inactive", "split-dead-letter-replays", 0, 0],
  ]);
  assert.deepEqual([page.counts, page.waiting], [{ lessons: 11, deliveries: 139 }, { candidates: 2, approvals: 2 }]);
  const lesson = (id: string, rows = page.rows) => rows.find((l) => l.id === id)!;
  assert.deepEqual([lesson("check-eu-vat-rounding").waits, lesson("check-eu-vat-rounding").rung], ["change", 2], "sessions get the approved version, so that is shown");
  assert.deepEqual(lesson("check-bank-cutoff-times").proposal, { text: "always on: recurred 1 time(s) after it was injected: the reminder alone is not enough", apply: 4 });
  assert.equal(lesson("check-bank-cutoff-times").cases[0]!.href, "/library?item=missions%2F2026-12-01-payouts%2Fsessions%2Fcase-0%2Fsummary.md");

  // A file with an error: a lesson sessions still get stays, with a word about it; one that nobody gets is named above the list.
  fs.writeFileSync(lessonFile(ws, "prefer-small-prs"), "---\ntitle: a: b\n---\n");
  writeLesson(ws, "no-summary", "No summary", { summary: "" });
  let read = readLessonList(ws);
  assert.ok(lesson("prefer-small-prs", read.lessons).problem);
  assert.deepEqual(read.unreadable.map((u) => [u.name, u.item]), [["no-summary", true]]);
  assert.match(read.unreadable[0]!.reason, /^content\/vault\/lessons\/no-summary\/README\.md is not a valid lesson, so no session gets it: .*summary.*\. Correct the file, then retry\.$/);

  // The log of the deliveries, then the queue: what they would say is not known, and not 0.
  const swap = (name: string, text: string, check: () => void) => {
    const was = fs.readFileSync(stateFile(ws, name));
    fs.writeFileSync(stateFile(ws, name), text);
    check();
    fs.writeFileSync(stateFile(ws, name), was);
  };
  const log = stateFile(ws, "fired.jsonl");
  fs.renameSync(log, `${log}.away`);
  assert.deepEqual(readLessonList(ws).lessons.filter((l) => l.state === "working"), [], "no log yet: nothing was delivered");
  fs.mkdirSync(log);
  read = readLessonList(ws);
  fs.rmdirSync(log);
  fs.renameSync(`${log}.away`, log);
  assert.deepEqual([read.unreadable[0]!.name, lesson("audit-legacy-csv-exporter", read.lessons).state, lesson("audit-legacy-csv-exporter", read.lessons).deliveries, lesson("check-bank-cutoff-times", read.lessons).state], ["Deliveries", "unknown", null, "recurring"]);
  swap("queue.json", "{", () => {
    read = readLessonList(ws);
    assert.deepEqual([read.unreadable[0]!.name, read.waiting.candidates, lesson("check-bank-cutoff-times", read.lessons).state, lesson("check-bank-cutoff-times", read.lessons).recurrences], ["Candidates and recurrences", null, "unknown", null]);
  });
  // No approval on this machine, or a damaged one: each lesson is there and waits.
  swap("activations.json", "{", () => {
    read = readLessonList(ws);
    assert.deepEqual([read.activation, new Set(read.lessons.map((l) => l.state)), read.lessons.length], ["corrupt", new Set(["waiting"]), 10]);
    assert.deepEqual([lesson("check-bank-cutoff-times", read.lessons).recurrences, lesson("check-bank-cutoff-times", read.lessons).proposal], [3, undefined], "its numbers are still true");
  });
  for (const { reason } of read.unreadable) assert.ok(!reason.includes(ws), reason);
  // The folder itself.
  const folder = path.join(ws, "content", "vault", "lessons");
  fs.renameSync(folder, `${folder}-away`);
  fs.writeFileSync(folder, "");
  assert.throws(() => readLessonList(ws), /^Error: The folder content\/vault\/lessons can't be read: the system says ENOTDIR\. Check it, then retry\.$/);
});
