"use client";

// The Today view's rows and sections. Removed with the Today view.

import { useState } from "react";
import type { Task } from "@/lib/tasks-client";
import { categoryOfTask, checklistOf, isOpen, isReadyForAgent } from "@dodd/tasks/derive";
import { Icon } from "@/components/ui/Icon";
import { DueBadge } from "@/components/ui/Badges";
import { ProjectDot } from "@/components/tasks/Pickers";
import { TaskChips } from "@/components/tasks/TaskChips";
import { StatusTag, TaskRef } from "@/components/tasks/marks/TaskMarks";
import type { Open } from "@/components/tasks/view-props";
import { projectOf, type TaskGroup, type TaskMeta } from "@/lib/tasks-view";

/** A register row's facts line (frame 0153): project · priority · who · due, then labels and pack chips. It wraps; it never widens the row. */
function Meta({ t, today, meta, hideProject }: { t: Task; today: string; meta: TaskMeta; hideProject?: boolean }) {
  const p = hideProject ? null : projectOf(meta.projects, t.project);
  const prio = t.priority ? meta.priorities.find((x) => x.id === t.priority) : undefined;
  return (
    <span className="tk-meta">
      {p ? <span className="tk-meta-item" title={p.registered ? `${p.name} (${t.project})` : `${p.name}: not a project in the task settings`}><ProjectDot color={p.color} /><span className="tk-chip-text">{p.name}</span></span> : null}
      {t.priority ? <span className="tk-meta-item" data-tone={prio?.tone && prio.tone !== "none" ? prio.tone : undefined} title={prio?.label ?? `Priority ${t.priority}`}>{t.priority.toUpperCase()}</span> : null}
      <span className="tk-meta-item" data-tone={t.owner === "ai" ? "accent" : undefined} title={t.owner === "ai" ? (isReadyForAgent(t) ? "AI-covered: an agent can take it" : "AI-covered") : "Yours"}>{t.owner === "ai" ? (isReadyForAgent(t) ? "AI · ready" : "AI") : "Me"}</span>
      {categoryOfTask(t) === "waiting" && t.waiting_on ? <span className="tk-meta-item">waiting on {t.waiting_on}</span> : null}
      <DueBadge due={isOpen(t) ? t.due : undefined} today={today} scheduled={isOpen(t) ? t.scheduled : undefined} compact />
      {(t.labels ?? []).slice(0, 3).map((l) => (
        <span key={l} className="tk-chip tk-label">#{l}</span>
      ))}
      <TaskChips chips={meta.chips?.[t.id]} />
    </span>
  );
}

/** A register row (frames 0153, 0117): key and status tag, checklist progress on the right; the title; the facts line.
 *  The same three lines at every width, so nothing runs past the list (B24). */
function Row({ t, today, onOpen, selected, meta, hideProject }: { t: Task; today: string; onOpen: Open; selected: boolean; meta: TaskMeta; hideProject?: boolean }) {
  const cl = checklistOf(t.body);
  return (
    <button type="button" className="tk-row" data-selected={selected ? "true" : undefined} data-status={t.status} data-cat={categoryOfTask(t)} aria-current={selected ? "true" : undefined} onClick={() => onOpen(t.id)}>
      <span className="tk-row-head">
        <TaskRef t={t} />
        <StatusTag t={t} meta={meta} />
      </span>
      {cl.total ? <span className="tk-row-steps" title={`Checklist ${cl.done} of ${cl.total}`}>{cl.done}/{cl.total}</span> : null}
      <span className="tk-row-title">{t.title}</span>
      <Meta t={t} today={today} meta={meta} hideProject={hideProject} />
    </button>
  );
}

export function Group({ title, tone, tasks, today, onOpen, selected, meta, hideProject, empty, collapsed = false }: {
  title: string;
  tone?: "danger" | "warn" | "accent";
  tasks: Task[];
  today: string;
  onOpen: Open;
  selected: string | null;
  meta: TaskMeta;
  hideProject?: boolean;
  empty?: string;
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(!collapsed);
  if (!tasks.length && !empty) return null;
  return (
    <section className="tk-group" data-tone={tone}>
      <button type="button" className="tk-group-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{title}</span>
        <span className="tk-count">{tasks.length}</span>
      </button>
      {open ? (
        tasks.length ? (
          <div className="tk-rows">
            {tasks.map((t) => (
              <Row key={t.id} t={t} today={today} onOpen={onOpen} selected={selected === t.id} meta={meta} hideProject={hideProject} />
            ))}
          </div>
        ) : (
          <p className="tk-empty">{empty}</p>
        )
      ) : null}
    </section>
  );
}

/** A group's heading (a project, a status, a priority, an owner) above its tasks. */
export function GroupSection({ g, children, count }: { g: TaskGroup; children: React.ReactNode; count: number }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="tk-gsec" style={g.color ? ({ "--tk-lane": g.color } as React.CSSProperties) : undefined}>
      <button type="button" className="tk-gsec-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="chevron" size={14} />
        {g.color ? <ProjectDot color={g.color} /> : null}
        <span className="tk-gsec-title">{g.label}</span>
        {g.hint ? <span className="tk-dim">{g.hint}</span> : null}
        <span className="tk-count">{count}</span>
      </button>
      {open ? <div className="tk-gsec-body">{children}</div> : null}
    </section>
  );
}
