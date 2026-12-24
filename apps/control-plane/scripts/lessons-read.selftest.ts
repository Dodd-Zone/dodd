// @selftest react-server
// Self-test: what the Lessons page reads (lib/data/lesson-list.ts, lib/pages/lessons.ts), over a made-up workspace.
//   - every lesson stands in the list once, by how it does: waiting, recurring, working, never used, not in use;
//   - what can't be read is named and no number is made up for it; the rest stays;
//   - paused lessons are listed as waiting; opening writes nothing;
//   - each source missing, damaged, a folder in its place and not allowed: only a missing one is empty, and after the repair all is as before.
// Run: node --conditions=react-server --import tsx scripts/lessons-read.selftest.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
  const { lessonText, readLessonList } = await import("../lib/data/lesson-list");
  const { loadLesson, loadLessonsPage } = await import("../lib/pages/lessons");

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
  assert.deepEqual([page.counts, page.waiting], [{ lessons: 11, deliveries: 139 }, { candidates: ["c1", "c2"], approvals: ["check-eu-vat-rounding", "name-the-ledger"] }]);
  const all11 = readLessonList(ws);
  const lesson = (id: string, rows = all11.lessons) => rows.find((l) => l.id === id)!;
  assert.deepEqual([lesson("check-eu-vat-rounding").waits, lesson("check-eu-vat-rounding").rung], ["change", 2], "sessions get the approved version, so that is shown");
  assert.deepEqual(lesson("check-bank-cutoff-times").proposal, { next: 4, why: "Its problem came back 3 times, once after a session got it, so a reminder alone is not enough.", auto: true });
  assert.deepEqual(lesson("check-bank-cutoff-times").cases.map((c) => c.date), ["2026-12-20", "2026-12-19", "2026-12-18"], "the newest first");
  assert.equal(lesson("check-bank-cutoff-times").cases[0]!.href, "/library?item=missions%2F2026-12-01-payouts%2Fsessions%2Fcase-0%2Fsummary.md");
  assert.deepEqual(new Set(all11.lessons.map((l) => l.verified)), new Set(["2026-12-01"]), "each has the date of its file, also the one that waits");
  assert.ok(all11.lessons.every((l) => l.writable), "each file can be changed, also the one whose change waits");
  assert.ok(!("cases" in page.rows[0]!) && !("sources" in page.rows[0]!), "the list sends only what its rows say");

  const none = { words: [], tools: [], inputs: [], folders: [] };
  assert.deepEqual(["check-bank-cutoff-times", "use-idempotency-keys-refunds", "check-eu-vat-rounding", "prefer-small-prs", "split-dead-letter-replays"].map((id) => lesson(id).setOff), [
    { ...none, words: ["payout", "bank"] }, { ...none, tools: ["^Bash$"], inputs: ["deploy"] }, { ...none, words: ["payout", "bank"] }, none, none,
  ], "what sets it off: as approved, and nothing for one that every session or that no session gets");

  // One lesson in full.
  const now1 = files();
  const open = await loadLesson("check-bank-cutoff-times");
  assert.deepEqual([files(), open.error, open.partial, open.missing, open.paused], [now1, undefined, [], undefined, false], "opening a lesson writes nothing");
  assert.equal(open.text, "<p>The whole story of check-bank-cutoff-times.</p>\n");
  assert.deepEqual(open.sources.map((s) => [s.label, s.copy]), [
    ["vault/lessons/check-bank-cutoff-times/README.md", "content/vault/lessons/check-bank-cutoff-times/README.md"], ["missions/2026-12-01-payouts/README.md", "content/missions/2026-12-01-payouts/README.md"],
  ]);
  assert.ok(!JSON.stringify(open).includes(path.basename(ws)), "no full path");
  for (const none of ["", "nothing", "../../../secret", "constructor"]) assert.equal((await loadLesson(none)).missing, true, `"${none}" is no lesson`);

  // Each source broken once, and repaired. `held`: takes the right to read it away; root may read everything.
  const now = Date.now();
  const good = readLessonList(ws, now);
  const root = process.getuid?.() === 0;
  const held = (file: string) => {
    const all = fs.statSync(file).isDirectory() ? "(OI)(CI)(RD)" : "(RD)";
    const rights = (...args: string[]) => execFileSync("icacls", [file, ...args], { stdio: "ignore", windowsHide: true });
    if (process.platform === "win32") return rights("/deny", `*S-1-1-0:${all}`), () => rights("/remove:d", "*S-1-1-0");
    const { mode } = fs.statSync(file);
    fs.chmodSync(file, 0);
    return () => fs.chmodSync(file, mode);
  };
  const instead = (file: string, put: () => void) => {
    fs.renameSync(file, `${ws}-away`);
    put();
    return () => {
      fs.rmSync(file, { recursive: true, force: true });
      fs.renameSync(`${ws}-away`, file);
    };
  };
  const [missing, folder] = [(file: string) => instead(file, () => {}), (file: string) => instead(file, () => fs.mkdirSync(file))];
  const text = (words: string) => (file: string) => instead(file, () => fs.writeFileSync(file, words));
  type Read = ReturnType<typeof readLessonList>;
  const broken = (what: string, repair: () => void, check: (read: Read) => void) => {
    try {
      const read = readLessonList(ws, now);
      for (const { reason } of read.unreadable) assert.ok(!reason.includes(ws) && !reason.includes("\n"), reason);
      check(read);
    } catch (err) {
      (err as Error).message = `${what}: ${(err as Error).message}`;
      throw err;
    } finally {
      repair();
    }
    assert.deepEqual(readLessonList(ws, now), good, `${what}: right again after the repair`);
  };
  /** What nobody may read: a folder in place of a file, and no right to it. */
  const shut = root ? [folder] : [folder, held];
  const names = (read: Read) => read.unreadable.map((u) => u.name);
  /** The open lesson while something is broken: what it can't say, and why it can't be read at all. */
  const shown = async (put: () => () => void, id: string) => {
    const repair = put();
    try {
      const view = await loadLesson(id);
      assert.ok(!JSON.stringify(view).includes(path.basename(ws)), "no full path");
      return view;
    } finally {
      repair();
    }
  };
  const [CUTOFF, PRS, NEW] = ["check-bank-cutoff-times", "prefer-small-prs", "name-the-ledger"];
  const [log, queue, approvals] = ["fired.jsonl", "queue.json", "activations.json"].map((name) => stateFile(ws, name));

  // The log of the deliveries.
  broken("no log", missing(log!), (read) => {
    assert.deepEqual([names(read), lesson(PRS, read.lessons).state, lesson(PRS, read.lessons).deliveries], [[], "unused", 0]);
  });
  for (const put of shut) broken("the log is shut", put(log!), (read) => {
    assert.deepEqual([names(read), new Set(read.lessons.map((l) => l.deliveries)), lesson(PRS, read.lessons).state, lesson(CUTOFF, read.lessons).state], [["Deliveries"], new Set([null]), "unknown", "recurring"]);
    assert.match(read.unreadable[0]!.reason, /fired\.jsonl, then retry: the system says E[A-Z]+\.$/);
  });
  broken("two damaged lines", text(`${fs.readFileSync(log!, "utf8")}{"at":\n{"at":"never","lesson":"${PRS}"}\n`)(log!), (read) => {
    assert.deepEqual([names(read), lesson(PRS, read.lessons).deliveries, lesson(PRS, read.lessons).state], [["Deliveries"], 41, "working"], "what it does say is counted");
    assert.match(read.unreadable[0]!.reason, /^2 lines of the file .* are damaged, /);
    assert.deepEqual([lesson("audit-legacy-csv-exporter", read.lessons).deliveries, lesson("audit-legacy-csv-exporter", read.lessons).state], [null, "unknown"], "never used is not known");
  });

  // The queue: the candidates and what came back.
  broken("no queue", missing(queue!), (read) => {
    assert.deepEqual([names(read), read.waiting.candidates, lesson(CUTOFF, read.lessons).state, lesson(CUTOFF, read.lessons).recurrences], [[], [], "working", 0]);
  });
  const shape = JSON.stringify({ ...JSON.parse(fs.readFileSync(queue!, "utf8")), recurrences: { [CUTOFF]: [null] } });
  for (const put of [...shut, text("{"), text("[]"), text(shape)]) broken("the queue is shut or damaged", put(queue!), (read) => {
    assert.deepEqual([names(read), read.waiting.candidates, lesson(CUTOFF, read.lessons).state, lesson(CUTOFF, read.lessons).recurrences], [["Candidates and recurrences"], null, "unknown", null]);
  });

  const oneDay = { ...JSON.parse(fs.readFileSync(queue!, "utf8")), recurrences: { [CUTOFF]: [[undefined, "none"], ["2026-12-20", "first", "2026-12-20T08:00:00Z"], ["2026-12-20", "second", "2026-12-20T09:00:00Z"]].map(([date, what, recordedAt]) => ({ path: "missions/a/summary.md", date, what, recordedAt })) } };
  broken("two recurrences of one day and one without a date", text(JSON.stringify(oneDay))(queue!), (read) => {
    assert.deepEqual([names(read), lesson(CUTOFF, read.lessons).cases.map((c) => c.what)], [[], ["second", "first", "none"]]);
  });
  broken("a recurrence with a damaged date", text(JSON.stringify({ ...oneDay, recurrences: { [CUTOFF]: [{ path: "missions/a/summary.md", date: 3 }] } }))(queue!), (read) => {
    assert.deepEqual([names(read), read.lessons.length], [["Candidates and recurrences"], 11]);
  });

  // What the last intake could not read: each file once, with all that is wrong with it. An entry of another shape hides nothing.
  const errors = [{ path: "missions/a/summary.md", error: "title is required" }, { path: "missions/b/summary.md", error: "Could not read source" }, { path: "missions/a/summary.md", error: "summary is required" }, null, { path: "missions/c/summary.md" }];
  broken("an intake with errors", text(JSON.stringify({ ...JSON.parse(fs.readFileSync(queue!, "utf8")), intake: { at: new Date().toISOString(), errors } }))(queue!), (read) => {
    assert.deepEqual([names(read), read.waiting.candidates, read.intake], [[], ["c1", "c2"], [{ name: "missions/a/summary.md", reason: "title is required; summary is required" }, { name: "missions/b/summary.md", reason: "Could not read source" }, { name: "missions/c/summary.md", reason: "it could not be read" }]]);
  });

  // The approvals: without them no session gets a lesson, and each one is there and waits, with its true numbers.
  for (const [activation, put] of [["none", missing], ...[...shut, text("{")].map((p) => ["corrupt", p] as const)] as const) broken(`approvals: ${activation}`, put(approvals!), (read) => {
    assert.deepEqual([read.activation, names(read), new Set(read.lessons.map((l) => l.state)), read.lessons.length], [activation, [], new Set(["waiting"]), 11]);
    assert.deepEqual([lesson(CUTOFF, read.lessons).recurrences, lesson(CUTOFF, read.lessons).proposal], [3, undefined]);
  });
  const record = JSON.parse(fs.readFileSync(approvals!, "utf8"));
  record.lessons[PRS].digest = "0".repeat(64);
  broken("one approval is damaged", text(JSON.stringify(record))(approvals!), (read) => {
    assert.deepEqual([names(read), lesson(PRS, read.lessons).state, lesson(PRS, read.lessons).problem], [[], "waiting", "Its approval on this machine is damaged"]);
    assert.ok(read.waiting.approvals.includes(PRS), "it is one of those that wait");
  });
  const noApproval = text(JSON.stringify(record))(approvals!);
  const [folderOf, aside] = [path.dirname(lessonFile(ws, PRS)), `${ws}-folder`];
  fs.renameSync(folderOf, aside);
  broken("one approval is damaged and the folder is gone", () => (fs.renameSync(aside, folderOf), noApproval()), (read) => {
    assert.deepEqual([names(read), read.waiting.approvals.includes(PRS)], [[PRS], true]);
  });
  broken("a file that could be better", text(fs.readFileSync(lessonFile(ws, PRS), "utf8").replace("\ntitle:", "\nmood: fine\ntitle:"))(lessonFile(ws, PRS)), (read) => {
    assert.deepEqual([lesson(PRS, read.lessons).problem, lesson(PRS, read.lessons).writable], ['Its file could be better: unknown key "mood"', true]);
  });

  // Its file is wrong, too: one lesson with two faults, so the page counts one.
  const twice = lessonFile(ws, PRS);
  const wasFile = fs.readFileSync(twice);
  fs.writeFileSync(twice, "---\ntype: lesson\n---\n");
  const putBack = text(JSON.stringify(record))(approvals!);
  broken("the file and the approval are damaged", () => (putBack(), fs.writeFileSync(twice, wasFile)), (read) => {
    assert.deepEqual([names(read), read.lessons.some((l) => l.id === PRS)], [[PRS], false]);
    assert.match(read.unreadable[0]!.reason, /is not a valid lesson, so no session gets it: .*summary is required.*\. Its approval in \S+ is damaged, too\. Correct the file, approve it again in Review, then retry\.$/);
  });

  // The date of a file, also without quotes, which YAML reads as a date and not as text.
  const bare = (file: string) => text(fs.readFileSync(file, "utf8").replace('last_verified: "2026-12-01"', "last_verified: 2026-11-30"))(file);
  broken("a date without quotes", bare(lessonFile(ws, NEW)), (read) => assert.equal(lesson(NEW, read.lessons).verified, "2026-11-30"));
  broken("lessons are paused", missing(approvals!), (read) => {
    assert.deepEqual([new Set(read.lessons.map((l) => l.state)), new Set(read.lessons.map((l) => l.verified))], [new Set(["waiting"]), new Set(["2026-12-01"])]);
  });

  // Verified works on a lesson whose change waits, and leaves it waiting.
  const { verifyLesson } = await import("@dodd/lessons");
  const change = lessonFile(ws, "check-eu-vat-rounding");
  const undo = text(fs.readFileSync(change, "utf8"))(change);
  verifyLesson(ws, "check-eu-vat-rounding");
  broken("a change is verified", undo, (read) => {
    const l = lesson("check-eu-vat-rounding", read.lessons);
    assert.deepEqual([l.verified! > "2026-12-01", l.waits, l.writable], [true, "change", true]);
  });

  // The file of a lesson, or its folder. Sessions still get an approved one, and nobody removed or changed it.
  broken("the file is gone", missing(lessonFile(ws, PRS)), (read) => assert.deepEqual([names(read), lesson(PRS, read.lessons).waits, lesson(PRS, read.lessons).writable], [[], "removal", false]));
  broken("the folder of the lesson is gone", missing(path.dirname(lessonFile(ws, PRS))), (read) => assert.deepEqual([names(read), lesson(PRS, read.lessons).waits, lesson(PRS, read.lessons).writable], [[], "removal", false]));
  for (const words of ["---\ntitle: a: b\n---\n", "No frontmatter.\n", "---\ntype: lesson\n---\n"]) broken("the file is damaged", text(words)(lessonFile(ws, PRS)), (read) => {
    assert.equal(lesson(PRS, read.lessons).writable, false);
    assert.match(lesson(PRS, read.lessons).problem!, words.includes("type: lesson") ? /^Its file has a problem: id must equal the folder name/ : /^Its file has a problem: the fields at its top are missing or damaged$/);
    assert.equal(lesson(PRS, read.lessons).state, "working");
  });
  const places = (id: string) => [...shut.map((put) => put.bind(null, lessonFile(ws, id))), ...(root ? [] : [held.bind(null, path.dirname(lessonFile(ws, id)))])];
  for (const put of places(PRS)) broken("an approved lesson is shut", put(), (read) => {
    const l = lesson(PRS, read.lessons);
    assert.deepEqual([names(read), read.waiting.approvals.length, l.state, l.waits, l.deliveries, l.writable], [[PRS], 2, "working", undefined, 41, false]);
    assert.match(l.problem!, /^Its file can't be read: the system says E[A-Z]+$/);
    assert.match(read.unreadable[0]!.reason, /^content\/vault\/lessons\/prefer-small-prs\/README\.md can't be read: the system says E[A-Z]+\. Sessions get the approved version\. Check the file, then retry\.$/);
  });
  for (const put of places(NEW)) broken("a new lesson is shut", put(), (read) => {
    assert.deepEqual([names(read), read.unreadable[0]!.item, read.lessons.length], [[NEW], true, 10]);
    assert.match(read.unreadable[0]!.reason, /No session gets it\./);
  });
  for (const [id, wrong] of [["no-summary", /README\.md is not a valid lesson, so no session gets it: .*summary.*\. Correct the file, then retry\.$/], ["Bad_Name", /folder name/]] as const) {
    writeLesson(ws, id, "A new one", id === "no-summary" ? { summary: "" } : {});
    broken(id, () => fs.rmSync(path.dirname(lessonFile(ws, id)), { recursive: true }), (read) => {
      assert.deepEqual([names(read), read.lessons.length], [[id], 11]);
      assert.match(read.unreadable[0]!.reason, wrong);
    });
  }

  // The folders. Approved lessons outlive theirs, until the owner approves that they are gone.
  const all = path.join(ws, "content", "vault", "lessons");
  broken("no folder", missing(all), (read) => assert.deepEqual([names(read), read.lessons.length, new Set(read.lessons.map((l) => l.waits))], [[], 10, new Set(["removal"])]));
  for (const put of [text(""), ...(root ? [] : [held])]) {
    const repair = put(all);
    try {
      const { error, rows, partial } = await loadLessonsPage();
      assert.deepEqual([error!.name, rows, partial], ["Lessons", [], []]);
      assert.match(error!.reason, /^The folder content\/vault\/lessons can't be read: the system says E[A-Z]+\. Check it, then retry\.$/);
    } finally {
      repair();
    }
    assert.deepEqual(readLessonList(ws, now), good);
  }
  if (!root) broken("the folder of the state is shut", held(path.dirname(log!)), (read) => {
    assert.deepEqual([names(read), read.activation, read.lessons.length], [["Deliveries", "Candidates and recurrences"], "corrupt", 11]);
  });

  // The open lesson: what isn't known about it is named, a file that is shut says so, and one that was never approved can't be shown then.
  for (const put of shut) {
    const noLog = await shown(() => put(log!), PRS);
    assert.deepEqual([noLog.partial.map((p) => p.name), noLog.deliveries, noLog.text !== null], [["Deliveries"], null, true]);
    const approved = await shown(() => put(lessonFile(ws, PRS)), PRS);
    assert.deepEqual([approved.text, approved.writable, approved.partial], [null, false, []]);
    assert.match(approved.problem!, /^Its file can't be read: the system says E[A-Z]+$/);
    const fresh = await shown(() => put(lessonFile(ws, NEW)), NEW);
    assert.match(fresh.error!.reason, /^content\/vault\/lessons\/name-the-ledger\/README\.md can't be read: the system says E[A-Z]+\. No session gets it\./);
  }
  const gone = await shown(() => missing(lessonFile(ws, PRS)), PRS);
  assert.deepEqual([gone.waits, gone.text, gone.sources.map((s) => s.label)], ["removal", null, ["missions/2026-12-01-payouts/README.md"]], "no way to a file that isn't there");
  const wrong = await shown(() => text("---\ntitle: a: b\n---\n\nStill **here**.\n")(lessonFile(ws, PRS)), PRS);
  assert.deepEqual([wrong.text, wrong.writable], ["<p>Still <strong>here</strong>.</p>\n", false], "what stands in a file that is not valid can be read");
  assert.equal((await shown(() => missing(approvals!), PRS)).paused, true);
  assert.equal(lessonText("nothing", ws), null);
});
