"use client";

// The tasks the filter bar lets through, and the counts the page shows of them.

import { useMemo } from "react";
import { projectKeyOfChoices } from "@dodd/tasks/selectors";
import { tasksPageView } from "@/lib/tasks-view";
import type { TasksFilters } from "@/components/tasks/filters/use-tasks-filters";
import type { TasksPageData } from "@/components/tasks/TasksView";

export function useFilteredTasks(data: TasksPageData, filter: TasksFilters["filter"]) {
  // Tasks still filed under an alias a project absorbed count and list under that project (projectChoices labels).
  const projectKeyOf = useMemo(() => projectKeyOfChoices(data.projects), [data.projects]);
  const page = useMemo(() => tasksPageView(data, filter, projectKeyOf), [data.tasks, data.today, filter.project, filter.unfiled, filter.label, filter.owner, filter.q, filter.scope, projectKeyOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = page.shown;
  // The scope control counts what the other filters let through, whatever scope is chosen.
  const unscoped = useMemo(() => (filter.scope ? tasksPageView(data, { ...filter, scope: "" }, projectKeyOf) : page), [page, filter.scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = Boolean(filter.project || filter.unfiled || filter.label || filter.owner || filter.q || filter.scope);

  return { page, shown, unscoped, filtered };
}
