"use client";

// One card of the board.

import type { Task } from "@/lib/tasks-client";
import { categoryOfTask, checklistOf, isOpen, isReadyForAgent } from "@dodd/tasks/derive";
import { DueBadge } from "@/components/ui/Badges";
import { PriorityChip, ProjectChip, TaskRef } from "@/components/tasks/marks/TaskMarks";
import type { Open } from "@/components/tasks/view-props";
import type { TaskMeta } from "@/lib/tasks-view";

/** The drag's data type. */
export const DRAG = "application/x-dodd-task";

/** A board card's last line (frame 0152): who, checklist progress, due; the project only when the lanes are not projects. */
function CardFoot({ t, today, meta, hideProject }: { t: Task; today: string; meta: TaskMeta; hideProject?: boolean }) {
  const cl = checklistOf(t.body);
  return (
    <div className="tk-card-foot">
      {hideProject ? null : <ProjectChip t={t} meta={meta} />}
      <span className="tk-meta-item" data-tone={t.owner === "ai" ? "accent" : undefined}>{t.owner === "ai" ? "AI" : "Me"}</span>
      {cl.total ? <span className="tk-meta-item" title={`Checklist ${cl.done} of ${cl.total}`}>{cl.done}/{cl.total}</span> : null}
      {categoryOfTask(t) === "waiting" && t.waiting_on ? <span className="tk-meta-item">on {t.waiting_on}</span> : null}
      {(t.labels ?? []).slice(0, 2).map((l) => (
        <span key={l} className="tk-chip tk-label">#{l}</span>
      ))}
      <span className="tk-spacer" />
      <DueBadge due={isOpen(t) ? t.due : undefined} today={today} compact />
    </div>
  );
}

/** A card: draggable to another column or lane, unless it is an agent's, which only agents change; its title opens the task. */
export function BoardCard({ t, today, meta, selected, onOpen, hideProject }: { t: Task; today: string; meta: TaskMeta; selected: string | null; onOpen: Open; hideProject?: boolean }) {
  return (
    <div
      className="tk-card"
      data-ai={t.owner === "ai" ? "true" : undefined}
      draggable={t.owner !== "ai"}
      data-selected={selected === t.id ? "true" : undefined}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, t.id);
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      <div className="tk-card-top">
        <TaskRef t={t} />
        <span className="sr-only">{t.owner === "ai" ? (isReadyForAgent(t) ? "an agent can take it" : "AI-covered") : "yours"}</span>
        <span className="tk-card-prio"><PriorityChip t={t} meta={meta} /></span>
      </div>
      <button type="button" className="tk-card-open" onClick={() => onOpen(t.id)}>
        <span className="tk-card-title">{t.title}</span>
      </button>
      <CardFoot t={t} today={today} meta={meta} hideProject={hideProject} />
    </div>
  );
}
