"use client";

// The frame around one task: the page's Inspector. Before the task is there it says loading, or gone from disk, and it is the same
// Inspector all the time: another one in its place would drop the focus for a moment, and the sheet would open twice.

import type { ReactNode } from "react";
import Link from "next/link";
import { categoryOfTask } from "@dodd/tasks/derive";
import { Inspector } from "@/components/ui/Inspector";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import type { Task, TaskStatusDef } from "@/lib/tasks-client";

export function TaskFrame({ id, task, missing, statuses, overlay, onClose, actions, children: content }: {
  id: string;
  /** null until it is read. */
  task: Task | null;
  /** There is no such task on disk. */
  missing: boolean;
  statuses: TaskStatusDef[];
  overlay?: boolean;
  onClose: () => void;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const shown = missing ? null : task;
  return (
    <Inspector
      title={shown?.title ?? (missing ? "Task not found" : id)}
      meta={shown ? <TaskMeta task={shown} statuses={statuses} /> : missing ? id : undefined}
      open
      onClose={onClose}
      closeLabel="Back"
      overlay={overlay}
      actions={shown ? actions : undefined}
    >
      {shown ? (
        <div className="tk-detail tk-detail--inspector">{content}</div>
      ) : missing ? (
        // D25 (DESIGN.md): a task that is gone says so in the kit's empty block, with the way back.
        <div role="status">
          <EmptyBlock
            title="This task is no longer here"
            actions={overlay ? <Link href="/tasks" className="abtn">Back to Tasks</Link> : <button type="button" className="abtn" onClick={onClose}>Back to Tasks</button>}
          >
            No task {id}. It may have been renamed or removed on disk.
          </EmptyBlock>
        </div>
      ) : (
        <p className="tk-empty">Loading {id}…</p>
      )}
    </Inspector>
  );
}

function TaskMeta({ task, statuses }: { task: Task; statuses: TaskStatusDef[] }) {
  return (
    <>
      {task.key ?? task.id}
      {task.key ? <span title="the file's id"> · {task.id}</span> : null} · <span className="tk-pill" data-status={task.status} data-cat={categoryOfTask(task)}>{statuses.find((s) => s.id === task.status)?.label ?? task.status}</span>
    </>
  );
}
