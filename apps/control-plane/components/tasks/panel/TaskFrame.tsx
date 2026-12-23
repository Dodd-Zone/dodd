"use client";

// The frame around one task: the page's Inspector. Before the task is there, the same frame says loading, or gone from disk.

import type { ReactNode } from "react";
import Link from "next/link";
import { categoryOfTask } from "@dodd/tasks/derive";
import { Inspector } from "@/components/ui/Inspector";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import type { Task, TaskStatusDef } from "@/lib/tasks-client";

export function TaskFrame({ task, statuses, overlay, onClose, actions, children: content }: {
  task: Task;
  statuses: TaskStatusDef[];
  overlay?: boolean;
  onClose: () => void;
  actions: ReactNode;
  children: ReactNode;
}) {
  const statusLabel = statuses.find((s) => s.id === task.status)?.label ?? task.status;

  return (
    <Inspector
      title={task.title}
      meta={
        <>
          {task.key ?? task.id}
          {task.key ? <span title="the file's id"> · {task.id}</span> : null} · <span className="tk-pill" data-status={task.status} data-cat={categoryOfTask(task)}>{statusLabel}</span>
        </>
      }
      open
      onClose={onClose}
      closeLabel="Back"
      overlay={overlay}
      actions={actions}
    >
      <div className="tk-detail tk-detail--inspector">{content}</div>
    </Inspector>
  );
}

export function TaskMissing({ id, missing, overlay, onClose }: { id: string; missing: boolean; overlay?: boolean; onClose: () => void }) {
  // D25 (DESIGN.md): a task that is gone says so in the kit's empty block, with the way back.
  const body = missing ? (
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
  );
  return (
    <Inspector title={missing ? "Task not found" : id} meta={missing ? id : undefined} open onClose={onClose} closeLabel="Back" overlay={overlay}>
      {body}
    </Inspector>
  );
}
