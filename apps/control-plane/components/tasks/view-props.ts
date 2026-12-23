// What every task view (Today, Board) takes.

import type { Task } from "@/lib/tasks-client";
import type { GroupBy, TaskMeta } from "@/lib/tasks-view";

export type Open = (id: string) => void;

export interface ViewProps {
  tasks: Task[];
  today: string;
  onOpen: Open;
  selected: string | null;
  meta: TaskMeta;
  group: GroupBy;
  /** The workspace has no tasks at all and no filter is set: the empty state says so instead of blaming the filters. */
  noTasks?: boolean;
}
