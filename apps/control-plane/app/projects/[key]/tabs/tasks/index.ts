import { loadTasksPage } from "@/lib/pages/tasks";
import { pageLoader } from "@/lib/pages/page-view";
import { whyUnread } from "@/lib/pages/project";
import { projectTab } from "@/lib/pages/project-tab";
import { groupOf, type TasksView } from "@/lib/pages/task-fields";
import { TasksTab } from "./TasksTab";

/** The project's own tasks, with the choices of the whole Tasks page. */
const load = pageLoader("Tasks", {} as TasksView, async (key: string) => {
  const refused = whyUnread("tasks");
  if (refused) throw new Error(refused);
  const { error, ...view } = await loadTasksPage();
  if (error) throw new Error(error.reason);
  const projectOf = groupOf(view, "project");
  return {
    ...view,
    rows: view.rows.filter((t) => projectOf(t) === key),
    partial: [
      ...view.problems.map(({ text, reason }) => ({ name: text, reason })),
      ...view.rows.flatMap((t) => (t.broken && t.key?.startsWith(`${key}-`) ? [{ name: `content/${t.path}`, reason: t.broken }] : [])),
    ],
  };
});

export const tasks = projectTab<TasksView>({ id: "tasks", name: "Tasks", load, Content: TasksTab, none: ({ rows }) => (rows.length ? null : "No tasks yet") });
