"use client";

// The Tasks page's Week view. Removed with WeekPlan.tsx.

import { useMemo, type ComponentProps } from "react";
import { WeekPlan, weekPlanOf } from "@/components/tasks/WeekPlan";
import type { ProjectChoice, Task, TaskPriorityDef } from "@/lib/tasks-client";

type WeekViewProps = Omit<ComponentProps<typeof WeekPlan>, "plan"> & { tasks: Task[]; today: string; projects: ProjectChoice[]; priorities: TaskPriorityDef[] };

export function WeekView({ tasks, today, projects, priorities, ...plan }: WeekViewProps) {
  // The weekly plan is the same plan Today summarises, over the tasks the filters let through.
  const week = useMemo(() => weekPlanOf(tasks, today, projects, priorities), [tasks, today, projects, priorities]);
  return <WeekPlan plan={week} {...plan} />;
}
