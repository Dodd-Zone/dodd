// What the Tasks list can be searched, filtered, sorted and grouped by, over what its loader read (lib/pages/tasks.ts).
// Pure, for the server and the browser; every date is read against the workspace's day and zone that the loader sent.
// Pinned by scripts/tasks-list.selftest.ts, and for the links of the week plan by scripts/today.selftest.ts.

import { addDays, categoryOfTask, CLOSE_DAYS, compareTasks, isOpen, isReadyForAgent, isScheduledNow, type TaskCategory } from "@dodd/tasks/derive";
import { projectKeyOfChoices } from "@dodd/tasks/selectors";
import type { StatusName } from "@dodd/ui";
import type { ProjectChoice, Task, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";
import { NONE } from "@/lib/filter-params";
import { stampInZone } from "@/lib/zone-time";
import { choose, linked, order, pick, search, several, type ListFields } from "./list-spec";

export interface TasksView {
  /** Whole tasks: the search reads their notes, and the panel opens with them. */
  rows: Task[];
  /** The workspace's day and time zone, never the browser's. */
  today: string;
  timeZone: string;
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  projects: ProjectChoice[];
  labels: string[];
  /** The project a new task gets where nothing else says one. */
  defaultProject?: string;
  /** What of the task settings and the project files is not used: `text` says what that means for the page, `reason` what is wrong. */
  problems: { text: string; name: string; reason: string }[];
}

/** The mark of a status, by what it means. */
export const MARK: Record<TaskCategory, StatusName> = { open: "todo", active: "running", waiting: "waiting", blocked: "blocked", closed: "done" };

/** A priority in its row is "P1"; its name in the settings may begin with the same letters: "p1 (urgent)". */
export const priorityWords = ({ id, label }: TaskPriorityDef): string => (label.startsWith(id) ? id.toUpperCase() + label.slice(id.length) : label);

/** What a row says about the state of a task. One that is not started is overdue once its day has passed; one that waits keeps saying so. */
export function stateOf(t: Task, statuses: readonly TaskStatusDef[], today: string): { kind: StatusName; label: string } {
  const is = categoryOfTask(t);
  if (is === "open" && t.due && t.due < today) return { kind: "late", label: "Overdue" };
  return { kind: t.status === "dropped" ? "skipped" : MARK[is], label: statuses.find((s) => s.id === t.status)?.label ?? t.status };
}

/** The words of `status` that stand for several statuses. They win over a status of the settings with the same id. */
const OPEN = "open";
const CLOSED = "closed";
const CLOSED_DAYS = [7, 14, 30];

export const TASK_GROUPS = ["project", "status", "priority", "owner", "due"] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];

/** The group of the files that can't be read. No project, status or owner is known of them, so none of those counts them. */
export const UNREADABLE = "can't be read";

/** The groups by due date, in their order. NONE is a task without a date. A finished one is due no more. */
export const DUE_GROUPS: Record<string, string> = { overdue: "Overdue", week: "This week", later: "Later", [NONE]: "No date", closed: "Closed" };
const dueGroup = (t: Task, today: string) => (!isOpen(t) ? "closed" : !t.due ? NONE : t.due < today ? "overdue" : t.due <= addDays(today, CLOSE_DAYS) ? "week" : "later");

/** The group of a task: a project's key (also for a task still filed under its former name), a status or priority id, an owner, or one of DUE_GROUPS. NONE without one. */
export function groupOf(view: Pick<TasksView, "projects"> & Partial<Pick<TasksView, "today">>, by: TaskGroup): (task: Task) => string {
  if (by === "due") return (t) => (t.broken ? UNREADABLE : dueGroup(t, view.today ?? ""));
  const keyOf = projectKeyOfChoices(view.projects);
  return (t) => (t.broken ? UNREADABLE : (by === "project" ? keyOf(t.project) : t[by]) || NONE);
}

/** The groups of `tasks` by their earliest date. On the same date, and without one, they keep the place they have in `order`. */
export function groupsByDate(order: readonly string[], tasks: Task[], of: (task: Task) => string): string[] {
  const first = new Map<string, string>();
  for (const t of tasks) if (t.due && t.due < (first.get(of(t)) ?? "~")) first.set(of(t), t.due);
  const at = (id: string) => first.get(id) ?? "~";
  return [...order].sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
}

/** A closed task's day, in the workspace's zone. "" when it can't be read. */
export const closedOn = (t: Task, timeZone?: string) => {
  const at = t.done_at ?? t.updated;
  return at.includes("T") ? stampInZone(at, timeZone).slice(0, 10) : at.slice(0, 10);
};

/** The status of a task as the page shows it. One that the settings don't have counts as open everywhere, so it is with the first of those: list, board and counts agree. */
export function statusIn(statuses: readonly TaskStatusDef[]): (task: Task) => string {
  const ids = new Set(statuses.map((s) => s.id));
  const first = statuses.find((s) => s.category === "open")?.id ?? "";
  return (t) => (ids.has(t.status) ? t.status : isOpen(t) ? first : "");
}

/** A file that can't be read comes first, whatever the order: when it is due is not known. */
const ranked = (compare: (a: Task, b: Task) => number) => (a: Task, b: Task) => Number(Boolean(b.broken)) - Number(Boolean(a.broken)) || compare(a, b) || compareTasks(a, b);
const rank = (t: Task) => (t.priority ? (t.priority_rank ?? 50) : 99);

/** `board`: every status is a column there, so none is left out at first. */
export function taskFields(view: TasksView | undefined, board = false): ListFields<Task> {
  const { today = "", timeZone, statuses = [], projects = [], labels = [] } = view ?? {};
  const projectOf = groupOf({ projects }, "project");
  /** What a file that can't be read answers to a filter: nothing. */
  const known = (of: (t: Task) => string | string[]) => (t: Task) => (t.broken ? [] : of(t));
  const formerly = new Map(projects.map((p) => [p.value, p.labels ?? []]));
  const statusOf = statusIn(statuses);
  return {
    q: search("Search tasks", (t) => [t.id, t.key, t.title, t.project, projects.find((p) => p.value === projectOf(t))?.name, ...(t.labels ?? []), t.body]),
    project: choose("Project", [...projects.map((p) => p.value).filter((key) => key !== NONE), NONE], known((t) => [projectOf(t), ...(formerly.get(projectOf(t)) ?? [])]), "No project"),
    owner: pick("Owner", { me: "Me", agent: "Agent" }, known((t) => (t.owner === "ai" ? "agent" : t.owner))),
    status: several(
      "Status",
      [
        { value: OPEN, label: "Open" },
        ...statuses.filter((s) => s.id !== OPEN && s.id !== CLOSED).map((s) => ({ value: s.id, label: s.label })),
        { value: CLOSED, label: "Closed" },
      ],
      // Open as long as nobody can say otherwise: a file that can't be read is on the page as it opens.
      (t) => [isOpen(t) ? OPEN : CLOSED, ...(t.broken || t.status === OPEN || t.status === CLOSED ? [] : [statusOf(t)])],
      board ? "" : OPEN,
    ),
    due: linked("Due", { overdue: "overdue", today: "today", week: "this week", none: "no date" }, known((t) => {
      if (!isOpen(t)) return [];
      if (!t.due) return NONE;
      if (t.due < today) return "overdue";
      return [...(t.due === today ? ["today"] : []), ...(t.due <= addDays(today, CLOSE_DAYS) ? ["week"] : [])];
    })),
    closed: linked("Closed", Object.fromEntries(CLOSED_DAYS.map((n) => [`${n}d`, `last ${n} days`])), (t) =>
      isOpen(t) ? [] : CLOSED_DAYS.filter((n) => closedOn(t, timeZone) > addDays(today, -n)).map((n) => `${n}d`)),
    label: linked("Label", Object.fromEntries(labels.map((l) => [l, l])), (t) => t.labels ?? []),
    only: linked("Only", { ready: "ready for an agent", planned: "planned for today or earlier" }, (t) => [
      ...(isReadyForAgent(t, today) ? ["ready"] : []), ...(isScheduledNow(t, today) ? ["planned"] : []),
    ]),
    sort: order({
      due: ["Due date", compareTasks],
      priority: ["Priority", ranked((a, b) => rank(a) - rank(b))],
      updated: ["Last changed", ranked((a, b) => b.updated.localeCompare(a.updated))],
      created: ["Newest", ranked((a, b) => b.created.localeCompare(a.created))],
      title: ["Title", ranked((a, b) => a.title.localeCompare(b.title))],
    }, "due"),
  };
}
