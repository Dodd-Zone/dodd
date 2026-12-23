// Self-test of the Task settings form (components/tasks/settings/draft.ts): what is typed over what is stored, what a save sends, what the Save
// bar says, and what a refusal or a failed Restore says where. The page itself: e2e/specs/43-task-settings.spec.mjs.
// Run: node --import tsx scripts/task-settings-form.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { TaskSettingsSchema } from "@dodd/tasks";
import { changesOf, draftOf, idsOf, newKey, problemsIn, refusalOf, rowsOfText, rowsOver, saveOf, textOfRows, unusable, untouched, whyNotRestored, type Draft, type ListName, type SettingRow } from "../components/tasks/settings/draft";
import { ApiError, type LoadedSettings } from "../lib/tasks-client";

const stored = {
  projects: [{ key: "ATLAS", name: "Atlas" }], defaultProject: "ATLAS", mtime: 1, identityRevision: "r",
  statuses: [
    { id: "todo", label: "To do", category: "open" }, { id: "doing", label: "Doing", category: "active" }, { id: "waiting", label: "Waiting", category: "waiting" },
    { id: "blocked", label: "Blocked", category: "blocked", board: false }, { id: "done", label: "Done", category: "closed" },
  ],
  priorities: [{ id: "p1", label: "Urgent", tone: "danger" }, { id: "p2", label: "Normal" }],
} as LoadedSettings;
const usage = { statuses: { todo: 3, doing: 0, waiting: 1, blocked: 14, done: 9 }, priorities: { p1: 1, p2: 0 } };
const before = draftOf(stored);
/** The draft after `edit` of one of its lists. */
const typed = (list: ListName, edit: (rows: SettingRow[]) => SettingRow[], draft: Draft = before): Draft => ({ ...draft, [list]: textOfRows(edit(rowsOfText(draft[list]))) });
const patch = (key: string, change: Partial<SettingRow>) => (rows: SettingRow[]) => rows.map((row) => (row.key === key ? { ...row, ...change } : row));
const words = (draft: Draft) => changesOf(stored, draft, usage).words;
const labels = (rows: SettingRow[]) => rows.map((row) => row.label);

test("what is stored, saved again, is the same", () => {
  const { settings, remap } = saveOf(stored, before);
  assert.deepEqual(settings, { projects: stored.projects, defaultProject: "ATLAS", statuses: stored.statuses, priorities: stored.priorities });
  assert.deepEqual(remap, {});
  assert.deepEqual(changesOf(stored, before, usage), { words: [], moves: false });
});

test("a change that is taken back is no change", () => {
  assert.equal(typed("statuses", patch("todo", { label: "To do" })).statuses, before.statuses);
  assert.equal(typed("statuses", (rows) => patch("todo", { board: undefined })(patch("todo", { board: false })(rows))).statuses, before.statuses);
  assert.equal(typed("priorities", patch("p2", { tone: "none" })).priorities, before.priorities);
});

test("a removed status that tasks use names where they go, and the Save bar says so", () => {
  const draft = typed("statuses", patch("blocked", { to: "waiting" }));
  const sent = saveOf(stored, draft);
  assert.deepEqual(sent.settings.statuses.map((s) => s.id), ["todo", "doing", "waiting", "done"]);
  assert.deepEqual(sent.remap, { statuses: { blocked: "waiting" } });
  assert.deepEqual(changesOf(stored, draft, usage), { words: ["Blocked removed; its 14 tasks move to Waiting"], moves: true });
  assert.deepEqual(changesOf(stored, draft, null).words, ["Blocked removed; its tasks move to Waiting"], "how many is not known");
  // The one that was chosen goes, too.
  assert.deepEqual(saveOf(stored, typed("statuses", patch("waiting", { to: "todo" }), draft)).remap, { statuses: { blocked: "todo", waiting: "todo" } });
  // One that nothing uses only goes.
  const unused = typed("statuses", patch("doing", { gone: true }));
  assert.deepEqual([saveOf(stored, unused).remap, words(unused)], [{}, ["Doing removed"]]);
});

test("a new one gets an id from its name that no other has, also as the replacement", () => {
  const rows = rowsOfText(before.statuses);
  const key = newKey(rows, {});
  const draft = typed("statuses", (now) => [...patch("blocked", { to: key })(now), { key, id: "", label: "In review", category: "active" }]);
  const sent = saveOf(stored, draft);
  assert.equal(sent.settings.statuses.at(-1)!.id, "in-review");
  assert.deepEqual([sent.remap, sent.made], [{ statuses: { blocked: "in-review" } }, { [key]: "in-review" }]);
  const add = (list: ListName, label: string) => idsOf([...rowsOfText(before[list]), { key: "+1", id: "", label }], list)["+1"]!;
  assert.deepEqual([add("statuses", "Blocked"), add("statuses", "2nd look"), add("statuses", "Սպասում է"), add("priorities", "0 now")], ["blocked-2", "nd-look", "status", "0-now"]);
  for (const list of ["statuses", "priorities"] as const) {
    const made = saveOf(stored, typed(list, (now) => [...now, { key: "+1", id: "", label: "A very long name of exactly forty letter" }])).settings;
    assert.ok(TaskSettingsSchema.safeParse(made).success, "the store takes the longest name");
  }
  assert.equal(newKey([{ key: "+3", id: "", label: "" }], { "+7": "x" }), "+8", "never the key of one that was saved before");
});

// Row 5 of the finds: what is typed was lost with the answer of a slow save, and with whatever another tab had saved.
test("what is typed during a slow save stays, on the status that the save made", () => {
  const sent = saveOf(stored, typed("statuses", (now) => [...now, { key: "+1", id: "", label: "In review", category: "active" }]));
  const after = { ...stored, ...sent.settings, mtime: 2 } as LoadedSettings;
  // Meanwhile the name went on, and Doing was renamed.
  const still = typed("statuses", (now) => patch("doing", { label: "In hand" })([...now, { key: "+1", id: "", label: "In review by Sam", category: "active" }]));
  const next = saveOf(after, { ...draftOf(after), statuses: still.statuses }, sent.made);
  assert.deepEqual(next.settings.statuses.map((s) => `${s.id}: ${s.label}`), ["todo: To do", "doing: In hand", "waiting: Waiting", "blocked: Blocked", "done: Done", "in-review: In review by Sam"]);
  assert.deepEqual(changesOf(after, { ...draftOf(after), statuses: still.statuses }, usage, sent.made).words, ["Doing renamed to In hand", "In review renamed to In review by Sam"]);
  // A status that the save removed doesn't come back with the text from before.
  const gone = saveOf(stored, typed("statuses", patch("blocked", { to: "waiting" })));
  const without = { ...stored, ...gone.settings } as LoadedSettings;
  const text = typed("statuses", (now) => patch("todo", { label: "Next" })(patch("blocked", { to: "waiting" })(now))).statuses;
  assert.deepEqual(labels(rowsOver(without, "statuses", text)), ["Next", "Doing", "Waiting", "Done"]);
});

test("a status that somebody added elsewhere is never removed by a save from here", () => {
  const elsewhere = { ...stored, statuses: [stored.statuses[0]!, { id: "review", label: "Review", category: "active" as const }, ...stored.statuses.slice(1)] } as LoadedSettings;
  const mine = typed("statuses", patch("done", { label: "Finished" })).statuses;
  assert.deepEqual(saveOf(elsewhere, { ...draftOf(elsewhere), statuses: mine }).settings.statuses.map((s) => s.id), ["todo", "review", "doing", "waiting", "blocked", "done"]);
  // And it is a conflict first, so somebody sees it before that.
  assert.ok(!untouched(elsewhere, { statuses: before.statuses }));
  assert.ok(untouched(elsewhere, { priorities: before.priorities, defaultProject: "ATLAS" }), "a change of another list is none");
});

test("the Save bar names each change", () => {
  assert.deepEqual(words(typed("statuses", patch("todo", { label: "Next" }))), ["To do renamed to Next"]);
  assert.deepEqual(words(typed("statuses", patch("todo", { board: false }))), ["To do changed"]);
  assert.deepEqual(words(typed("priorities", (rows) => rows.toReversed())), ["order of priorities"]);
  assert.deepEqual(words({ ...before, defaultProject: "" }), ["default project"]);
  assert.deepEqual(words(typed("priorities", (rows) => [...rows, { key: "+1", id: "", label: "" }])), ["the new priority added"]);
  assert.deepEqual(words(typed("statuses", patch("waiting", { to: "todo" }))), ["Waiting removed; its task moves to To do"]);
});

test("what is wrong stands at its row", () => {
  const wrong = (list: ListName, edit: (rows: SettingRow[]) => SettingRow[]) => problemsIn(rowsOfText(typed(list, edit)[list]), list);
  assert.deepEqual(wrong("statuses", (rows) => rows), {});
  assert.deepEqual(wrong("statuses", patch("todo", { label: " " })), { todo: "A status needs a name" });
  assert.deepEqual(wrong("priorities", (rows) => [...rows, { key: "+1", id: "p1", label: "Now" }]), { "+1": "The id p1 is used twice" });
  assert.match(wrong("statuses", (rows) => [...rows, { key: "+1", id: "1st", label: "First", category: "open" }])["+1"]!, /starts with a letter/);
  assert.deepEqual(wrong("statuses", patch("done", { to: "todo" })), { "": "Keep one status of the kind “Done”: finished tasks go there" });
});

test("a refusal of the dashboard stands at the row it names, past the removed ones", () => {
  const sent = saveOf(stored, typed("statuses", patch("todo", { to: "doing" })));
  assert.deepEqual(refusalOf([{ field: "statuses.1.label", message: "too long" }], sent), { at: { statuses: { waiting: "Too long" }, priorities: {} }, words: "see the statuses" });
  assert.deepEqual(refusalOf([{ field: "content/tasks/settings.yaml", message: "Nothing was saved" }], sent).words, "Nothing was saved");
});

test("a settings file that can't be used is not the same as a broken project file", () => {
  assert.equal(unusable({ ...stored, error: "statuses: Required" }), "statuses: Required");
  assert.equal(unusable({ ...stored, error: "x", identityError: "x" }), null);
});

// Row 10 of the finds: a Restore that failed said nothing.
test("a failed Restore says why", () => {
  assert.equal(whyNotRestored(new ApiError("a task T-0001 already exists; remove or rename it first", 409)), "It was not restored: a task T-0001 already exists; remove or rename it first.");
  assert.match(whyNotRestored(new TypeError("Failed to fetch")), /^The dashboard did not answer, so it is not known/);
  assert.match(whyNotRestored(new ApiError("No task T-0001", 404)), /not in the trash any more/);
  assert.match(whyNotRestored(undefined), /gave no reason/);
});
