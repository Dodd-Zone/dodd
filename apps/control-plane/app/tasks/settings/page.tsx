// Tasks, Settings (/tasks/settings): the projects tasks are filed under (with
// their keys), the statuses and their categories, the priorities, and the
// trash. All of it lives in content/tasks/settings.yaml (the trash in
// content/.trash/); the editor saves through /api/tasks/settings.

import { TaskSettingsView, type TaskSettingsPageData } from "@/components/tasks/TaskSettingsView";
import { projectCounts } from "@dodd/tasks/selectors";
import { projectResolver } from "@dodd/tasks";
import { linkChoices, taskStore, trashedNotes } from "@/lib/data/tasks";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function TaskSettingsPage() {
  const store = taskStore();
  const settings = store.settings();
  const tasks = store.list();
  const count = (pick: (t: (typeof tasks)[number]) => string | undefined) => {
    const n: Record<string, number> = {};
    for (const t of tasks) {
      const v = pick(t);
      if (v) n[v] = (n[v] ?? 0) + 1;
    }
    return n;
  };
  const data: TaskSettingsPageData = {
    settings,
    usage: { statuses: count((t) => t.status), priorities: count((t) => t.priority), projects: count((t) => t.project), openProjects: Object.fromEntries(projectCounts(tasks, "open", undefined, projectResolver(settings)).flatMap((c) => (c.project === null ? [] : [[c.project, c.count]]))) },
    links: linkChoices(),
    trash: {
      tasks: store.trashed().map((t) => ({ id: t.id, key: t.key, title: t.title, project: t.project, updated: t.updated })),
      notes: trashedNotes(),
    },
  };
  // Keyed by the file's mtime: after a save (or a project added in the dialog) the editor starts again from the file.
  return <TaskSettingsView key={settings.mtime} data={data} />;
}

export const metadata = pageMeta("/tasks/settings");
