// The Open agenda on Today (frame 0111): one list of the user's open tasks with
// a switch (All open, Planned today, Overdue, Blocked). Pure: a WorkPlan in,
// the rows for each view out. "All open" keeps the plan's groups (Overdue, In
// progress, Can work on, then Waiting or blocked, folded) without the task Now
// already shows; the other views are flat and include it.

import type { PlanTask, WorkPlan } from "@/lib/data/today-plan";

export type AgendaView = "all" | "planned" | "overdue" | "blocked";

export interface AgendaGroup {
  id: "overdue" | "doing" | "open" | "stuck";
  title: string;
  tasks: PlanTask[];
  /** Starts folded (Waiting or blocked). */
  folded?: boolean;
}

export interface Agenda {
  /** The task Now shows (WorkPlan.focus order: first overdue, else first started without a live session, else first pick). */
  now: PlanTask | null;
  /** The tasks Now can skip to, in order. */
  nowQueue: PlanTask[];
  views: { id: AgendaView; label: string; count: number }[];
  groups: Record<AgendaView, AgendaGroup[]>;
}

export function buildAgenda(plan: WorkPlan): Agenda {
  const nowQueue = [...plan.overdue, ...plan.doing.filter((t) => !t.live), ...plan.open];
  const now = nowQueue[0] ?? null;
  const not = (t: PlanTask) => t.id !== now?.id;
  const every = [...plan.overdue, ...plan.doing, ...plan.open, ...plan.stuck];
  const planned = every.filter((t) => t.scheduled && t.scheduled <= plan.today);
  const all: AgendaGroup[] = [
    { id: "overdue" as const, title: "Overdue", tasks: plan.overdue.filter(not) },
    { id: "doing" as const, title: "In progress", tasks: plan.doing.filter(not) },
    { id: "open" as const, title: "Can work on", tasks: plan.open.filter(not) },
    { id: "stuck" as const, title: "Waiting or blocked", tasks: plan.stuck, folded: true },
  ].filter((g) => g.tasks.length);
  return {
    now,
    nowQueue,
    views: [
      { id: "all", label: "All open", count: plan.overdue.length + plan.doing.length + plan.open.length + plan.stuck.length },
      { id: "planned", label: "Planned today", count: planned.length },
      { id: "overdue", label: "Overdue", count: plan.overdue.length },
      { id: "blocked", label: "Blocked", count: plan.stuck.length },
    ],
    groups: {
      all,
      planned: planned.length ? [{ id: "open", title: "Planned for today or earlier", tasks: planned }] : [],
      overdue: plan.overdue.length ? [{ id: "overdue", title: "Overdue", tasks: plan.overdue }] : [],
      blocked: plan.stuck.length ? [{ id: "stuck", title: "Waiting or blocked", tasks: plan.stuck }] : [],
    },
  };
}
