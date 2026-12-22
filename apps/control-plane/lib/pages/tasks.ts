// The loader of the Tasks list. It reads the task files once; everything else on the page comes from those tasks and the task settings.
// A file that can't be read is a row of its own that says so (the store's stand-in, task.broken), so nothing is missing from the counts.
// Pinned by scripts/page-reads.selftest.ts.

import { DEFAULT_SETTINGS } from "@dodd/tasks";
import { labelChoices, projectChoices, taskStore, workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import { taskChipsFor } from "@/lib/data/task-chips";
import { pageLoader } from "./page-view";
import { matching } from "./list-spec";
import { taskFields, type TasksView } from "./task-fields";

const { statuses, priorities } = DEFAULT_SETTINGS;
const blank: TasksView = { rows: [], today: "", timeZone: "UTC", statuses, priorities, projects: [], labels: [], chips: {}, problems: [] };

export const loadTasksPage = pageLoader("Tasks", blank, () => {
  const store = taskStore();
  const settings = store.settings();
  const rows = store.list();
  const { error, identityError } = settings;
  const view = {
    rows,
    today: workspaceToday(),
    timeZone: workspaceTimeZone(),
    statuses: settings.statuses,
    priorities: settings.priorities,
    projects: projectChoices(rows),
    labels: labelChoices(rows),
    chips: taskChipsFor(rows),
    problems: [
      ...(identityError ? [identityError] : []),
      ...(error && error !== identityError ? [`content/tasks/settings.yaml is ignored (the built-in statuses and priorities are used): ${error}`] : []),
    ],
  };
  // As many as the list shows at /tasks?due=...: its own filter says which.
  const fields = taskFields(view);
  const due = (value: string) => matching(fields, { status: ["open"], due: value }, rows).length;
  return { ...view, counts: { overdue: due("overdue"), today: due("today"), week: due("week") } };
});
