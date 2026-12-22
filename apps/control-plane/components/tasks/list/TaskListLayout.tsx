"use client";

// The List view is the 0113 register in R4's split: the first row is selected beside the list on a desktop,
// a chosen task opens as a sheet at 761-1240px and as a page with Back on a phone (?task= in the address).

import type { ReactNode } from "react";
import { NoTasksYet } from "@/components/tasks/marks/NoTasksYet";
import { TaskRegister } from "@/components/tasks/list/TaskRegister";
import type { useListRows } from "@/components/tasks/list/use-list-rows";
import { TaskDetail } from "@/components/tasks/TaskDetail";
import { RegisterSplit } from "@/components/register/RegisterSplit";
import type { TaskMeta } from "@/lib/tasks-view";
import type { TasksPageData } from "@/components/tasks/TasksView";

export function TaskListLayout({ data, heading, controls, notices, rows, meta, hideProject, noTasks, clearable, refresh }: {
  data: TasksPageData;
  heading: ReactNode;
  controls: ReactNode;
  notices: ReactNode;
  rows: ReturnType<typeof useListRows>;
  meta: TaskMeta;
  hideProject: boolean;
  noTasks: boolean;
  clearable: boolean;
  refresh: () => void;
}) {
  const { listRows, listGroups, listIds } = rows;
  const today = data.today;
  const byId = new Map(data.tasks.map((t) => [t.id, t]));
  return (
    <div className="tk-page tk-page--register">
      {heading}
      <RegisterSplit
        label="Tasks, list view"
        param="task"
        ids={listIds}
        backLabel="Tasks"
        keepUnlisted
        shallow
        toolbar={<>{controls}{notices}</>}
        empty={noTasks ? <NoTasksYet className="tk-reg-empty" /> : <p className="tk-empty tk-reg-empty">{clearable ? "No tasks match these filters." : "No open tasks."}</p>}
        list={(reg) => <TaskRegister rows={listRows} groups={listGroups} today={today} meta={meta} reg={reg} hideProject={hideProject} />}
        inspector={(id, reg) => (
          <TaskDetail
            key={id}
            id={id}
            initial={byId.get(id) ?? null}
            projects={data.projects}
            chips={data.taskChips[id]}
            labels={data.labels}
            statuses={data.statuses}
            priorities={data.priorities}
            onClose={reg.close}
            onChanged={refresh}
            open
          />
        )}
      />
    </div>
  );
}
