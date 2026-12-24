import { projectResolver } from "@dodd/tasks";
import { taskStore } from "@/lib/data/tasks";
import { loadTasksPage } from "@/lib/pages/tasks";
import { pageLoader } from "@/lib/pages/page-view";
import { whyUnread } from "@/lib/pages/unread";
import { groupOf, type TasksView } from "@/lib/pages/task-fields";
import { projectOfKey } from "@/lib/projects-model";

/** The project's own tasks for the list of the Tasks page, with all of its choices. `partial`: the files that can't be read and may be one of them. */
export const loadTasksTab = pageLoader("Tasks", {} as TasksView, async (key: string) => {
  const refused = whyUnread("tasks");
  if (refused) throw new Error(refused);
  const { error, counts: _all, ...view } = await loadTasksPage();
  if (error) throw new Error(error.reason);
  const projectOf = groupOf(view, "project"), named = projectResolver(taskStore().settings());
  return {
    ...view,
    rows: view.rows.filter((t) => !t.broken && projectOf(t) === key),
    // Its key may say whose it is, also a former one. Without one that is not known, so every project says that it is missing.
    partial: view.rows.flatMap((t) => (t.broken && [null, undefined, key].includes(projectOfKey(t, named)) ? [{ name: t.key ?? t.id, reason: `content/${t.path} can't be read: ${t.broken}`, item: true }] : [])),
  };
});

/** The same for the Overview, which names what it can't read above its rows. */
export const loadProjectTasks = pageLoader("Tasks", {} as TasksView, async (key: string) => {
  const { error, ...view } = await loadTasksTab(key);
  if (error) throw new Error(error.reason);
  return {
    ...view,
    partial: [...view.problems.map(({ text, name, reason }) => ({ name: name === "content/tasks/settings.yaml" ? "Task settings" : name, reason: `${text.replace(/[^.]$/, "$&.")} ${reason}` })), ...view.partial],
  };
});
