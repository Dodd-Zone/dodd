// Self-test: what the Feedback dialog starts with and keeps (lib/feedback-draft.ts): the page and record of an
// address, and a stored draft that is damaged.
// Run: node --import tsx scripts/feedback-draft.selftest.ts
import assert from "node:assert/strict";
import { dashboardAddress } from "@dodd/tasks/feedback";
import { aboutOf, emptyDraft, isTyped, readDraft } from "@/lib/feedback-draft";
import { resolveNav } from "@/lib/nav";

const nav = resolveNav().destinations;
const cases: [string, string, string][] = [
  ["/", "Today", "Today"],
  ["/tasks", "Tasks", "Tasks"],
  ["/tasks?task=ATLAS-142&q=Robin", "Tasks", "Tasks · ATLAS-142"],
  ["/tasks/ATLAS-142", "Tasks", "Tasks · ATLAS-142"],
  ["/tasks/settings", "Tasks", "Tasks"],
  ["/projects/ATLAS?tab=context", "Projects", "Projects · ATLAS"],
  ["/missions/2030-01-01-payments", "Missions", "Missions · 2030-01-01-payments"],
  ["/library/lessons?lesson=one-thing", "Lessons", "Lessons · one-thing"],
  ["/system?tab=versions&pack=acme", "Versions and updates", "Versions and updates · acme"],
  // A pack's own name stays out of the page's word.
  ["/packs/acme/board", "Pack page", "Pack page"],
  ["/nowhere", "Dashboard", "Dashboard"],
];
for (const [address, page, name] of cases) {
  const about = aboutOf(address, nav);
  assert.deepEqual([about.page, about.name], [page, name], address);
  assert.ok(dashboardAddress(about.record), `the store takes ${about.record}`);
}
assert.equal(aboutOf("/tasks?q=a+secret&task=A-1", nav).record, "/tasks?task=A-1", "a typed search is left out");
assert.equal(aboutOf(`/tasks?task=${"x".repeat(600)}`, nav).record, "/tasks", "too long for a report: the page only");

const empty = emptyDraft(aboutOf("/tasks", nav));
assert.equal(isTyped(empty), false);
assert.equal(isTyped({ ...empty, details: "" }), true, "emptied details are the owner's");
assert.equal(isTyped({ ...empty, expected: "x" }), true);
const typed = { ...empty, kind: "idea" as const, happened: " two\nlines ", details: "", detached: true };
assert.deepEqual(readDraft(JSON.stringify(typed)), typed, "character for character");
for (const damaged of [null, "", "not json", "null", "[]", '{"happened":1}', '{"kind":"idea","happened":"x"}']) assert.equal(readDraft(damaged), null, String(damaged));
assert.equal(readDraft(JSON.stringify({ ...typed, about: { page: 1 } }))!.about, null);

console.log("feedback-draft selftest: ok");
