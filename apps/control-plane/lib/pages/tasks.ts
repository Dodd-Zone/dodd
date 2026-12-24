// The loader of the Tasks list. It reads the task files once; everything else on the page comes from those tasks and the task settings.
// A file that can't be read is a row of its own that says so (the store's stand-in, task.broken), so nothing is missing from the counts.
// Pinned by scripts/page-reads.selftest.ts.

import { DEFAULT_SETTINGS } from "@dodd/tasks";
import { labelChoices, projectChoices, taskStore, workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import { tasksRedirect } from "@/lib/old-addresses";
import { pageLoader } from "./page-view";
import { matching } from "./list-spec";
import { taskFields, type TasksView } from "./task-fields";
import { projectFileFault } from "./words";

const { statuses, priorities } = DEFAULT_SETTINGS;
const blank: TasksView = { rows: [], today: "", timeZone: "UTC", statuses, priorities, projects: [], labels: [], problems: [] };

/** Where an address from before this page leads now, or null when it is one of this page. */
export const tasksAddress = (query: URLSearchParams) => tasksRedirect(query, taskStore().settings().statuses);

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
    defaultProject: settings.defaultProject,
    problems: [
      ...(identityError ? [{ text: "Some project files can't be read, so a task may be missing from a project or stand under its former name.", name: "content/projects", reason: projectFileFault(identityError) }] : []),
      ...(error && error !== identityError ? [{ text: "The task settings can't be read. The built-in statuses are used, so a status of your own for finished tasks counts as open, and numbers can be too high. Correct content/tasks/settings.yaml.", name: "content/tasks/settings.yaml", reason: error }] : []),
    ],
  };
  // As many as the list shows at /tasks?due=...: its own filter says which.
  const fields = taskFields(view);
  const due = (value: string) => matching(fields, { status: ["open"], due: value }, rows).length;
  return { ...view, counts: { overdue: due("overdue"), today: due("today"), week: due("week") } };
});
