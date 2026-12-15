// The Open agenda on Today (frame 0111): one list of the user's open tasks with
// a switch (All open, Planned today, Overdue, Waiting or blocked). Pure: a
// WorkPlan in, the rows for each view out. "All open" keeps the plan's groups
// (Overdue, In progress, Can work on, then Waiting or blocked, folded) without
// the task Now already shows; the other views are flat and include it.
//
// Every count is the number of records its name says, never the length of a
// cut list: All open is the Tasks page's open count; Planned today is every
// planned task (WorkPlan.planned, not the top picks); the combined filter says
// it is combined and splits into the Board's Waiting and Blocked. Where All
// open shows fewer rows than its count, `omitted` says how many and why.

import { scopeHref } from "@dodd/tasks/selectors";
import type { PlanTask, WorkPlan } from "@/lib/data/today-plan";

export type AgendaView = "all" | "planned" | "overdue" | "blocked";

export interface AgendaGroup {
  id: "overdue" | "doing" | "open" | "stuck";
  title: string;
  tasks: PlanTask[];
  /** Starts folded (Waiting or blocked). */
  folded?: boolean;
  /** Shown after the count: the split ("2 waiting · 0 blocked") or the cut ("top 5 of 8"). */
  detail?: string;
}

export interface Agenda {
  /** The task Now shows (WorkPlan.focus order: first overdue, else first started without a live session, else first pick). */
  now: PlanTask | null;
  /** The tasks Now can skip to, in order. */
  nowQueue: PlanTask[];
  views: { id: AgendaView; label: string; count: number }[];
  groups: Record<AgendaView, AgendaGroup[]>;
  /** Open tasks All open counts but does not list (Now included in the listed ones), and why; null when none. */
  omitted: { count: number; text: string; href: string } | null;
}

export function buildAgenda(plan: WorkPlan): Agenda {
  const nowQueue = [...plan.overdue, ...plan.doing.filter((t) => !t.live), ...plan.open];
  const now = nowQueue[0] ?? null;
  const not = (t: PlanTask) => t.id !== now?.id;
  const waiting = plan.stuck.filter((t) => t.bucket === "waiting").length;
  const blocked = plan.stuck.filter((t) => t.bucket === "blocked").length;
  const split = `${waiting} waiting · ${blocked} blocked`;
  const capped = plan.openCandidates > plan.open.length;
  const all: AgendaGroup[] = [
    { id: "overdue" as const, title: "Overdue", tasks: plan.overdue.filter(not) },
    { id: "doing" as const, title: "In progress", tasks: plan.doing.filter(not) },
    { id: "open" as const, title: "Can work on", tasks: plan.open.filter(not), ...(capped ? { detail: `top ${plan.open.length} of ${plan.openCandidates}${plan.open.some((t) => t.id === now?.id) ? ", 1 shown as Now" : ""}` } : {}) },
    { id: "stuck" as const, title: "Waiting or blocked", tasks: plan.stuck, folded: true, detail: split },
  ].filter((g) => g.tasks.length);
  const listed = plan.overdue.length + plan.doing.length + plan.open.length + plan.stuck.length;
  const missing = plan.openTotal - listed;
  const cut = plan.openCandidates - plan.open.length;
  const why = [
    cut ? `${cut} more you can work on beyond the top ${plan.open.length}` : "",
    missing - cut ? `${missing - cut} ready for an agent or planned for a later day` : "",
  ].filter(Boolean);
  return {
    now,
    nowQueue,
    views: [
      { id: "all", label: "All open", count: plan.openTotal },
      { id: "planned", label: "Planned today", count: plan.planned.length },
      { id: "overdue", label: "Overdue", count: plan.overdue.length },
      { id: "blocked", label: "Waiting or blocked", count: plan.stuck.length },
    ],
    groups: {
      all,
      planned: plan.planned.length ? [{ id: "open", title: "Planned for today or earlier", tasks: plan.planned }] : [],
      overdue: plan.overdue.length ? [{ id: "overdue", title: "Overdue", tasks: plan.overdue }] : [],
      blocked: plan.stuck.length ? [{ id: "stuck", title: "Waiting or blocked", tasks: plan.stuck, detail: split }] : [],
    },
    omitted: missing > 0 ? { count: missing, text: `Showing ${listed} of ${plan.openTotal} open tasks. Not listed here: ${why.join(", and ")}.`, href: scopeHref("open") } : null,
  };
}
