"use client";

// One task: its header and its sections, the same beside a list and on its own page (/tasks/<id>). The owner changes his own tasks in
// place; an agent's can only be read here, and answered in its comments.

import Link from "next/link";
import { WorkingNow } from "@dodd/ui";
import { LinkedRecords } from "@/components/page/LinkedRecords";
import { RecordPage } from "@/components/page/RecordPage";
import type { RecordKind } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { RecordView } from "@/lib/pages/record-view";
import type { TaskRecord } from "@/lib/pages/task";
import { inWords, isRefused } from "@/lib/pages/words";
import { restoreFromTrash, type Task } from "@/lib/tasks-client";
import { ChangedElsewhere, changeTask } from "./change-task";
import { TaskComments } from "./TaskComments";
import { FixedNotes, TaskNotes } from "./TaskNotes";
import { TaskDelete, TaskDetails, TaskReferences, TaskSessions } from "./TaskParts";
import { TaskProperties } from "./TaskProperties";

const fileOf = (task: Task) => `content/${task.path}`;
/** Without its file no title is known for sure. Its place stands under it. */
const titleOf = (task: Task) => (isRefused(task.broken) ? "Task file that can't be read" : task.broken ? "Damaged task file" : task.title);
/** Can't be changed here: an agent's, or one whose file is damaged. */
const isFixed = (task: Task) => task.owner === "ai" || Boolean(task.broken);

function Below({ record }: { record: RecordView<TaskRecord> }) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const { task, working, asOf } = record;
  const fixed = isFixed(task);
  // An agent can have begun after the task was read.
  const now = Math.max(...[asOf, ...working.map((w) => w.startedAt)].map((t) => Date.parse(t ?? "") || 0));
  return (
    <div className="dodd-task-head">
      <TaskProperties record={record} fixed={fixed} />
      {task.broken ? <p className="dodd-none">{isRefused(task.broken) ? `Its file can't be read: ${inWords(task.broken)}. Nothing can be changed here until it can. Check it:` : "Its file is damaged, so nothing can be changed here. Repair it by hand:"} {fileOf(task)}</p> : null}
      {fixed && !task.broken ? <p className="dodd-none">Agent task · read-only. Write a comment to say something about it.</p> : null}
      {working.map((w) => <WorkingNow key={w.session} as={Link} now={now} timeZone={timeZone} startedAt={w.startedAt ?? now} href={w.href} />)}
    </div>
  );
}

const roadmapHref = (slug: string, stream: string) => `/roadmaps/${encodeURIComponent(slug)}#stream-${stream.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
const missionHref = (slug: string) => `/missions?mission=${encodeURIComponent(slug)}`;
const projectHref = (key: string) => `/projects/${encodeURIComponent(key)}`;

export const TASK: RecordKind<TaskRecord, Task> = {
  noun: "task",
  param: "task",
  from: "/api/tasks/record",
  all: { href: "/tasks", label: "All tasks" },
  page: (id) => `/tasks/${encodeURIComponent(id)}`,
  words: { missing: "This task is not there any more. It may have been deleted.", gone: "This task is not there any more. What you see is from before." },
  restore: (id) => restoreFromTrash("task", id),
  of: (row) => row.id,
  known: (row) => ({ title: titleOf(row), recordKey: row.key ?? row.id }),
  header: (record) => ({ title: titleOf(record.task), recordKey: record.task.key ?? record.task.id, details: <Below record={record} /> }),
  rename: ({ task }) => (isFixed(task) ? undefined : (title, before) => changeTask(task, (now) => {
    if (now.title !== before) throw new ChangedElsewhere();
    return { title };
  })),
  sections: (record, at) => {
    const { task, missions, steps, project } = record;
    const fixed = isFixed(task);
    const given = { record, ...at };
    const notes = fixed ? <FixedNotes {...given} /> : <TaskNotes {...given} />;
    const linked = (
      <LinkedRecords
        {...at}
        links={[
          ...missions.map((m) => ({ what: "Mission", label: m.title, href: missionHref(m.slug), mission: m.slug })),
          ...steps.map((s) => ({ what: "Roadmap step", label: `${s.title} · ${s.roadmapTitle}`, href: roadmapHref(s.roadmap, s.stream) })),
          { what: "Project", label: project ?? "", href: project && projectHref(project) },
        ]}
      />
    );
    const remove = fixed ? null : <TaskDelete task={task} />;
    // On its own page what is written stands on the left, and what belongs to it on the right, as on the page of a mission.
    return at.level === 2 ? (
      <div className="dodd-task-columns">
        <div>{notes}<TaskComments {...given} /></div>
        <div>{linked}<TaskSessions {...given} /><TaskReferences {...given} /><TaskDetails {...given} /></div>
        {remove}
      </div>
    ) : <>{notes}{linked}<TaskSessions {...given} /><TaskComments {...given} /><TaskReferences {...given} /><TaskDetails {...given} />{remove}</>;
  },
};

export function TaskPage({ id, view }: { id: string; view: Loading<TaskRecord> }) {
  return (
    <RecordPage
      kind={TASK} id={id} view={view} events="/api/roadmaps/events"
      trail={(record) => [
        ...(record?.project ? [{ href: "/projects", label: "Projects" }, { href: projectHref(record.project), label: record.project }] : [{ href: "/tasks", label: "Tasks" }]),
        ...(record?.missions.length === 1 ? [{ href: missionHref(record.missions[0]!.slug), label: record.missions[0]!.title }] : []),
      ]}
    />
  );
}
