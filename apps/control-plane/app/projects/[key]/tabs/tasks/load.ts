import { loadTasksPage } from "@/lib/pages/tasks";
import { pageLoader } from "@/lib/pages/page-view";
import { whyUnread } from "@/lib/pages/unread";
import { groupOf, type TasksView } from "@/lib/pages/task-fields";

/** The project's own tasks, with the choices of the whole Tasks page. */
export const loadProjectTasks = pageLoader("Tasks", {} as TasksView, async (key: string) => {
  const refused = whyUnread("tasks");
  if (refused) throw new Error(refused);
  const { error, ...view } = await loadTasksPage();
  if (error) throw new Error(error.reason);
  const projectOf = groupOf(view, "project");
  return {
    ...view,
    rows: view.rows.filter((t) => projectOf(t) === key),
    partial: [
      ...view.problems.map(({ text, name, reason }) => ({ name, reason: `${text.replace(/[^.]$/, "$&.")} ${reason}` })),
      // Its key may say whose it is. Without one that is not known, so every project says that it is missing.
      ...view.rows.flatMap((t) => (t.broken && (!t.key || t.key.startsWith(`${key}-`)) ? [{ name: t.key ?? t.id, reason: `content/${t.path} can't be read: ${t.broken}` }] : [])),
    ],
  };
});
