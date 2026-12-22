// The one counter behind every "waiting", "overdue", "due today", "open" and "failing jobs" number, with
// yesterday's value and 14 days of history (docs/tasks-and-mcp.md, "Shared counts"). Pure: plain inputs, no
// file system and no clock of its own, so the same input always gives the same numbers.
//
// History is worked out from stored times, not from snapshots. Every time is turned into its calendar day in
// the owner's zone, and "the value on a day" is the state at the end of that day. `now` never looks at
// history: it is the current state, so it equals what /tasks lists. What the stored times can't tell is said
// next to the rule that assumes it.

import { addDays, categoryOfTask } from "./derive.ts";
import type { Task } from "./schema.ts";
import { inScope, storedProject, type ProjectKeyOf, type WorkScope, type WorkTask } from "./selectors.ts";

export const COUNT_DAYS = 14;

/** The kinds whose decided items are the "Decisions" of a project. */
const DECIDED_KINDS = new Set(["question", "candidate", "lesson", "update"]);

export interface CountSeries {
  /** null: nothing of the source could be read. */
  now: number | null;
  /** The value at the end of yesterday; null: can't be known. */
  yesterday: number | null;
  /** 14 values, oldest first, the last one is `now`. */
  days: (number | null)[];
  /** A source was read in part: the numbers are "at least". */
  partial: boolean;
}

export interface CountsUnread { source: string; reason: string }

export interface ProjectCountRow {
  key: string;
  waiting: CountSeries;
  overdue: CountSeries;
  dueToday: CountSeries;
  open: CountSeries;
  decided: number;
  /** 3 × waiting + 2 × overdue + 1 × due today. */
  score: number;
  lastActivity: string | null;
}

export interface Counts {
  total: { waiting: CountSeries; overdue: CountSeries; dueToday: CountSeries; open: CountSeries; failingJobs: CountSeries };
  /** In ranking order: score, then the latest activity. Tasks and items without a project are only in `total`. */
  projects: ProjectCountRow[];
  detail: {
    waitingByKind: { kind: string; count: number }[];
    oldestOverdue: string | null;
    dueToday: { agent: number; tomorrow: number };
    latestFailure: { job: string; label: string; at: string; run: string } | null;
    /** The lines of two cards, which are not the history of their numbers: tasks due on each day, finished
     *  ones included and dropped ones not, and runs of switched-on jobs that ended failed on each day. */
    perDay: { due: (number | null)[]; failedRuns: (number | null)[] };
  };
  /** null: tasks can't be read. */
  flow: { day: string; opened: number; closed: number }[] | null;
  unread: CountsUnread[];
}

/** What could be read of one source. `items` null: nothing could. `unread` names what is missing. */
export interface CountsSource<T> { items: readonly T[] | null; unread?: readonly CountsUnread[] }

export type CountTask = WorkTask & Pick<Task, "created" | "done_at" | "broken">;

/** Something that waits, or waited, for the owner. Only what the owner can decide belongs here. */
export interface CountWaiting {
  kind: string;
  project: string | null;
  /** null: the source records no opening time; the item then counts as there all along. */
  opened: string | null;
  /** Set once it no longer waits. A source that drops closed items under-counts the past days. */
  closed?: string | null;
  /** Closed by a decision of the owner (not withdrawn or gone by itself). */
  decided?: boolean;
}

export interface CountRun {
  /** Grows with every record: the highest one is the job's latest run. */
  id: number;
  status: "running" | "success" | "failed" | "skipped";
  startedAt: string;
  endedAt?: string | null;
  /** Refused because another run held the lock: nothing ran. */
  lockBusy?: boolean;
}

export interface CountJob {
  job: string;
  label: string;
  /** Switched on and run by this scheduler. Only today's switch is stored, so it is used for every day. */
  enabled: boolean;
  /** The job's newest runs, without gaps. A day before the first one has no runs, unless `older`. */
  runs: readonly CountRun[];
  /** Earlier runs existed and aren't in `runs` (cut off or cleaned up): days they cover are unknown. */
  older?: boolean;
}

export interface CountsInput {
  now: Date;
  /** The owner's IANA time zone. */
  zone: string;
  tasks: CountsSource<CountTask>;
  waiting: CountsSource<CountWaiting>;
  jobs: CountsSource<CountJob>;
  /** Projects that get a row even with nothing in it. */
  projects?: readonly string[];
  /** A stored project label -> the project it counts under (settings.ts projectResolver). */
  projectOf?: ProjectKeyOf;
  /** Changes outside tasks and waiting items (sessions, missions), for `lastActivity`. */
  activity?: readonly { project: string | null; at: string }[];
}

/** A stored time -> its calendar day in the zone, or null when it names none. A plain day stays as written. */
function dayReader(zone: string): (value: string | Date | null | undefined) => string | null {
  const format = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (value) => {
    if (!value) return null;
    if (typeof value === "string" && !value.includes("T")) return /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? null;
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) return null;
    const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  };
}

/** The days a thing was there: from `from` ("" = all along) until it ended on `to` (null = it still is). One
 *  that ended on a day is not in that day's value. */
interface Span { from: string; to: string | null }
const at = (s: Span, day: string) => s.from <= day && (s.to === null || s.to > day);

function series(days: readonly string[], now: number | null, past: (day: string) => number | null, partial: boolean): CountSeries {
  const values = now === null ? days.map(() => null) : [...days.slice(0, -1).map(past), now];
  return { now, yesterday: values[values.length - 2], days: values, partial: now !== null && partial };
}

export function buildCounts(input: CountsInput): Counts {
  const dayOf = dayReader(input.zone);
  const today = dayOf(input.now)!;
  const days = Array.from({ length: COUNT_DAYS }, (_, i) => addDays(today, i - COUNT_DAYS + 1));
  const projectOf = input.projectOf ?? storedProject;

  const unread: CountsUnread[] = [];
  for (const source of ["tasks", "waiting", "jobs"] as const) {
    const s = input[source];
    unread.push(...(s.unread ?? []));
    if (s.items === null && !s.unread?.length) unread.push({ source, reason: "It can't be read." });
  }

  // Tasks. Only today's due date and project are stored, so both are taken to have held since the task was
  // made. A reopened task has lost its earlier closing and counts as open all along; a deleted one is gone.
  const tasksRead = input.tasks.items !== null;
  const tasks = (input.tasks.items ?? []).map((t) => {
    const closed = categoryOfTask(t) === "closed";
    return {
      t,
      project: projectOf(t.project),
      created: dayOf(t.created),
      // A closed task with neither time ended before every day shown.
      span: { from: dayOf(t.created) ?? "", to: closed ? dayOf(t.done_at) ?? dayOf(t.updated) ?? "" : null } satisfies Span,
    };
  });
  // A file that can't be read is a stand-in: it counts as open, as on /tasks, but nothing else is known.
  const broken = tasks.filter((x) => x.t.broken).length;
  if (broken) unread.push({ source: "tasks", reason: `${broken} task file${broken === 1 ? "" : "s"} can't be read.` });
  const tasksPartial = broken > 0 || Boolean(input.tasks.unread?.length);

  // An item with a closing time that can't be read counts on no day.
  const waiting = (input.waiting.items ?? []).map((w) => ({
    w,
    project: projectOf(w.project),
    span: { from: dayOf(w.opened) ?? "", to: w.closed ? dayOf(w.closed) ?? "" : null } satisfies Span,
  }));
  const waitingRead = input.waiting.items !== null;
  const waitingPartial = Boolean(input.waiting.unread?.length);

  function counted(of: typeof tasks, ofWaiting: typeof waiting) {
    const task = (scope: WorkScope, past: (t: CountTask, day: string) => boolean) =>
      series(days, tasksRead ? of.filter((x) => inScope(x.t, scope, today)).length : null, (day) => of.filter((x) => at(x.span, day) && past(x.t, day)).length, tasksPartial);
    return {
      waiting: series(days, waitingRead ? ofWaiting.filter((x) => !x.w.closed).length : null, (day) => ofWaiting.filter((x) => at(x.span, day)).length, waitingPartial),
      overdue: task("overdue", (t, day) => Boolean(t.due) && t.due! < day),
      dueToday: task("due-today", (t, day) => t.due === day),
      open: task("open", () => true),
    };
  }

  // Jobs. "Failing" is System > Jobs' rule: the latest run failed. A run that ended on a later day was still
  // running at the end of the day asked about. A run history grows without end, and naming the day of each old
  // run would cost more than all the rest: a time well before the days shown is just "before them" ("").
  const before = input.now.getTime() - (COUNT_DAYS + 2) * 86_400_000;
  const runDay = (value: string | null | undefined) => (Date.parse(value ?? "") < before ? "" : dayOf(value));
  const jobs = (input.jobs.items ?? []).filter((j) => j.enabled).map((j) => {
    const runs = j.runs.filter((r) => !r.lockBusy).map((r) => {
      const started = runDay(r.startedAt) ?? "";
      return { r, started, ended: runDay(r.endedAt) ?? started };
    }).sort((a, b) => a.r.id - b.r.id);
    return { j, runs, first: j.older ? runs.map((x) => x.started).sort()[0] ?? today : null };
  });
  const jobsRead = input.jobs.items !== null;
  const failing = jobs.flatMap(({ j, runs }) => {
    const last = runs[runs.length - 1];
    return last?.r.status === "failed" ? [{ job: j.job, label: j.label, at: last.r.endedAt ?? last.r.startedAt, run: String(last.r.id) }] : [];
  });
  failing.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.job.localeCompare(b.job));
  const failingAt = (day: string) => {
    if (jobs.some((j) => j.first !== null && day < j.first)) return null;
    return jobs.filter(({ runs }) => {
      const last = runs.filter((x) => x.started <= day).pop();
      return last?.r.status === "failed" && last.ended <= day;
    }).length;
  };
  // On the first day that is held, earlier runs of that day may be missing too.
  const failedRunsOn = (day: string) => {
    if (!jobsRead || jobs.some((j) => j.first !== null && day <= j.first)) return null;
    return jobs.reduce((n, { runs }) => n + runs.filter((x) => x.r.status === "failed" && x.ended === day).length, 0);
  };

  const decided = new Map<string | null, number>();
  for (const { w, project } of waiting) {
    if (w.closed && w.decided && DECIDED_KINDS.has(w.kind)) decided.set(project, (decided.get(project) ?? 0) + 1);
  }

  const lastActivity = new Map<string, number>();
  const seen = (project: string | null, ...times: (string | null | undefined)[]) => {
    if (project === null) return;
    for (const time of times) {
      const ms = Date.parse(time ?? "");
      if (ms <= input.now.getTime() && ms > (lastActivity.get(project) ?? -Infinity)) lastActivity.set(project, ms);
    }
  };
  for (const { t, project } of tasks) seen(project, t.created, t.updated, t.done_at);
  for (const { w, project } of waiting) seen(project, w.opened, w.closed);
  for (const a of input.activity ?? []) seen(projectOf(a.project), a.at);

  const listed = new Set((input.projects ?? []).flatMap((p) => projectOf(p) ?? []));
  const keys = new Set([...listed, ...[...tasks, ...waiting].flatMap((x) => x.project ?? [])]);
  const projects: ProjectCountRow[] = [];
  for (const key of keys) {
    const c = counted(tasks.filter((x) => x.project === key), waiting.filter((x) => x.project === key));
    const done = decided.get(key) ?? 0;
    // A label that is no listed project and has had nothing in these days gets no row.
    if (!listed.has(key) && !done && ![c.waiting, c.overdue, c.dueToday, c.open].some((s) => s.days.some(Boolean))) continue;
    const last = lastActivity.get(key);
    projects.push({
      key, ...c, decided: done,
      score: 3 * (c.waiting.now ?? 0) + 2 * (c.overdue.now ?? 0) + (c.dueToday.now ?? 0),
      lastActivity: last === undefined ? null : new Date(last).toISOString(),
    });
  }
  projects.sort((a, b) => b.score - a.score || (b.lastActivity ?? "").localeCompare(a.lastActivity ?? "") || a.key.localeCompare(b.key));

  const kinds = new Map<string, number>();
  for (const { w } of waiting) if (!w.closed) kinds.set(w.kind, (kinds.get(w.kind) ?? 0) + 1);
  const overdue = tasks.filter((x) => inScope(x.t, "overdue", today)).map((x) => x.t.due!).sort();
  const tomorrow = addDays(today, 1);

  return {
    total: {
      ...counted(tasks, waiting),
      failingJobs: series(days, jobsRead ? failing.length : null, failingAt, Boolean(input.jobs.unread?.length)),
    },
    projects,
    detail: {
      waitingByKind: [...kinds].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind)),
      oldestOverdue: overdue[0] ?? null,
      dueToday: {
        agent: tasks.filter((x) => inScope(x.t, "due-today", today) && x.t.owner === "ai").length,
        tomorrow: tasks.filter((x) => inScope(x.t, "open", today) && x.t.due === tomorrow).length,
      },
      latestFailure: failing[0] ?? null,
      perDay: {
        due: days.map((day) => (tasksRead ? tasks.filter((x) => x.t.due === day && x.t.status !== "dropped").length : null)),
        failedRuns: days.map(failedRunsOn),
      },
    },
    flow: tasksRead
      ? days.map((day) => ({ day, opened: tasks.filter((x) => x.created === day).length, closed: tasks.filter((x) => x.span.to === day).length }))
      : null,
    unread,
  };
}
