"use client";

// The small marks a task carries in any view: its key, status dot and tag, project and priority chips.

import type { Task } from "@/lib/tasks-client";
import { categoryOfTask } from "@dodd/tasks/derive";
import { PriorityBadge } from "@/components/ui/Badges";
import { ProjectDot } from "@/components/tasks/Pickers";
import { projectOf, type TaskMeta } from "@/lib/tasks-view";
import { StatusTag as KitTag, type TagTone } from "@/components/ui/StatusTag";

/** The key a person reads: CSA-12 when the task is in a project, else T-0042. */
export function TaskRef({ t }: { t: Task }) {
  return <span className="tk-row-id" title={t.key ? `${t.key} (file ${t.id})` : t.id}>{t.key ?? t.id}</span>;
}

export function StatusDot({ t }: { t: Task }) {
  return <span className="tk-status-dot" data-status={t.status} data-cat={categoryOfTask(t)} aria-label={t.status} />;
}

export function ProjectChip({ t, meta }: { t: Task; meta: TaskMeta }) {
  const p = projectOf(meta.projects, t.project);
  if (!p) return null;
  return (
    <span className="tk-chip" title={p.registered ? `${p.name} (${t.project})` : `${p.name}: not a project in the task settings`}>
      <ProjectDot color={p.color} />
      <span className="tk-chip-text">{p.name}</span>
    </span>
  );
}

export function PriorityChip({ t, meta }: { t: Task; meta: TaskMeta }) {
  if (!t.priority) return null;
  const i = meta.priorities.findIndex((p) => p.id === t.priority);
  const def = meta.priorities[i];
  return <PriorityBadge id={t.priority} rank={i >= 0 ? i : t.priority_rank} tone={def?.tone} label={def?.label} />;
}

const TONE: Record<string, TagTone> = { open: "todo", active: "doing", waiting: "waiting", blocked: "blocked", closed: "done" };

/** A task's status as the kit's tag (R3 StatusTag): glyph and word in its category's tone. */
export function StatusTag({ t, meta }: { t: Task; meta: TaskMeta }) {
  const label = meta.statuses.find((s) => s.id === t.status)?.label ?? t.status;
  const cat = categoryOfTask(t);
  return <KitTag tone={t.status === "dropped" ? "off" : TONE[cat] ?? "todo"}>{label}</KitTag>;
}
