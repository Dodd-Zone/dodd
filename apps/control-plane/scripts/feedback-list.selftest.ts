// @selftest react-server
// Self-test: what the Feedback list and a report's panel read (lib/pages/feedback.ts, lib/pages/feedback-fields.ts), over a made-up
// workspace. A report that can't be read has its row and can be rejected as it is; the list never holds the technical details.
// Run: node --conditions=react-server --import tsx scripts/feedback-list.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-feedback-list-"));
process.env.DODD_HOME = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));

// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

test("the list and a report's panel", async () => {
  const { addFeedback, decideFeedback, feedbackDigest, parseNewFeedback } = await import("@dodd/tasks/feedback");
  const { STATE_ROOT } = await import("../lib/config");
  const { loadFeedbackPage, loadFeedbackReport } = await import("../lib/pages/feedback");
  const { feedbackFields } = await import("../lib/pages/feedback-fields");
  const { matching } = await import("../lib/pages/list-spec");

  assert.deepEqual((await loadFeedbackPage()).rows, [], "no folder is no report");
  assert.equal((await loadFeedbackReport("F-000000000000")).missing, true);

  const mine = addFeedback(STATE_ROOT, parseNewFeedback({ kind: "idea", happened: "A wider list\nwith more room", expected: "Two columns", page: "Tasks", record: "/tasks", details: "private details" }), { who: "me", label: null, session: null }, null, new Date("2030-01-01T10:00:00Z"));
  const agents = addFeedback(STATE_ROOT, parseNewFeedback({ kind: "doesnt-work", happened: "The button does nothing" }), { who: "agent", label: "codex", session: null }, null, new Date("2030-01-02T10:00:00Z"));
  const damaged = "F-0123456789ab";
  fs.mkdirSync(path.join(STATE_ROOT, "feedback", damaged), { recursive: true });
  fs.writeFileSync(path.join(STATE_ROOT, "feedback", damaged, "report.json"), "{ broken");

  const page = await loadFeedbackPage();
  assert.deepEqual(page.partial, []);
  assert.deepEqual(page.rows.map((r) => [r.id, r.title, r.kind, r.who, r.state]), [
    [damaged, "A report that can't be read", null, null, null],
    [agents.id, "The button does nothing", "doesnt-work", "agent", "waiting"],
    [mine.id, "A wider list", "idea", "me", "kept"],
  ]);
  assert.ok(!JSON.stringify(page.rows).includes("private details"), "the list holds no technical details");

  const found = (values: Record<string, string>) => matching(feedbackFields, values, page.rows).map((r) => r.id);
  assert.deepEqual(found({ q: "two columns" }), [mine.id], "what was expected is searched");
  assert.deepEqual(found({ q: "tasks" }), [mine.id], "and the page");
  assert.deepEqual(found({ q: damaged }), [damaged]);
  assert.deepEqual(found({ kind: "idea" }), [mine.id]);
  assert.deepEqual(found({ who: "agent" }), [agents.id]);
  assert.deepEqual(found({ status: "kept" }), [mine.id]);

  const one = await loadFeedbackReport(mine.id);
  assert.ok(one.unread === undefined && !one.missing);
  assert.deepEqual([one.title, one.details, one.digest, one.link], ["A wider list", "private details", feedbackDigest(mine), "/tasks"]);

  // An address written into the file by hand is shown as it is and is no link.
  const file = path.join(STATE_ROOT, "feedback", agents.id, "report.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), record: "http://[" }));
  const bad = await loadFeedbackReport(agents.id);
  assert.ok(bad.unread === undefined && !bad.missing);
  assert.deepEqual([bad.record, bad.link], ["http://[", null]);

  const unread = await loadFeedbackReport(damaged);
  assert.equal(unread.unread, "it is damaged or from a newer Dodd");
  assert.ok(unread.digest, "it can be rejected as it is");
  assert.equal(decideFeedback(STATE_ROOT, damaged, "reject", unread.digest!), "unread");
  assert.equal((await loadFeedbackReport(damaged)).missing, true);

  // A folder where the file belongs can't be read either, and is named without a path of this PC.
  fs.writeFileSync(path.join(STATE_ROOT, "feedback", mine.id, "report.json"), "[]");
  const after_ = await loadFeedbackPage();
  assert.equal(after_.rows.find((r) => r.id === mine.id)?.kind, null);
  assert.ok(!JSON.stringify(after_).includes(root), "no path");

  fs.rmSync(path.join(STATE_ROOT, "feedback"), { recursive: true });
  fs.writeFileSync(path.join(STATE_ROOT, "feedback"), "not a folder");
  const lost = await loadFeedbackPage();
  assert.deepEqual([lost.rows, lost.partial], [[], [{ name: "feedback", reason: "the folder can't be read" }]]);
});
