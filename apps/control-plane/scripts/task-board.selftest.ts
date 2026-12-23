// Self-test: where each task stands on the board (lib/pages/task-board.ts).
//   - a column for each status that the settings put there, also without a task; the tasks in the order they came in;
//   - what was finished in the last days only, by the workspace's day; what is left out is counted, with the statuses that show it in the list;
//   - a status that the settings don't have, a file that can't be read, and a card that was just dropped.
// Drawn, with its handles and marks, it is in tasks-list.selftest.ts; moving a card is e2e/specs/42-tasks-board.spec.mjs.
// Run: node --import tsx scripts/task-board.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETTINGS, type Task } from "@dodd/tasks";
import { boardOf } from "../lib/pages/task-board";

const VIEW = { statuses: DEFAULT_SETTINGS.statuses, today: "2026-12-16", timeZone: "Asia/Yerevan" };
const category = { todo: "open", doing: "active", waiting: "waiting", done: "closed", dropped: "closed" } as const;
let n = 0;
const task = (status: string, over: Partial<Task> = {}): Task => ({
  id: `T-${++n}`, title: `Task ${n}`, status, category: category[status as keyof typeof category] ?? "open", owner: "me", created: "2026-12-01T08:00:00Z", updated: "2026-12-01T08:00:00Z", body: "", path: `tasks/T-${n}.md`, extra: {}, ...over,
});
const placed = (tasks: Task[], at?: (t: Task) => string | undefined) => boardOf(VIEW, tasks, at).cards.map((c) => `${c.task.id} ${c.column}`);

test("every status of the board is a column, with or without a task, and the tasks keep their order", () => {
  n = 0;
  const board = boardOf(VIEW, [task("doing"), task("todo"), task("doing", { owner: "ai" })]);
  assert.deepEqual(board.columns.map((c) => [c.id, c.closed]), [["todo", false], ["doing", false], ["blocked", false], ["waiting", false], ["done", true]]);
  assert.deepEqual([board.cards.map((c) => `${c.task.id} ${c.column}`), board.left], [["T-1 doing", "T-2 todo", "T-3 doing"], []]);
});

test("finished ones of the last 14 days, by the workspace's day, and the rest counted by why it is not there", () => {
  n = 0;
  // 21:30 in UTC is the next day in Yerevan: the third of December there, 13 days ago, and an hour before it the second.
  const tasks = [task("done", { done_at: "2026-12-02T21:30:00Z" }), task("done", { done_at: "2026-12-01T21:30:00Z" }), task("done", { done_at: "2026-12-01T19:30:00Z" }), task("dropped", { done_at: "2026-12-15T08:00:00Z" }), task("dropped"), task("todo")];
  assert.deepEqual(placed(tasks), ["T-1 done", "T-6 todo"]);
  assert.deepEqual(boardOf(VIEW, tasks).left, [{ text: "2 finished more than 14 days ago", statuses: ["done"], more: "all finished tasks" }, { text: "2 with the status Dropped", statuses: ["dropped"] }]);
});

test("a status that the settings don't have is with the first open one, as in the list, and a file that can't be read has no column", () => {
  n = 0;
  assert.deepEqual(placed([task("someday"), task("todo", { broken: "it starts with a Git conflict" })]), ["T-1 todo"]);
});

test("a card stands where it was dropped, whatever its file says so far", () => {
  n = 0;
  const old = task("doing", { updated: "2026-01-01T08:00:00Z" });
  assert.deepEqual(placed([old, task("todo")], (t) => (t.id === "T-1" ? "done" : undefined)), ["T-1 done", "T-2 todo"]);
});
