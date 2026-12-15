// Client side of the Tasks page's filter bar and grouping: which tasks show,
// how they are split into groups (project lanes on the board, sections in the
// list and on Today), and how a project is named and colored. Pure: no fetch.

import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import type { ProjectChoice, Task, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";
import { localDate } from "@dodd/tasks/derive";
import { SCOPE_DEFS, WORK_SCOPES, countScope, inProject, inScope, projectKeyOfChoices, storedProject, type ProjectKeyOf, type WorkScope } from "@dodd/tasks/selectors";

export type GroupBy = "none" | "project" | "status" | "priority" | "owner";
/** "" is every task; the others are the shared work scopes (@dodd/tasks/selectors), the same records every count links to. */
export type TaskScope = "" | WorkScope;

export const TASK_SCOPES: { value: TaskScope; label: string }[] = [
  { value: "", label: "Any task" },
  ...WORK_SCOPES.map((value) => ({ value, label: SCOPE_DEFS[value].label })),
];

export const GROUP_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: "none", label: "No grouping" },
  { value: "project", label: "Group by project" },
  { value: "status", label: "Group by status" },
  { value: "priority", label: "Group by priority" },
  { value: "owner", label: "Group by owner" },
];

/** What the settings say, as the views need it. */
export interface TaskMeta {
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  projects: ProjectChoice[];
  /** Chips installed packages add to tasks, by task id (lib/data/task-chips.ts). */
  chips?: Record<string, DashboardTaskChip[]>;
}

export interface TaskFilter {
  /** "" all, else a project value (a canonical key, or a label no project claims); "none" is a project like any other. */
  project: string;
  /** Only tasks with no project (?unfiled=1). */
  unfiled?: boolean;
  label: string;
  owner: string;
  q: string;
  scope?: TaskScope;
}

/** The project picker's value for "No project": not a string a project value can be (it holds a NUL). */
export const NO_PROJECT_OPTION = "\u0000unfiled";

/** `projectOf` maps a stored label to its project (projectKeyOfChoices over the page's project choices), so
 *  tasks still filed under an alias a project absorbed are listed under that project. */
export function filterTasks(tasks: Task[], f: TaskFilter, today = localDate(), projectOf: ProjectKeyOf = storedProject): Task[] {
  const needle = f.q.toLowerCase().trim();
  return tasks.filter(
    (t) =>
      (!f.scope || inScope(t, f.scope, today)) &&
      inProject(t, { project: f.project, unfiled: f.unfiled }, projectOf) &&
      (!f.label || (t.labels ?? []).includes(f.label)) &&
      (!f.owner || t.owner === f.owner) &&
      (!needle || `${t.id} ${t.key ?? ""} ${t.title} ${t.body} ${(t.labels ?? []).join(" ")}`.toLowerCase().includes(needle)),
  );
}

/** The Tasks page's list and header counts. Every date rule uses `data.today`, the workspace's date the
 *  server sent (lib/data/tasks.ts workspaceToday), never the browser's clock, so Tasks and Today agree. */
export function tasksPageView(data: { tasks: Task[]; today: string }, f: TaskFilter, projectOf: ProjectKeyOf = storedProject) {
  const today = data.today;
  const shown = filterTasks(data.tasks, f, today, projectOf);
  return {
    today,
    shown,
    open: countScope(shown, "open", today),
    overdue: countScope(shown, "overdue", today),
    ai: countScope(shown, "ready", today),
    allOpen: countScope(data.tasks, "open", today),
  };
}

export interface TaskGroup {
  /** The value a task in this group has ("" for none). */
  id: string;
  label: string;
  hint?: string;
  color?: string;
  tasks: Task[];
}

/** Split tasks into groups in the settings' order; empty groups are left out,
 *  "none" (no project, no priority) comes last. */
export function groupTasks(tasks: Task[], by: GroupBy, meta: TaskMeta): TaskGroup[] {
  if (by === "none") return [{ id: "", label: "", tasks }];
  const order: { id: string; label: string; hint?: string; color?: string }[] =
    by === "project"
      ? meta.projects.map((p) => ({ id: p.value, label: p.name, hint: p.group === "project" ? p.value : "not in the settings", color: p.color }))
      : by === "status"
        ? meta.statuses.map((s) => ({ id: s.id, label: s.label }))
        : by === "priority"
          ? meta.priorities.map((p) => ({ id: p.id, label: p.label }))
          : [
              { id: "me", label: "Me" },
              { id: "ai", label: "AI-covered" },
            ];
  const keyOf = projectKeyOfChoices(meta.projects);
  const valueOf = (t: Task) => (by === "project" ? keyOf(t.project) : by === "status" ? t.status : by === "priority" ? t.priority : t.owner) ?? "";
  const groups = new Map<string, TaskGroup>(order.map((o) => [o.id, { ...o, tasks: [] }]));
  const none: TaskGroup = { id: "", label: by === "project" ? "No project" : by === "priority" ? "No priority" : "Other", tasks: [] };
  for (const t of tasks) {
    const v = valueOf(t);
    const g = v ? groups.get(v) : undefined;
    if (g) g.tasks.push(t);
    else if (v && by === "project") groups.set(v, { id: v, label: v, hint: "not in the settings", tasks: [t] });
    else none.tasks.push(t);
  }
  return [...groups.values(), none].filter((g) => g.tasks.length);
}

/** A project value -> its display name and color ("" for none). */
export function projectOf(projects: ProjectChoice[], value: string | undefined): { name: string; color?: string; registered: boolean } | null {
  if (!value) return null;
  const p = projects.find((x) => x.value === value);
  return p ? { name: p.name, color: p.color, registered: p.group === "project" } : { name: value, registered: false };
}

/** A key for a new project from its name: the initials of its words
 *  ("Customer support automation" -> "CSA"), or the first three letters of a
 *  one-word name ("Billing" -> "BIL"), made unique with a digit. */
export function suggestKey(name: string, taken: string[]): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w[0]).join("").slice(0, 6) : (words[0] ?? "").slice(0, 3);
  base = base.replace(/^[0-9]+/, "");
  if (base.length < 2) base = (base + "PRJ").slice(0, 3);
  const used = new Set(taken.map((k) => k.toUpperCase()));
  if (!used.has(base)) return base;
  for (let n = 2; n < 100; n++) if (!used.has(`${base}${n}`)) return `${base}${n}`;
  return base;
}

export const PROJECT_COLORS = ["#22d3ee", "#a78bfa", "#f472b6", "#fb923c", "#facc15", "#4ade80", "#60a5fa", "#f87171"];
