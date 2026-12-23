"use client";

// One task: its header and its sections, the same beside a list and on its own page (/tasks/<id>). The owner changes his own tasks in
// place; an agent's can only be read here, and answered in its comments.

import Link from "next/link";
import { CopyButton, WorkingNow } from "@dodd/ui";
import { isReadyForAgent } from "@dodd/tasks/derive";
import { LinkedRecords } from "@/components/page/LinkedRecords";
import { RecordPage } from "@/components/page/RecordPage";
import type { RecordKind } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { RecordView } from "@/lib/pages/record-view";
import type { TaskRecord } from "@/lib/pages/task";
import { launchCommand, restoreFromTrash, type Task } from "@/lib/tasks-client";
import { ChangedElsewhere, changeTask } from "./change-task";
import { TaskComments } from "./TaskComments";
import { FixedNotes, TaskNotes } from "./TaskNotes";
import { TaskDelete, TaskDetails, TaskReferences, TaskSessions } from "./TaskParts";
import { TaskProperties } from "./TaskProperties";

/** Can't be changed here: an agent's, or one whose file is damaged. */
const isFixed = (task: Task) => task.owner === "ai" || Boolean(task.broken);

function Below({ record }: { record: RecordView<TaskRecord> }) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const { task, working, today, asOf } = record;
  const fixed = isFixed(task);
  // An agent can have begun after the task was read.
  const now = Math.max(...[asOf, ...working.map((w) => w.startedAt)].map((t) => Date.parse(t ?? "") || 0));
  return (
    <div className="dodd-task-head">
      <TaskProperties record={record} fixed={fixed} />
      {fixed && !task.broken ? <p className="dodd-none">Agent task · read-only. Write a comment to say something about it.</p> : null}
      {/* "Tasks ready for an agent" in Needs you leads here. */}
      {!task.broken && !working.length && isReadyForAgent(task, today) ? <CopyButton value={launchCommand(task)} label="Copy launch command" words /> : null}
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
  words: { missing: "This task does not exist any more.", gone: "This task is not there any more. What you see is from before." },
  restore: (id) => restoreFromTrash("task", id),
  of: (row) => row.id,
  known: (row) => ({ title: row.broken ? `content/${row.path}` : row.title, recordKey: row.key ?? row.id }),
  header: (record) => ({ title: record.task.broken ? `content/${record.task.path}` : record.task.title, recordKey: record.task.key ?? record.task.id, details: <Below record={record} /> }),
  rename: ({ task }) => (isFixed(task) ? undefined : (title, before) => changeTask(task, (now) => {
    if (now.title !== before) throw new ChangedElsewhere();
    return { title };
  })),
  sections: (record, at) => {
    const { task, missions, steps, project } = record;
    const fixed = isFixed(task);
    return (
      <>
        {fixed ? <FixedNotes record={record} {...at} /> : <TaskNotes record={record} {...at} />}
        <LinkedRecords
          {...at}
          links={[
            ...missions.map((m) => ({ what: "Mission", label: m.title, href: missionHref(m.slug) })),
            ...steps.map((s) => ({ what: "Roadmap step", label: `${s.title} · ${s.roadmapTitle}`, href: roadmapHref(s.roadmap, s.stream) })),
            { what: "Project", label: project ?? "", href: project && projectHref(project) },
          ]}
        />
        <TaskSessions record={record} {...at} />
        <TaskComments record={record} {...at} />
        <TaskReferences record={record} {...at} />
        <TaskDetails record={record} {...at} />
        {fixed ? null : <TaskDelete task={task} />}
      </>
    );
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
