"use client";

// The frame around one task: the register's inspector pane, or the page's Inspector (Today, a roadmap,
// and the other Tasks views).

import type { ReactNode } from "react";
import { categoryOfTask } from "@dodd/tasks/derive";
import { Inspector } from "@/components/ui/Inspector";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { StatusTag, type TagTone } from "@/components/ui/StatusTag";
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
