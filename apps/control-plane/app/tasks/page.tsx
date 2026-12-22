// Tasks (/tasks): personal tasks that do not belong in Jira, one markdown
// file each under content/tasks/. Server-rendered on every request; the list
// reads a file again only when it changed (@dodd/tasks). The views and the editor are
// client components that write through /api/tasks and then refresh.
//
// ?view=today|week|board|list  ?task=T-0042 opens the task in the inspector.
// ?project=CSA (a key, aliases included)  ?unfiled=1 (no project)  ?label=  ?owner=me|ai  ?q=
// ?scope=<a work scope, @dodd/tasks/selectors>
// ?group=project|status|priority|owner
// filter and group every view (the filter bar; components/tasks/TasksView.tsx).

import { TasksView, type TasksPageData } from "@/components/tasks/TasksView";
import { DEFAULT_SETTINGS } from "@dodd/tasks";
import { labelChoices, projectChoices, taskStore, inboxNotesChecked, workspaceToday } from "@/lib/data/tasks";
import { taskChipsFor } from "@/lib/data/task-chips";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

const VIEWS = ["today", "week", "board", "list"] as const;

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  const view = (VIEWS as readonly string[]).includes(one("view") ?? "") ? (one("view") as TasksPageData["view"]) : "today";

  let data: TasksPageData;
  try {
    const store = taskStore();
    const inbox = inboxNotesChecked();
    const settings = store.settings();
    const tasks = store.list();
    data = {
      view,
      selected: one("task") ?? null,
      tasks,
      taskChips: taskChipsFor(tasks),
      projects: projectChoices(tasks),
      labels: labelChoices(tasks),
      statuses: settings.statuses,
      priorities: settings.priorities,
      settingsError: settings.error ?? null,
      identityError: settings.identityError ?? null,
      inboxCount: inbox.notes.length,
      inboxSkipped: inbox.skipped.map((n) => n.id),
      error: null,
      today: workspaceToday(),
    };
  } catch (e) {
    data = { view, selected: null, tasks: [], taskChips: {}, projects: [], labels: [], statuses: DEFAULT_SETTINGS.statuses, priorities: DEFAULT_SETTINGS.priorities, settingsError: null, identityError: null, inboxCount: 0, inboxSkipped: [], error: (e as Error).message, today: workspaceToday() };
  }
  return <TasksView data={data} />;
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/tasks", await searchParams);
}
