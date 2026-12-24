"use client";

// The project's tasks: the list of the Tasks page with this project, in lists and as a board. A row opens the task beside the tab.

import { RecordLinks } from "@/components/page/record-context";
import { TiesContext } from "@/components/page/use-ties";
import { OpenInAll } from "@/components/projects/OpenInAll";
import { useProjectPage } from "@/components/projects/project-context";
import { useProjectRecords } from "@/components/projects/ProjectRecords";
import { TaskRows } from "@/components/tasks/TasksList";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import type { TasksView } from "@/lib/pages/task-fields";

export function TasksTab({ project: { key }, view }: { project: TabProject; view: Promise<PageView<TasksView>> }) {
  const { ties } = useProjectPage();
  const { tasks, links, list } = useProjectRecords();
  return (
    <RecordLinks.Provider value={links}>
      <TiesContext.Provider value={ties}><TaskRows view={view} task={list(tasks)} project={key} above={<OpenInAll page="/tasks" name="Tasks" project={key} />} /></TiesContext.Provider>
    </RecordLinks.Provider>
  );
}
