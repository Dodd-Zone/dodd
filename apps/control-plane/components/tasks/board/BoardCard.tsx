"use client";

// One card of the board.

import type { Task } from "@/lib/tasks-client";
import { categoryOfTask, checklistOf, isOpen } from "@dodd/tasks/derive";
import { DueBadge } from "@/components/ui/Badges";
import { ProjectChip } from "@/components/tasks/marks/TaskMarks";
import type { TaskMeta } from "@/lib/tasks-view";

/** A board card's last line (frame 0152): who, checklist progress, due; the project only when the lanes are not projects. */
export function CardFoot({ t, today, meta, hideProject }: { t: Task; today: string; meta: TaskMeta; hideProject?: boolean }) {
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
