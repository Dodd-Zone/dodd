// Self-test: what the Feedback dialog starts with and keeps (lib/feedback-draft.ts): the page and record of an
// address, and a kept draft that is damaged.
// Run: node --import tsx scripts/feedback-draft.selftest.ts
import assert from "node:assert/strict";
import { dashboardAddress } from "@dodd/tasks/feedback";
import { aboutOf, draftOf, emptyDraft, isTyped } from "@/lib/feedback-draft";
import { resolveNav } from "@/lib/nav";
import { forgetTyped, read, typedNames } from "@/lib/typed-text";

const nav = resolveNav().destinations;
const cases: [string, string, string][] = [
  ["/", "Overview", "Overview"],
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
  ["/sessions?id=9f2c", "Sessions", "Sessions · 9f2c"],
  ["/sessions/codex?id=9f2c", "Sessions", "Sessions · 9f2c"],
  ["/review?item=question:Q-12", "Waiting", "Waiting · Q-12"],
  ["/library/health?problem=old-note", "Health", "Health · old-note"],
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
assert.deepEqual(draftOf(JSON.parse(JSON.stringify(typed))), typed, "character for character");
for (const damaged of [null, undefined, "text", [], { happened: 1 }, { kind: "idea", happened: "x" }]) assert.equal(draftOf(damaged), null, JSON.stringify(damaged));
assert.deepEqual(draftOf({ ...typed, about: { page: 1 } })!.about, emptyDraft(null).about);
assert.equal(draftOf({ ...typed, kind: "gone" })!.kind, "looks-wrong");

// As useTyped reads it back from the browser's storage: every field comes back, the page and record too.
const full = { ...typed, expected: "as before", details: "{}" };
const blank = emptyDraft(null);
for (const field of Object.keys(blank) as (keyof typeof blank)[]) assert.notDeepEqual(full[field], blank[field], `the case fills "${field}"`);
assert.deepEqual(read(JSON.stringify(full), blank), full, "every field is kept");
assert.deepEqual(draftOf(read(JSON.stringify({ ...full, details: null }), blank)), { ...full, details: null }, "untouched details stay untouched");

// What is typed for a record that is gone goes, and nothing else.
const shelf = new Map<string, string>([["dodd.typed:review:question:Q-1", "1"], ["dodd.typed:review:question:Q-2", "2"], ["dodd.typed:review-several", "3"], ["dodd.typed:feedback", "4"], ["review:other", "5"]]);
const storage = { get length() { return shelf.size; }, key: (i: number) => [...shelf.keys()][i] ?? null, getItem: (k: string) => shelf.get(k) ?? null, setItem: (k: string, v: string) => void shelf.set(k, v), removeItem: (k: string) => void shelf.delete(k) };
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
assert.deepEqual(typedNames("review:"), ["question:Q-1", "question:Q-2"]);
forgetTyped("review:question:Q-1");
assert.deepEqual([...shelf.values()], ["2", "3", "4", "5"]);
Object.defineProperty(globalThis, "localStorage", { get() { throw new Error("no storage"); }, configurable: true });
assert.deepEqual(typedNames("review:"), []);
forgetTyped("review:question:Q-1");

console.log("feedback-draft selftest: ok");
