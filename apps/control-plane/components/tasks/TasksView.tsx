"use client";

// The Tasks page shell, on the shared page frame (components/ui/PageFrame.tsx;
// frames 0113, 0114, 0117 and 0131): the heading row with the counts under it, the
// view tabs (Today / Week / Board / List, links that keep the other query), quick
// add, the filter bar (project, label, owner, search, group by: one bar for every
// view, kept in the URL), the chosen view as the register, and for ?task= the
// task in the page frame's Inspector as the page's second column (a sheet below
// 1240px, a full page with Back on a phone). Every
// change is a request to /api/tasks that returns only once the file is
// written; the page then re-reads from disk (router.refresh), so what you see
// is what is saved. The parts: filters/ (the bar and its address state), list/,
// board/, today/ and week/ (the views).

import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import type { ProjectChoice, Task, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";
import { TodayView } from "@/components/tasks/today/TodayView";
import { BoardView } from "@/components/tasks/board/BoardView";
import { WeekView } from "@/components/tasks/week/WeekView";
import { TaskListLayout } from "@/components/tasks/list/TaskListLayout";
import { useListRows } from "@/components/tasks/list/use-list-rows";
import { TasksControls } from "@/components/tasks/filters/TasksControls";
import { useFilteredTasks } from "@/components/tasks/filters/use-filtered-tasks";
import { useTasksFilters } from "@/components/tasks/filters/use-tasks-filters";
import { TasksHeading } from "@/components/tasks/TasksHeading";
import { TasksNotices } from "@/components/tasks/TasksNotices";
import { TaskDetail } from "@/components/tasks/TaskDetail";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { RegisterLayout } from "@/components/ui/PageFrame";
import type { TaskMeta } from "@/lib/tasks-view";
import { useDetailParam } from "@/lib/use-detail-param";

export interface TasksPageData {
  view: "today" | "week" | "board" | "list";
  selected: string | null;
  tasks: Task[];
  /** Chips installed packages add, by task id. */
  taskChips: Record<string, DashboardTaskChip[]>;
  projects: ProjectChoice[];
  labels: string[];
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  /** Why content/tasks/settings.yaml was ignored, if it was. */
  settingsError: string | null;
  identityError: string | null;
  inboxCount: number;
  /** Brain-dump notes that could not be read (ids): one warning row names them. */
  inboxSkipped: string[];
  error: string | null;
  /** The workspace's date from the server (workspaceToday): every count here uses it, not the browser's clock. */
  today: string;
}

export function TasksView({ data }: { data: TasksPageData }) {
  const router = useRouter();
  const today = data.today;
  const filters = useTasksFilters(data.view);
  const { filter, group, listScope, withParams } = filters;

  // ?task= opens the inspector: Back closes it, and closing does not leave an entry that reopens it.
  const detail = useDetailParam("task");
  const open = detail.open;
  const refresh = useCallback(() => router.refresh(), [router]);
  const meta: TaskMeta = useMemo(() => ({ statuses: data.statuses, priorities: data.priorities, projects: data.projects, chips: data.taskChips }), [data.statuses, data.priorities, data.projects, data.taskChips]);

  const { page, shown, unscoped, filtered } = useFilteredTasks(data, filter);

  const selected = data.selected ? data.tasks.find((t) => t.id === data.selected) ?? null : null;
  const noTasks = !filtered && data.tasks.length === 0;
  const viewProps = { tasks: shown, today, onOpen: open, selected: data.selected, meta, group, noTasks };

  const scoped = Boolean(filter.scope);
  // Clear filters resets the List's Finished or All too, so the Filters count and the button agree.
  const clearable = filtered || (data.view === "list" && !scoped && listScope !== "open");
  const rows = useListRows(data.view, shown, filters, meta);

  // On a phone the controls are one row (DESIGN.md: at most one control row before the first record):
  // the views and an "Add & filter" button; quick add, the filters and Task settings open under it.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const heading = (
    <>
      <RecordTitle />
      <TasksHeading data={data} filters={filters} page={page} filtered={filtered} />
    </>
  );
  const controls = (
    <TasksControls data={data} filters={filters} unscoped={unscoped} clearable={clearable} shownCount={rows.listRows.length} filtersOpen={filtersOpen} setFiltersOpen={setFiltersOpen} refresh={refresh} open={open} />
  );
  const notices = <TasksNotices data={data} />;

  if (data.view === "list" && !data.error) {
    return <TaskListLayout data={data} heading={heading} controls={controls} notices={notices} rows={rows} meta={meta} hideProject={group === "project"} noTasks={noTasks} clearable={clearable} refresh={refresh} />;
  }

  return (
    <div className="tk-page" data-inspector={data.selected ? "open" : undefined}>
      <div className="tk-main">
        {heading}
        {controls}
        {notices}

        {data.error ? (
          <div className="s-error">
            <span>Tasks could not be read</span>
            <code>{data.error}</code>
          </div>
        ) : (
          <RegisterLayout
            label={`Tasks, ${data.view} view`}
            list={
              data.view === "week" ? (
                <WeekView tasks={shown} today={today} projects={data.projects} priorities={data.priorities} statuses={data.statuses} selected={data.selected} onOpen={open} listHref={withParams({ view: "list", scope: "open", task: null })} />
              ) : data.view === "board" ? (
                <BoardView {...viewProps} onChanged={refresh} />
              ) : (
                <TodayView {...viewProps} />
              )
            }
          />
        )}
      </div>

      {data.selected ? (
        <TaskDetail
          key={data.selected}
          id={data.selected}
          initial={selected}
          projects={data.projects}
          chips={data.taskChips[data.selected]}
          labels={data.labels}
          statuses={data.statuses}
          priorities={data.priorities}
          onClose={detail.close}
          onChanged={refresh}
          open
        />
      ) : null}
    </div>
  );
}
