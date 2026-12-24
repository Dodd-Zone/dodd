import "server-only";

// Task chips from installed packages (the provider's optional `taskChips`):
// up to TASK_CHIPS_MAX short chips per task, shown as text in the open task.
// Each provider is asked whenever a task is read, with the task fields it
// may match on, and must answer from its own cache. A provider that throws or
// answers badly adds nothing; without any provider there are no chips.

import type { Task } from "@dodd/tasks";
import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import { contributions } from "@/lib/data/contributions";
import { TASK_CHIPS_MAX } from "@/lib/dashboard-table";
import type { TaskChipQuery } from "@/lib/dashboard-provider";

export type TaskChips = Record<string, DashboardTaskChip[]>;

export function taskChipsFor(tasks: Task[]): TaskChips {
  const providers = Object.entries(contributions().providers)
    .filter(([, p]) => typeof p.taskChips === "function")
    .sort(([a], [b]) => a.localeCompare(b));
  if (!providers.length || !tasks.length) return {};
  const query: TaskChipQuery[] = tasks.map((t) => ({
    id: t.id, status: t.status,
    ...(t.key ? { key: t.key } : {}), ...(t.repo ? { repo: t.repo } : {}), ...(t.branch ? { branch: t.branch } : {}),
    ...(t.worktree ? { worktree: t.worktree } : {}), ...(t.pr ? { pr: t.pr } : {}),
  }));
  const out: TaskChips = {};
  for (const [, provider] of providers) {
    let answer: TaskChips;
    try {
      answer = provider.taskChips!(query);
    } catch {
      continue;
    }
    for (const [id, chips] of Object.entries(answer)) {
      const list = (out[id] ??= []);
      for (const chip of chips) if (list.length < TASK_CHIPS_MAX) list.push(chip);
    }
  }
  return out;
}
