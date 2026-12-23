// The unsent notes draft, how saved notes compare, and the checklist in a body: the plain functions
// the task panel is built on.
import assert from "node:assert/strict";
import { checklistItemsOf, toggleChecklist } from "@/components/tasks/writes/task-checklist";
import { hasNotesConflict, readDraft, sameNotes, storedNotes, writeDraft } from "@/components/tasks/writes/task-draft";

const kept = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
} as Storage;

// Notes compare as the file stores them.
assert.equal(storedNotes("\r\nOne\r\nTwo"), "One\nTwo\n");
assert.equal(storedNotes(""), "");
assert.ok(sameNotes("\nOne", "One\n"));
assert.ok(!sameNotes("One\n\n", "One\n"));

// A conflict: a draft, saved notes that moved on under it, and the two differ.
assert.equal(hasNotesConflict("mine", "old", "theirs"), true);
assert.equal(hasNotesConflict("old", "old", "theirs"), false, "no draft");
assert.equal(hasNotesConflict("mine", "old", "old\n"), false, "nothing moved under it");
assert.equal(hasNotesConflict("mine", "old", "mine\n"), false, "what is saved is the draft");

// The stored draft, under the key drafts have always had.
assert.equal(readDraft("T-0001"), null);
writeDraft("T-0001", { text: "typed", base: "saved" });
assert.equal(kept.get("dodd.task-draft.T-0001"), '{"v":1,"text":"typed","base":"saved"}');
assert.deepEqual(readDraft("T-0001"), { text: "typed", base: "saved" });
writeDraft("T-0001", null);
assert.equal(kept.size, 0);
// A plain-text draft from before the base was stored, and JSON that is the user's own text.
for (const raw of ["plain text", '{"a":1}']) {
  kept.set("dodd.task-draft.T-0002", raw);
  assert.deepEqual(readDraft("T-0002"), { text: raw, base: null });
}
// Storage that refuses does not throw.
globalThis.localStorage = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => { throw new Error("denied"); } } as unknown as Storage;
assert.equal(readDraft("T-0001"), null);
writeDraft("T-0001", { text: "typed", base: "saved" });

// The checklist: fenced lines are not items, and a tick changes the item with the same number.
const body = "- [ ] one\n```\n- [ ] in a fence\n```\n* [x] two\ntext\n  - [ ] three\n";
assert.deepEqual(checklistItemsOf(body), [
  { done: false, text: "one" },
  { done: true, text: "two" },
  { done: false, text: "three" },
]);
assert.equal(toggleChecklist(body, 1), body.replace("* [x] two", "* [ ] two"));
assert.equal(toggleChecklist(body, 2), body.replace("- [ ] three", "- [x] three"));
assert.equal(toggleChecklist(body, 9), body);

console.log("task-draft selftest passed");
