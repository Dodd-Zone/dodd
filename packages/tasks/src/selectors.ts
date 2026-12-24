// The one place that says which tasks a displayed work count stands for. Each
// scope is a self-contained rule over one task and today's date: it never
// depends on what another list already took, so the number a surface shows, the
// list its link opens (/tasks?scope=<id>), the brief's group and the MCP
// task_list `scope` are the same records.
//
// Pure, like derive.ts: no file system, no YAML, so the Tasks and Today client
// components can import it as "@dodd/tasks/selectors".
//
// Two scopes look alike on purpose and stay apart, because the dashboard has
// always shown both with their own label: `overdue` counts every open task past
// its deadline, `overdue-workable` leaves out the waiting and blocked ones (the
// counts of work to do).

import type { Decision } from "./decisions.ts";
import type { Task } from "./schema.ts";
import { CLOSE_DAYS, addDays, categoryOfTask, isDueToday, isOpen, isOverdue, isReadyForAgent, isScheduledNow, localDate } from "./derive.ts";

/** The fields a scope reads (a stored task has them all). */
export type WorkTask = Pick<Task, "status" | "owner" | "due" | "scheduled" | "priority" | "updated" | "body"> & Partial<Pick<Task, "category" | "priority_rank" | "project">>;

export const WORK_SCOPES = [
  "open",
  "overdue",
  "overdue-workable",
  "due-today",
  "due-week",
  "in-progress",
  "waiting",
  "blocked",
  "planned",
  "ready",
  "overdue-ready",
] as const;
export type WorkScope = (typeof WORK_SCOPES)[number];

export function isWorkScope(v: unknown): v is WorkScope {
  return typeof v === "string" && (WORK_SCOPES as readonly string[]).includes(v);
}

interface ScopeDef {
  /** What the count is called: the menu entry, and the words next to a number. */
  label: string;
  test: (t: WorkTask, today: string) => boolean;
}

const cat = (t: WorkTask) => categoryOfTask(t);

export const SCOPE_DEFS: Record<WorkScope, ScopeDef> = {
  open: { label: "Open tasks", test: (t) => isOpen(t) },
  overdue: { label: "Overdue, including waiting or blocked", test: (t, today) => isOverdue(t, today) },
  "overdue-workable": { label: "Overdue, excluding waiting or blocked", test: (t, today) => isOverdue(t, today) && cat(t) !== "waiting" && cat(t) !== "blocked" },
  "due-today": { label: "Due today", test: (t, today) => isDueToday(t, today) },
  "due-week": {
    label: "Due this week, excluding waiting or blocked",
    test: (t, today) => isOpen(t) && cat(t) !== "waiting" && cat(t) !== "blocked" && Boolean(t.due) && (t.due as string) >= today && (t.due as string) <= addDays(today, CLOSE_DAYS),
  },
  "in-progress": { label: "In progress, including late", test: (t) => cat(t) === "active" },
  waiting: { label: "Waiting on someone", test: (t) => cat(t) === "waiting" },
  blocked: { label: "Blocked", test: (t) => cat(t) === "blocked" },
  // Any open task, started, waiting or blocked included: Today, the brief and /tasks?scope=planned list the same records.
  planned: { label: "Planned for today or earlier", test: (t, today) => isScheduledNow(t, today) },
  ready: { label: "Ready for an agent", test: (t, today) => isOpen(t) && isReadyForAgent(t, today) },
  "overdue-ready": { label: "Overdue and ready for an agent", test: (t, today) => isOverdue(t, today) && isReadyForAgent(t, today) },
};

export function inScope(t: WorkTask, scope: WorkScope, today = localDate()): boolean {
  return SCOPE_DEFS[scope].test(t, today);
}

export function selectScope<T extends WorkTask>(tasks: readonly T[], scope: WorkScope, today = localDate()): T[] {
  return tasks.filter((t) => inScope(t, scope, today));
}

export function countScope(tasks: readonly WorkTask[], scope: WorkScope, today = localDate()): number {
  let n = 0;
  for (const t of tasks) if (inScope(t, scope, today)) n += 1;
  return n;
}

/** The Tasks list that shows exactly the records a scope's count stands for. `unfiled` is the tasks with
 *  no project: its own parameter (UNFILED_PARAM=1), so it can never be confused with a project label. */
export function scopeHref(scope: WorkScope, filter: { project?: string | null; unfiled?: boolean; owner?: string } = {}): string {
  const q = new URLSearchParams({ view: "list", scope });
  if (filter.unfiled) q.set(UNFILED_PARAM, "1");
  else if (filter.project) q.set("project", filter.project);
  if (filter.owner) q.set("owner", filter.owner);
  return `/tasks?${q.toString()}`;
}

/** The Tasks URL parameter (and MCP task_list argument) for tasks with no project. Any value of `project`,
 *  "none" included, is a project label. */
export const UNFILED_PARAM = "unfiled";

/** A stored project label -> the project it counts under, or null for no project. The server builds it from
 *  the settings (settings.ts projectResolver: aliases to their canonical key); without one, a label counts
 *  as itself. */
export type ProjectKeyOf = (stored: string | null | undefined) => string | null;

export const storedProject: ProjectKeyOf = (stored) => stored?.trim() || null;

/** The same mapping in a browser, from the server's project choices (projects.ts projectChoices): each
 *  choice lists the other stored labels that count under it. */
export function projectKeyOfChoices(choices: readonly { value: string; labels?: string[] }[]): ProjectKeyOf {
  const byLabel = new Map<string, string>();
  for (const c of choices) for (const l of c.labels ?? []) byLabel.set(l, c.value);
  return (stored) => {
    const v = stored?.trim();
    return v ? byLabel.get(v) ?? v : null;
  };
}

/** Tasks per project in a scope, most first. `project` is the canonical key (projectOf), or null for the
 *  tasks with no project, which always come last. Its link is scopeHref(scope, { project }) or
 *  scopeHref(scope, { unfiled: true }). */
export function projectCounts(tasks: readonly WorkTask[], scope: WorkScope = "open", today = localDate(), projectOf: ProjectKeyOf = storedProject): { project: string | null; count: number }[] {
  const n = new Map<string | null, number>();
  for (const t of tasks) {
    if (!inScope(t, scope, today)) continue;
    const key = projectOf(t.project);
    n.set(key, (n.get(key) ?? 0) + 1);
  }
  return [...n.entries()]
    .map(([project, count]) => ({ project, count }))
    .sort((a, b) => Number(a.project === null) - Number(b.project === null) || b.count - a.count || (a.project ?? "").localeCompare(b.project ?? ""));
}

/** Whether a task matches a project filter: `project` names a project by its canonical key (or a label no
 *  project claims), `unfiled` the tasks with no project. */
export function inProject(t: Pick<WorkTask, "project">, filter: { project?: string | null; unfiled?: boolean }, projectOf: ProjectKeyOf = storedProject): boolean {
  if (filter.unfiled) return projectOf(t.project) === null;
  if (!filter.project) return true;
  return projectOf(t.project) === (projectOf(filter.project) ?? filter.project);
}

/** Every displayed count at once, each from its scope. */
export interface WorkCounts {
  open: number;
  overdue: number;
  overdueWorkable: number;
  dueToday: number;
  dueWeek: number;
  inProgress: number;
  waiting: number;
  blocked: number;
  planned: number;
  ready: number;
  byProject: { project: string | null; count: number }[];
}

export function workCounts(tasks: readonly WorkTask[], today = localDate(), projectOf: ProjectKeyOf = storedProject): WorkCounts {
  return {
    open: countScope(tasks, "open", today),
    overdue: countScope(tasks, "overdue", today),
    overdueWorkable: countScope(tasks, "overdue-workable", today),
    dueToday: countScope(tasks, "due-today", today),
    dueWeek: countScope(tasks, "due-week", today),
    inProgress: countScope(tasks, "in-progress", today),
    waiting: countScope(tasks, "waiting", today),
    blocked: countScope(tasks, "blocked", today),
    planned: countScope(tasks, "planned", today),
    ready: countScope(tasks, "ready", today),
    byProject: projectCounts(tasks, "open", today, projectOf),
  };
}

/** A question still waiting for the user: the records behind "questions waiting". */
export function isOpenQuestion(d: Pick<Decision, "answer">): boolean {
  return !d.answer;
}

export function selectOpenQuestions<T extends Pick<Decision, "answer">>(decisions: readonly T[]): T[] {
  return decisions.filter(isOpenQuestion);
}
