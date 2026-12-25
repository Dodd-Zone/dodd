// Self-test of the Task settings form (components/tasks/settings/draft.ts): what is typed over what is stored, what a save sends, what the Save
// bar says, and what a refusal or a failed Restore says where. The page itself: e2e/specs/43-task-settings.spec.mjs.
// Run: node --import tsx scripts/task-settings-form.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { TaskSettingsSchema } from "@dodd/tasks";
import { changesOf, draftOf, idsOf, madeOf, movedWords, nameOf, newKey, problemsIn, refusalOf, rowsOfText, rowsOver, same, saveOf, shownId, textOfRows, typedName, unusable, untouched, whyNotRestored, type Draft, type ListName, type SettingRow } from "../components/tasks/settings/draft";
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

test("a priority is called as in the lists, and typing that name again is no change", () => {
  const saved = { ...stored, priorities: [{ id: "p1", label: "p1 (urgent)" }, { id: "blocker", label: "Blocker" }] } as LoadedSettings;
  assert.equal(nameOf(saved, "priorities", { key: "p1", label: "p1 (urgent)" }), "P1 (urgent)");
  assert.deepEqual(["P1 (urgent)", "P1 (urgent", "p1"].map((text) => typedName(saved, "priorities", "p1", text)), ["p1 (urgent)", "P1 (urgent", "p1"]);
  assert.equal(nameOf(saved, "priorities", { key: "p1", label: "p1" }), "p1", "what somebody types stays as it is typed");
  assert.equal(typedName(saved, "statuses", "p1", "P1 (urgent)"), "P1 (urgent)");
  assert.deepEqual([shownId("priorities", "p1"), shownId("priorities", "blocker"), shownId("statuses", "p1")], ["P1", "blocker", "p1"], "an id of one's own stands as the file has it");
});

test("a kept text that is damaged, or from another version, shows what is stored", () => {
  for (const text of ["", "{", "null", "7", "{}", "[null, 7, {}]", '[{"key":"todo"}]']) {
    assert.deepEqual(labels(rowsOver(stored, "statuses", text)), ["To do", "Doing", "Waiting", "Blocked", "Done"], text);
    assert.deepEqual(saveOf(stored, { ...before, statuses: text }).settings.statuses, stored.statuses, text);
  }
  for (const text of ["", "{", "null", "7", '{"+1":7}']) assert.deepEqual(madeOf(text), {}, text);
  assert.deepEqual(madeOf('{"+1":"some-day"}'), { "+1": "some-day" });
});

test("a new entry that was saved before its answer came is there once, and nothing is unsaved", () => {
  const draft = typed("priorities", (rows) => [...rows, { key: "+1", id: "", label: "Some day" }]);
  const { settings, made } = saveOf(stored, draft);
  const now = { ...stored, ...settings } as LoadedSettings;
  assert.equal(textOfRows(rowsOver(now, "priorities", draft.priorities, made)), draftOf(now).priorities);
  // Not saved after all: it is still a new one.
  assert.deepEqual(saveOf(stored, draft, made).settings, settings);
  assert.deepEqual(changesOf(stored, draft, usage, made).words, ["Some day added"]);
});

// A review of #427: both had the key +1, and the status came back under the id of the priority.
test("a new status and a new priority of one save each keep their own id", () => {
  const add = (list: ListName, label: string, draft?: Draft) => typed(list, (rows) => [...rows, { key: newKey(rows, {}, list), id: "", label, ...(list === "statuses" ? { category: "active" as const } : {}) }], draft);
  // The priority "Done" has the id of a stored status.
  for (const priority of ["Some day", "Done"]) {
    const draft = add("priorities", priority, add("statuses", "Review"));
    const { settings, made } = saveOf(stored, draft);
    const now = { ...stored, ...settings } as LoadedSettings;
    for (const list of ["statuses", "priorities"] as const) assert.equal(textOfRows(rowsOver(now, list, draft[list], made)), draftOf(now)[list], `${priority}: ${list}`);
    assert.deepEqual(saveOf(now, draft, made).settings, settings, "saved again it is the same");
    assert.deepEqual(changesOf(now, draft, usage, made).words, []);
  }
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

test("a removed priority that tasks use can leave them without one, also when it was chosen for another", () => {
  const draft = typed("priorities", patch("p1", { to: "" }));
  assert.deepEqual(saveOf(stored, draft).remap, { priorities: { p1: "" } });
  assert.deepEqual(changesOf(stored, draft, usage), { words: ["Urgent removed; its task will have no priority"], moves: true });
  assert.deepEqual(changesOf(stored, draft, { ...usage, priorities: { p1: 3, p2: 0 } }).words, ["Urgent removed; its 3 tasks will have no priority"]);
  const both = typed("priorities", patch("p1", { to: "p2" }), typed("priorities", patch("p2", { to: "" })));
  assert.deepEqual(saveOf(stored, both).remap, { priorities: { p1: "", p2: "" } });
});

// A review of #369: agents change statuses while the page is open.
test("one that nothing used when it was removed asks for a replacement as soon as tasks have it", () => {
  const draft = typed("statuses", patch("doing", { gone: true }));
  const rows = rowsOver(stored, "statuses", draft.statuses);
  assert.deepEqual([problemsIn(rows, "statuses", usage.statuses), words(draft)], [{}, ["Doing removed"]]);
  const later = { ...usage, statuses: { ...usage.statuses, doing: 3 } };
  assert.deepEqual(problemsIn(rows, "statuses", later.statuses), { doing: "Used by 3 tasks now: choose what takes its place" }, "so it is not saved");
  assert.deepEqual(changesOf(stored, draft, later), { words: ["Doing removed; its 3 tasks need another status"], moves: true });
  // Chosen, or kept.
  const chosen = typed("statuses", patch("doing", { gone: undefined, to: "waiting" }), draft);
  assert.deepEqual(problemsIn(rowsOver(stored, "statuses", chosen.statuses), "statuses", later.statuses), {});
  assert.deepEqual(saveOf(stored, chosen).remap, { statuses: { doing: "waiting" } });
  assert.equal(typed("statuses", patch("doing", { gone: undefined }), draft).statuses, before.statuses);
});

test("what a save did with the tasks is said with the number and the goal", () => {
  assert.equal(movedWords([
    { kind: "status", from: "a", to: "todo", count: 3 }, { kind: "status", from: "b", to: "todo", count: 1 }, { kind: "priority", from: "c", to: null, count: 1 },
  ], stored), "4 tasks moved to To do, 1 task has no priority now");
});

test("a save whose tasks can't be listed is said as saved", async () => {
  const { unlistedWords } = await import("../components/tasks/settings/draft");
  assert.equal(unlistedWords("not allowed (EACCES)"), "Saved, but the tasks can't be listed now, so one may still have what you removed: not allowed. Load this page again. It names what is left.");
});

// A review of #535: "0 tasks moved to To do" was said as a success.
test("Move says that it isn't known when the tasks can't be listed, and names a task that stayed", async () => {
  const { movedStrays } = await import("../components/tasks/settings/draft");
  const by = (count: number) => [{ kind: "status" as const, from: "parked", to: "todo", count }, { kind: "priority" as const, from: "parked", to: "p1", count: 9 }];
  const said = (answer: Parameters<typeof movedStrays>[0]) => movedStrays(answer, "statuses", "parked", "To do");
  assert.deepEqual(said({ movedBy: [], notMoved: [], unlisted: "not allowed (EACCES)" }), { ok: false, text: "It is not known whether every task moved. The tasks can't be listed now: not allowed. Load this page again. It names what is left." });
  assert.deepEqual(said({ movedBy: by(1), notMoved: [{ id: "T-0002", reason: "in use by another program (EBUSY)", moves: [{ kind: "status", from: "parked", to: "todo" }] }] }), { ok: false, text: "T-0002 could not be moved: in use by another program. Try again in a moment." });
  assert.deepEqual(said({ movedBy: by(2), notMoved: [] }), { ok: true, text: "2 tasks moved to To do" });
});

test("more entries than the file may hold are refused in words", () => {
  const many = Array.from({ length: 11 }, (_, i) => ({ key: `+${i}`, id: `n${i}`, label: `Number ${i}` }));
  assert.equal(problemsIn(many, "priorities")[""], "Up to 10 priorities");
  assert.equal(problemsIn(many.slice(1), "priorities")[""], undefined);
});

// A review of #369: the connection ended after the server had saved, and the next save wrote the new entry a second time.
test("a new entry whose save got no answer is the one that is stored by now", () => {
  const draft = typed("priorities", (rows) => [...rows, { key: "+1", id: "", label: "Some day" }]);
  const sent = saveOf(stored, draft);
  const now = { ...stored, ...sent.settings } as LoadedSettings;
  assert.ok(same(now, sent.settings));
  assert.ok(!same(stored, sent.settings));
  assert.deepEqual(saveOf(now, { ...draftOf(now), priorities: draft.priorities }, sent.made).settings.priorities.map((p) => p.id), ["p1", "p2", "some-day"]);
  // And if it was not saved, the entry is still new.
  assert.deepEqual(saveOf(stored, draft, sent.made).settings.priorities.map((p) => p.id), ["p1", "p2", "some-day"]);
});

test("an id may be a word that every object knows", () => {
  const odd = { ...stored, statuses: [...stored.statuses, { id: "constructor", label: "Built", category: "active" }] } as LoadedSettings;
  assert.deepEqual(rowsOver(odd, "statuses", draftOf(odd).statuses).map((row) => row.key), ["todo", "doing", "waiting", "blocked", "done", "constructor"]);
});

test("a new one gets an id from its name that no other has, also as the replacement", () => {
  const rows = rowsOfText(before.statuses);
  const key = newKey(rows, {}, "statuses");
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
  assert.equal(newKey([{ key: "+s3", id: "", label: "" }], { "+s7": "x", "+p9": "y" }, "statuses"), "+s8", "never the key of one that was saved before");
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
  assert.deepEqual(words(typed("statuses", patch("todo", { label: " " }))), ["To do has no name"]);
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
  assert.deepEqual(wrong("statuses", patch("todo", { label: "x".repeat(41) })), { todo: "A name has up to 40 characters" });
  // The id of one that is being removed: the error stands at the one that can be seen, also when it comes first.
  assert.deepEqual(wrong("statuses", (rows) => [{ key: "+1", id: "doing", label: "Mine", category: "active" }, ...patch("doing", { gone: true })(rows)]), { "+1": "The id doing is used twice" });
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
  assert.match(whyNotRestored(new TypeError("Failed to fetch")), /^It isn't known whether it was restored\. Dodd isn't answering\./);
  assert.match(whyNotRestored(new ApiError("No task T-0001", 404)), /not in the trash any more/);
  assert.match(whyNotRestored(undefined), /gave no reason/);
  assert.equal(whyNotRestored(new ApiError("EACCES: permission denied, rename 'C:\\w\\a' -> 'C:\\w\\b'", 409)), "It was not restored: the system does not allow it (EACCES).", "without a path");
});
