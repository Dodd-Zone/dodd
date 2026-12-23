// Where each task stands on the board of /tasks: a column for each status that the settings put there, and what is left out, by name.
// Pure, for the server and the browser. Pinned by scripts/task-board.selftest.ts.

import { addDays, isOpen } from "@dodd/tasks/derive";
import type { Task } from "@/lib/tasks-client";
import { closedOn, statusIn, type TasksView } from "./task-fields";

/** What was finished longer ago is not on the board. */
export const CLOSED_SHOWN_DAYS = 14;

export interface TaskBoard {
  columns: { id: string; label: string; closed: boolean }[];
  cards: { task: Task; column: string }[];
  /** What was found and is not on the board: how many, why, and the statuses that show them in the list. `more`: what else those show. */
  left: { text: string; statuses: string[]; more?: string }[];
}

/**
 * `tasks`: those that the filters leave, in the order of the page. `placed`: the column that a task was just dropped on; it stands there
 * whatever its file says so far. A file that can't be read has no status: the page names it above the board.
 */
export function boardOf({ statuses, today, timeZone }: Pick<TasksView, "statuses" | "today" | "timeZone">, tasks: readonly Task[], placed: (task: Task) => string | undefined = () => undefined): TaskBoard {
  const shown = statuses.filter((s) => s.board !== false);
  const columnOf = statusIn(statuses);
  const since = addDays(today, -CLOSED_SHOWN_DAYS);
  const cards: TaskBoard["cards"] = [];
  const hidden = new Map<string, number>();
  let older = 0;
  for (const task of tasks) {
    if (task.broken) continue;
    const dropped = placed(task);
    const column = dropped ?? columnOf(task);
    if (!shown.some((s) => s.id === column)) hidden.set(column, (hidden.get(column) ?? 0) + 1);
    else if (!dropped && !isOpen(task) && closedOn(task, timeZone) <= since) older += 1;
    else cards.push({ task, column });
  }
  const label = (id: string) => statuses.find((s) => s.id === id)?.label ?? "a status that is not in the settings";
  return {
    columns: shown.map((s) => ({ id: s.id, label: s.label, closed: s.category === "closed" })),
    cards,
    left: [
      ...(older ? [{ text: `${older} finished more than ${CLOSED_SHOWN_DAYS} days ago`, statuses: shown.filter((s) => s.category === "closed").map((s) => s.id), more: "all finished tasks" }] : []),
      ...[...hidden].map(([id, n]) => ({ text: `${n} with the status ${label(id)}`, statuses: [id] })),
    ],
  };
}
