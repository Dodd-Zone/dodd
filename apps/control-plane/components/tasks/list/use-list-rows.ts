"use client";

// The List view's rows: its own scope, its groups and the order on screen.

import { useMemo } from "react";
import { compareTasks, isOpen } from "@dodd/tasks/derive";
import { groupTasks, type TaskMeta } from "@/lib/tasks-view";
import type { TasksFilters } from "@/components/tasks/filters/use-tasks-filters";
import type { Task } from "@/lib/tasks-client";
import type { TasksPageData } from "@/components/tasks/TasksView";

export function useListRows(view: TasksPageData["view"], shown: Task[], filters: TasksFilters, meta: TaskMeta) {
  const { filter, group, listScope } = filters;
  const scoped = Boolean(filter.scope);
  const listRows = useMemo(
    () => (view === "list" ? shown.filter((t) => scoped || (listScope === "open" ? isOpen(t) : listScope === "done" ? !isOpen(t) : true)).sort(compareTasks) : []),
    [view, shown, scoped, listScope],
  );
  const listGroups = useMemo(() => (view === "list" && group !== "none" ? groupTasks(listRows, group, meta) : null), [view, group, listRows, meta]);
  // The register's row order is the order on screen: by group when grouped.
  const listIds = useMemo(() => (listGroups ? listGroups.flatMap((g) => g.tasks) : listRows).map((t) => t.id), [listGroups, listRows]);

  return { listRows, listGroups, listIds };
}
