// The work plan: which of the user's own tasks to work on, in order, and the week
// strip above it. Pure: tasks in, a plain serialisable plan out (it crosses to the
// client component). liveByTask is also what the ties go by (lib/ties.ts).
//
// Order (compareFocus in @dodd/tasks/derive): the deadline first, the plan
// second. A deadline within CLOSE_DAYS (or past) is close and sorts by due date;
// then tasks planned for today or earlier, by planned day; then the rest by
// planned day, then due date. Ties by priority.
//
// Lists, each task once: Overdue; In progress (started, not late); Can work on
// (open, nothing close). The numbers in the headline do not follow that split: each
// is a shared scope (@dodd/tasks/selectors) with its own link into Tasks, so it
// counts the same records Tasks and the brief count under the same name. Waiting and blocked tasks leave the plan. A task with a
// live Claude session on it (presence) is marked live wherever it sits, and the
// Now row lists those sessions.
//
// The week strip places a task by its deadline when the deadline is close, else
// by its planned day inside the window (marked "planned"), else it counts under
// Later. Days with nothing on them are left out; Today always shows.

import { trimTrailingSlashes } from "@dodd/core-lib/trim-text";
import type { Task } from "@dodd/tasks";
import { addDays, categoryOfTask, checklistOf, CLOSE_DAYS, compareFocus, daysBetween, focusStep, isOpen, isReadyForAgent } from "@dodd/tasks/derive";
import { countScope, inScope, scopeHref, type WorkScope } from "@dodd/tasks/selectors";
import type { AttentionAction } from "@/lib/attention-actions";

export type PlanBucket = "overdue" | "doing" | "soon" | "open" | "agent" | "waiting" | "blocked";

/** Something true about a task right now, shown on its row. */
export type PlanSignal =
  /** A question waits about this task (e.g. "PR merged, mark done?"); its answers
   *  are the same buttons Needs you shows (lib/data/attention.ts). */
  | { kind: "question"; text: string; actions: AttentionAction[] }
  | { kind: "agent"; text: string };

export interface PlanTask {
  id: string;
  /** What a person reads: CSA-12, else T-0042. */
  ref: string;
  title: string;
  bucket: PlanBucket;
  status: string;
  /** The task's updated stamp: row actions PATCH with it (ifUpdated). */
  updated: string;
  /** Its status is in the active category (started), whichever list it sits in. */
  started: boolean;
  priority?: string;
  /** Place of the priority in the task settings (0 = highest), and its tone. */
  priorityRank?: number;
  priorityTone?: string;
  project?: { name: string; color?: string };
  due?: string;
  scheduled?: string;
  /** Whole days past the due date (0 when not late). */
  daysLate: number;
  estimate?: string;
  checklist?: { done: number; total: number };
  waitingOn?: string;
  owner: "me" | "ai";
  /** A Claude session working on it now (presence), and the branch it is on. */
  live?: { session: string; branch?: string };
  signal?: PlanSignal;
  /** 1 close deadline, 2 planned for now, 3 the rest (focusStep). */
  step: 1 | 2 | 3;
}

export interface HorizonDay {
  date: string;
  /** "Today", "Fri 13". */
  label: string;
  today: boolean;
  /** Ranked; the client shows the first few and a "+N more". */
  tasks: PlanTask[];
  /** Ids of the tasks placed here by their planned day rather than their deadline. */
  planned: string[];
}

export interface Horizon {
  overdue: PlanTask[];
  days: HorizonDay[];
  /** Dated tasks after the window. */
  later: PlanTask[];
  windowEnd: string;
}

export interface WorkPlan {
  overdue: PlanTask[];
  doing: PlanTask[];
  /** Open, nothing late or started; the top picks (the rest are on Tasks). */
  open: PlanTask[];
  /** How many tasks the picks above were chosen from (open.length when nothing was cut). */
  openCandidates: number;
  /** The `planned` scope (the brief's and Tasks' count): every open task planned for today or earlier, whatever list it sits in; never cut. */
  planned: PlanTask[];
  /** The first tasks of the `ready` scope (ready for an agent), most urgent first: the same set as readyTotal
   *  and links.ready, whichever bucket of the plan a task is shown in. */
  agent: PlanTask[];
  /** Every task in the `ready` scope. */
  readyTotal: number;
  stuck: PlanTask[];
  /** Tasks with a live Claude session, in plan order. */
  live: PlanTask[];
  /** Actionable deadlines from today through the horizon end, including started and agent-ready tasks (scope due-week). */
  dueThisWeek: PlanTask[];
  /** Every started task, late ones included (scope in-progress); "doing" above leaves the late ones to Overdue. */
  inProgress: PlanTask[];
  /** The Tasks list that opens the records behind each headline count. */
  links: Record<"overdue" | "inProgress" | "dueThisWeek" | "ready", string>;
  /** The task to start with: the first overdue, else the first started, else the first pick. */
  focus: PlanTask | null;
  horizon: Horizon;
  /** Counts for the headline. */
  load: { overdue: number; doing: number; live: number; soon: number; questions: number };
  /** Open tasks in total: the `open` scope, the count the Tasks page shows. */
  openTotal: number;
  today: string;
}

export interface PlanContext {
  /** Live sessions by task id (presence, state working). */
  live?: Map<string, { session: string; branch?: string }>;
  /** Open questions asked by a task, by task id, with their answer buttons. */
  questions?: Map<string, { question: string; actions: AttentionAction[] }>;
  /** Priorities in settings order, for rank and tone. */
  priorities?: { id: string; label?: string; tone?: string }[];
  openLimit?: number;
}

/** A presence record, as much of it as the live match needs (@dodd/core-lib/presence). */
export interface PresenceLike {
  session: string;
  state: string;
  task?: string;
  branch?: string | null;
  worktree?: string | null;
  targets?: { worktree: string; branch: string | null }[];
}

const normPath = (p?: string | null) => trimTrailingSlashes((p ?? "").replace(/\\/g, "/")).toLowerCase();

/** Which open tasks a Claude session is working on now. A session names its task
 *  only when it set one (presence_set); most do not. So a working record matches,
 *  in order: its own `task`; a task whose `worker.session` is that session; a task
 *  whose `worktree` is the record's worktree or one it pushed from (`targets`).
 *  Only "working" counts (active in the last 10 minutes): an idle session is not live. */
export function liveByTask(presence: PresenceLike[], tasks: Task[]): Map<string, { session: string; branch?: string }> {
  const out = new Map<string, { session: string; branch?: string }>();
  const open = tasks.filter(isOpen);
  for (const p of presence) {
    if (p.state !== "working") continue;
    const wts = [p.worktree, ...(p.targets ?? []).map((t) => t.worktree)].map(normPath).filter(Boolean);
    const t =
      (p.task ? open.find((x) => x.id === p.task) : undefined) ??
      open.find((x) => x.worker?.session === p.session) ??
      (wts.length ? open.find((x) => x.worktree && wts.includes(normPath(x.worktree))) : undefined);
    if (!t || out.has(t.id)) continue;
    const target = (p.targets ?? []).find((x) => t.worktree && normPath(x.worktree) === normPath(t.worktree));
    out.set(t.id, { session: p.session, branch: t.branch ?? target?.branch ?? (p.branch && p.branch !== "main" ? p.branch : undefined) });
  }
  return out;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayLabel = (iso: string, today: string) => (iso === today ? "Today" : `${DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${Number(iso.slice(8, 10))}`);

export function buildWorkPlan(tasks: Task[], today: string, projects: { value: string; name: string; color?: string; labels?: string[] }[], ctx: PlanContext = {}): WorkPlan {
  const cmp = (a: Task, b: Task) => compareFocus(a, b, today);
  const open = tasks.filter(isOpen).sort(cmp);
  // A task filed under an alias shows its project (projectChoices lists the labels a project absorbed).
  const proj = new Map(projects.flatMap((p) => [p.value, ...(p.labels ?? [])].map((v) => [v, p] as const)));
  const prio = ctx.priorities ?? [];
  const windowEnd = addDays(today, CLOSE_DAYS);

  const view = (t: Task, bucket: PlanBucket): PlanTask => {
    const p = t.project ? proj.get(t.project) : undefined;
    const cl = checklistOf(t.body);
    const pi = t.priority ? prio.findIndex((x) => x.id === t.priority) : -1;
    const q = ctx.questions?.get(t.id);
    const live = ctx.live?.get(t.id);
    return {
      id: t.id,
      ref: t.key ?? t.id,
      title: t.title,
      bucket,
      status: t.status,
      updated: t.updated,
      started: categoryOfTask(t) === "active",
      priority: t.priority,
      priorityRank: pi >= 0 ? pi : t.priority_rank,
      priorityTone: pi >= 0 ? prio[pi].tone : undefined,
      project: t.project ? { name: p?.name ?? t.project, color: p?.color } : undefined,
      due: t.due,
      scheduled: t.scheduled,
      daysLate: t.due && t.due < today ? daysBetween(t.due, today) : 0,
      estimate: t.estimate,
      checklist: cl.total ? cl : undefined,
      waitingOn: t.waiting_on,
      owner: t.owner === "ai" ? "ai" : "me",
      live,
      signal: q ? { kind: "question", text: q.question, actions: q.actions } : t.owner === "ai" && bucket === "doing" ? { kind: "agent", text: "Owned by an agent" } : undefined,
      step: focusStep(t, today),
    };
  };

  const taken = new Set<string>();
  const take = (pred: (t: Task) => boolean) => {
    const out = open.filter((t) => !taken.has(t.id) && pred(t));
    out.forEach((t) => taken.add(t.id));
    return out;
  };
  const cat = categoryOfTask;
  // Not work you can do today, even when overdue: they leave the plan. The same scopes the Board's columns
  // and Tasks count, so the plan's "blocked" is the Board's.
  const blocked = take((t) => inScope(t, "blocked", today));
  const waiting = take((t) => inScope(t, "waiting", today));
  const overdue = take((t) => inScope(t, "overdue-workable", today));
  const doing = take((t) => cat(t) === "active" || ctx.live?.has(t.id) === true);
  // An agent's work, not the owner's: shown as ready for an agent, or on its planned day when that is still to come.
  take((t) => isReadyForAgent(t, t.scheduled ?? today));
  // The ready list is its own scope, not this bucket: a ready task that is overdue or started is still ready.
  const readyAll = open.filter((t) => inScope(t, "ready", today));
  const rest = take((t) => cat(t) === "open" && (!t.scheduled || t.scheduled <= today || focusStep(t, today) === 1));

  const ov = overdue.map((t) => view(t, "overdue"));
  const dg = doing.map((t) => view(t, "doing"));
  const op = rest.map((t) => view(t, focusStep(t, today) === 1 ? "soon" : "open"));
  const all = [...ov, ...dg, ...op];
  const plannedTasks = new Map(all.map((t) => [t.id, t]));

  // ---- week strip ----
  const byDay = new Map<string, { tasks: PlanTask[]; planned: string[] }>([[today, { tasks: [], planned: [] }]]);
  const later: PlanTask[] = [];
  const dueThisWeek: PlanTask[] = [];
  for (const t of open) {
    if (cat(t) === "waiting" || cat(t) === "blocked") continue;
    if (t.due && t.due < today) continue; // the overdue pile
    let date: string | null = null;
    let planned = false;
    if (t.due && t.due <= windowEnd) date = t.due;
    else if (t.scheduled && t.scheduled <= windowEnd) {
      date = t.scheduled < today ? today : t.scheduled;
      planned = true;
    }
    if (!t.due && !t.scheduled) continue; // no dates: Can work on, not the strip
    // Agent work shows as such on its planned day, also before that day comes.
    const v = plannedTasks.get(t.id) ?? view(t, isReadyForAgent(t, t.scheduled ?? today) ? "agent" : "open");
    if (!date) {
      later.push(v);
      continue;
    }
    if (inScope(t, "due-week", today)) dueThisWeek.push(v);
    const d = byDay.get(date) ?? { tasks: [], planned: [] };
    d.tasks.push(v);
    if (planned) d.planned.push(t.id);
    byDay.set(date, d);
  }
  const days: HorizonDay[] = [...byDay.entries()]
    .filter(([date, d]) => d.tasks.length || date === today)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, d]) => ({ date, label: dayLabel(date, today), today: date === today, tasks: d.tasks, planned: d.planned }));

  const live = all.filter((t) => t.live);
  const inProgress = open.filter((t) => inScope(t, "in-progress", today)).map((t) => plannedTasks.get(t.id) ?? view(t, "doing"));
  const scopeLink = (scope: WorkScope) => scopeHref(scope);
  const limit = ctx.openLimit ?? 5;
  const stuck = [...blocked.map((t) => view(t, "blocked")), ...waiting.map((t) => view(t, "waiting"))];
  const stuckById = new Map(stuck.map((t) => [t.id, t]));
  // From every open task, before the picks are cut to `limit`: a sixth planned task is still planned.
  const planned = open.filter((t) => inScope(t, "planned", today)).map((t) => plannedTasks.get(t.id) ?? stuckById.get(t.id) ?? view(t, isReadyForAgent(t, today) ? "agent" : "open"));
  return {
    overdue: ov,
    doing: dg,
    open: op.slice(0, limit),
    openCandidates: op.length,
    planned,
    agent: readyAll.slice(0, limit).map((t) => plannedTasks.get(t.id) ?? view(t, "agent")),
    readyTotal: readyAll.length,
    stuck,
    live,
    dueThisWeek,
    inProgress,
    links: { overdue: scopeLink("overdue-workable"), inProgress: scopeLink("in-progress"), dueThisWeek: scopeLink("due-week"), ready: scopeLink("ready") },
    focus: ov[0] ?? dg.find((t) => !t.live) ?? op[0] ?? null,
    horizon: { overdue: ov, days, later, windowEnd },
    load: { overdue: ov.length, doing: inProgress.length, live: live.length, soon: dueThisWeek.length, questions: all.filter((t) => t.signal?.kind === "question").length },
    openTotal: countScope(tasks, "open", today),
    today,
  };
}
