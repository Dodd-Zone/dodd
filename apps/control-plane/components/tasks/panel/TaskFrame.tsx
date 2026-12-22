"use client";

// The frame around one task: the register's inspector pane, or the page's Inspector (Today, a roadmap,
// and the other Tasks views). Before the task is there, the same frame says loading, or gone from disk.

import type { ReactNode } from "react";
import Link from "next/link";
import { categoryOfTask } from "@dodd/tasks/derive";
import { Inspector } from "@/components/ui/Inspector";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { StatusTag, type TagTone } from "@/components/ui/StatusTag";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import type { Task, TaskStatusDef } from "@/lib/tasks-client";

/** A status category as the kit's tag tone (StatusTag). */
const TONE: Record<string, TagTone> = { open: "todo", active: "doing", waiting: "waiting", blocked: "blocked", closed: "done" };

export function TaskFrame({ task, statuses, inRegister, overlay, onClose, actions, children: content }: {
  task: Task;
  statuses: TaskStatusDef[];
  inRegister: boolean;
  overlay?: boolean;
  onClose: () => void;
  actions: ReactNode;
  children: ReactNode;
}) {
  const statusLabel = statuses.find((s) => s.id === task.status)?.label ?? task.status;
  if (inRegister) {
    return (
      <RegisterInspector
        recordKey={task.key ?? task.id}
        tag={<StatusTag tone={TONE[categoryOfTask(task)] ?? "todo"}>{statusLabel}</StatusTag>}
        title={task.title}
        meta={task.key ? <span title="the file's id">{task.id}</span> : undefined}
        onClose={onClose}
        backLabel="Tasks"
        actions={actions}
      >
        <div className="tk-detail tk-detail--inspector tk-detail--register">{content}</div>
      </RegisterInspector>
    );
  }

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

export function TaskMissing({ id, missing, inRegister, overlay, onClose }: { id: string; missing: boolean; inRegister: boolean; overlay?: boolean; onClose: () => void }) {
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
  if (inRegister) {
    return (
      <RegisterInspector title={missing ? "Task not found" : id} recordKey={missing ? id : undefined} onClose={onClose} backLabel="Tasks">
        <div className="tk-detail tk-detail--inspector tk-detail--register">{body}</div>
      </RegisterInspector>
    );
  }
  return (
    <Inspector title={missing ? "Task not found" : id} meta={missing ? id : undefined} open onClose={onClose} closeLabel="Back" overlay={overlay}>
      {body}
    </Inspector>
  );
}
