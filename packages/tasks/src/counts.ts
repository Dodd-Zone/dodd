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
const DECIDED_KINDS = new Set(["question", "round", "candidate", "lesson", "update"]);

export interface CountSeries {
  /** null: nothing of the source could be read. */
  now: number | null;
  /** The value at the end of yesterday; null: can't be known. */
  yesterday: number | null;
  /** 14 values, oldest first, the last one is `now`. */
  days: (number | null)[];
  /** A source was read in part: the numbers are "at least". */
  partial: boolean;
  /** The days before today rest on an assumption: don't compare today with them ("since yesterday"). */
  pastPartial: boolean;
}

/** `elsewhere`: what is missing belongs to no project that is there, so no project's own number is short by it. `projects`: only to one of these. */
export interface CountsUnread { source: string; reason: string; elsewhere?: boolean; projects?: readonly string[] }
/** Whether something of this project may be missing. */
export const mayLack = ({ elsewhere, projects }: Pick<CountsUnread, "elsewhere" | "projects">, key: string): boolean => !elsewhere && (!projects || projects.includes(key));

/** Tasks opened and closed on each of the 14 days, oldest first; null: tasks can't be read. `closed` holds the
 *  dropped ones too, `done` doesn't. */
export type CountFlow = { day: string; opened: number; closed: number; done: number }[] | null;

export interface ProjectCountRow {
  key: string;
  waiting: CountSeries;
  overdue: CountSeries;
  dueToday: CountSeries;
  open: CountSeries;
  /** null: the waiting items can't be read. */
  decided: number | null;
  /** 3 × waiting + 2 × overdue + 1 × due today; a number that isn't known adds nothing. */
  score: number;
  flow: CountFlow;
  lastActivity: string | null;
}

export interface Counts {
  total: { waiting: CountSeries; overdue: CountSeries; dueToday: CountSeries; open: CountSeries; failingJobs: CountSeries };
  /** In ranking order: score, then the latest activity. Tasks and items without a project are only in `total`. */
  projects: ProjectCountRow[];
  detail: {
    waitingByKind: { kind: string; count: number }[];
    oldestOverdue: string | null;
    /** null: tasks can't be read. */
    dueToday: { agent: number; tomorrow: number } | null;
    latestFailure: { job: string; label: string; at: string; run: string } | null;
    /** The lines of two cards, which are not the history of their numbers: tasks due on each day, finished
     *  ones included and dropped ones not, and runs of switched-on jobs that ended failed on each day. */
    perDay: { due: (number | null)[]; failedRuns: (number | null)[] };
  };
  flow: CountFlow;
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
  /** Set once it no longer waits. */
  closed?: string | null;
  /** Closed by a decision of the owner (not withdrawn or gone by itself). */
  decided?: boolean;
}

export interface CountRun {
  /** Grows with every record: the highest one is the job's latest run. */
  id: number;
  /** `startedAt` and `endedAt` are instants (ISO 8601, with a time). */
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
  /** The job's newest runs, without gaps: every run that ended in the 14 days, and the last real one (not
   *  refused by the lock) before them. */
  runs: readonly CountRun[];
  /** Earlier runs existed and aren't in `runs` (cut off or cleaned up): days they cover are unknown. */
  older?: boolean;
}

export interface CountsInput {
  now: Date;
  /** The owner's IANA time zone. */
  zone: string;
  tasks: CountsSource<CountTask>;
  /** `dropsClosed`: items disappear from the source once closed, so past days are under-counted. */
  waiting: CountsSource<CountWaiting> & { dropsClosed?: boolean };
  jobs: CountsSource<CountJob>;
  /** Projects that get a row even with nothing in it. */
  projects?: readonly string[];
  /** A stored project label -> the project it counts under (settings.ts projectResolver). */
  projectOf?: ProjectKeyOf;
  /** Changes outside tasks and waiting items (sessions, missions), for `lastActivity`. */
  activity?: readonly { project: string | null; at: string }[];
}

/** Stored times in one zone. A plain day ("2027-04-02") stays that day, and starts at the zone's midnight. */
function zoneClock(zone: string) {
  const format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const wall = (ms: number) => Object.fromEntries(format.formatToParts(ms).map((x) => [x.type, x.value]));
  // A zone's day turns on a quarter of an hour at the finest, so one name does for every time within one.
  // Naming is the costly part, and a run history holds far more times than the days have quarters.
  const names = new Map<number, string>();
  const dayAt = (ms: number) => {
    const quarter = Math.floor(ms / 900_000);
    let name = names.get(quarter);
    if (!name) {
      const p = wall(quarter * 900_000);
      names.set(quarter, (name = `${p.year}-${p.month}-${p.day}`));
    }
    return name;
  };
  const plain = (value: string) => /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? null;
  const offset = (ms: number) => {
    const p = wall(ms);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - ms;
  };
  return {
    /** The calendar day of an instant in milliseconds. */
    dayAt,
    /** The calendar day of a time, or null when it names none. */
    day(value: string | Date | null | undefined): string | null {
      if (!value) return null;
      if (typeof value === "string" && !value.includes("T")) return plain(value);
      const ms = new Date(value).getTime();
      return Number.isNaN(ms) ? null : dayAt(ms);
    },
    /** A time as milliseconds, NaN when it names none. */
    instant(value: string | null | undefined): number {
      if (!value) return NaN;
      if (value.includes("T")) return Date.parse(value);
      const utc = Date.parse(`${plain(value)}T00:00:00Z`);
      return Number.isNaN(utc) ? NaN : utc - offset(utc - offset(utc));
    },
  };
}

/** The days a thing was there: from `from` ("" = all along) until it ended on `to` (null = it still is). One
 *  that ended on a day is not in that day's value. */
interface Span { from: string; to: string | null }
const at = (s: Span, day: string) => s.from <= day && (s.to === null || s.to > day);

function series(days: readonly string[], now: number | null, past: (day: string, i: number) => number | null, partial: boolean, pastPartial = false): CountSeries {
  const values = now === null ? days.map(() => null) : [...days.slice(0, -1).map(past), now];
  return { now, yesterday: values[values.length - 2], days: values, partial: now !== null && partial, pastPartial: now !== null && pastPartial };
}

/** The one rule of "failing", for a job that is switched on here: its latest run failed. A refused run is not one. */
export const runFailed = (last: Pick<CountRun, "status"> | null | undefined): boolean => last?.status === "failed";

export function buildCounts(input: CountsInput): Counts {
  const clock = zoneClock(input.zone);
  const today = clock.day(input.now)!;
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
  // Each change of status sets `done_at` anew, so one that went from done to dropped was open in between.
  const tasksRead = input.tasks.items !== null;
  const tasks = (input.tasks.items ?? []).map((t) => {
    const closed = categoryOfTask(t) === "closed";
    const created = clock.day(t.created);
    return {
      t,
      project: projectOf(t.project),
      created,
      // A closed task with neither time ended before every day shown.
      span: { from: created ?? "", to: closed ? clock.day(t.done_at) ?? clock.day(t.updated) ?? "" : null } satisfies Span,
    };
  });
  // A file that can't be read is a stand-in: it counts as open, as on /tasks, but nothing else is known.
  const broken = tasks.filter((x) => x.t.broken).length;
  if (broken) unread.push({ source: "tasks", reason: `${broken} task file${broken === 1 ? "" : "s"} can't be read.` });
  const tasksPartial = broken > 0 || Boolean(input.tasks.unread?.length);

  // An item with a closing time that can't be read counts on no day.
  const waiting = (input.waiting.items ?? []).map((w) => {
    const opened = clock.day(w.opened);
    return {
      w,
      project: projectOf(w.project),
      undated: opened === null,
      span: { from: opened ?? "", to: w.closed ? clock.day(w.closed) ?? "" : null } satisfies Span,
    };
  });
  const waitingRead = input.waiting.items !== null;
  const waitingPartial = Boolean(input.waiting.unread?.length);

  function counted(of: typeof tasks, ofWaiting: typeof waiting, waitingPartial: boolean) {
    const task = (scope: WorkScope, past: (t: CountTask, day: string) => boolean) =>
      series(days, tasksRead ? of.filter((x) => inScope(x.t, scope, today)).length : null, (day) => of.filter((x) => at(x.span, day) && past(x.t, day)).length, tasksPartial);
    return {
      waiting: series(days, waitingRead ? ofWaiting.filter((x) => !x.w.closed).length : null, (day) => ofWaiting.filter((x) => at(x.span, day)).length, waitingPartial,
        Boolean(input.waiting.dropsClosed) || ofWaiting.some((x) => x.undated)),
      overdue: task("overdue", (t, day) => Boolean(t.due) && t.due! < day),
      dueToday: task("due-today", (t, day) => t.due === day),
      open: task("open", () => true),
    };
  }

  const flowOf = (of: typeof tasks): CountFlow => tasksRead
    ? days.map((day) => {
        const closed = of.filter((x) => x.span.to === day);
        return { day, opened: of.filter((x) => x.created === day).length, closed: closed.length, done: closed.filter((x) => x.t.status !== "dropped").length };
      })
    : null;

  // Jobs. "Failing" is System > Jobs' rule: the latest run failed, so a skipped run after a failure hides it.
  // On a past day it is the latest run that had ended by the end of that day: a job that runs over midnight
  // is judged by the run before. A time well before the days shown is just "before them" ("").
  const before = input.now.getTime() - (COUNT_DAYS + 2) * 86_400_000;
  // Reading a time costs too: each run's is read once, and its start only where its end doesn't say.
  const runDay = (value: string | null | undefined) => {
    const ms = Date.parse(value ?? "");
    return Number.isNaN(ms) ? null : ms < before ? "" : clock.dayAt(ms);
  };
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const jobs = (input.jobs.items ?? []).filter((j) => j.enabled).map((j) => {
    let last: CountRun | undefined;
    let oldest: CountRun | undefined;
    const endedBy: (CountRun | undefined)[] = days.map(() => undefined);
    const failedOn = days.map(() => 0);
    for (const r of j.runs) {
      if (r.lockBusy) continue;
      if (!last || r.id > last.id) last = r;
      if (!oldest || r.id < oldest.id) oldest = r;
      if (r.status === "running") continue;
      const ended = runDay(r.endedAt) ?? runDay(r.startedAt) ?? "";
      const i = ended <= days[0] ? 0 : dayIndex.get(ended);
      if (i === undefined) continue;
      if (!endedBy[i] || r.id > endedBy[i].id) endedBy[i] = r;
      const on = dayIndex.get(ended);
      if (r.status === "failed" && on !== undefined) failedOn[on] += 1;
    }
    // Whether it failed at the end of each day; null: runs that aren't here would tell.
    let latest: CountRun | undefined;
    const failingOn = endedBy.map((r) => {
      if (r && (!latest || r.id > latest.id)) latest = r;
      return latest ? runFailed(latest) : j.older ? null : false;
    });
    // The first day that is held, when earlier runs aren't.
    const first = !j.older ? null : oldest ? runDay(oldest.startedAt) ?? "" : today;
    return { j, last, failingOn, failedOn, first };
  });
  const jobsRead = input.jobs.items !== null;
  // Only refused runs are held and the real ones are cut off: nothing says how such a job stands.
  const unknownJobs = jobs.filter((x) => !x.last && x.j.older).length;
  if (unknownJobs) unread.push({ source: "jobs", reason: `The last run of ${unknownJobs} job${unknownJobs === 1 ? "" : "s"} isn't known.` });
  const failing = jobs.flatMap(({ j, last }) =>
    last && runFailed(last) ? [{ job: j.job, label: j.label, at: last.endedAt ?? last.startedAt, run: String(last.id) }] : []);
  failing.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.job.localeCompare(b.job));
  const failingAt = (_day: string, i: number) =>
    jobs.some((x) => x.failingOn[i] === null) ? null : jobs.filter((x) => x.failingOn[i]).length;
  // On the first day that is held, earlier runs of that day may be missing too.
  const failedRunsOn = (day: string, i: number) =>
    !jobsRead || jobs.some((x) => x.first !== null && day <= x.first) ? null : jobs.reduce((n, x) => n + x.failedOn[i], 0);

  const decided = new Map<string | null, number>();
  for (const { w, project } of waiting) {
    if (w.closed && w.decided && DECIDED_KINDS.has(w.kind)) decided.set(project, (decided.get(project) ?? 0) + 1);
  }

  const lastActivity = new Map<string, number>();
  const seen = (project: string | null, ...times: (string | null | undefined)[]) => {
    if (project === null) return;
    for (const time of times) {
      const ms = clock.instant(time);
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
    const own = tasks.filter((x) => x.project === key);
    const c = counted(own, waiting.filter((x) => x.project === key), Boolean(input.waiting.unread?.some((u) => mayLack(u, key))));
    const done = waitingRead ? decided.get(key) ?? 0 : null;
    const flow = flowOf(own);
    // A label that is no listed project and has had nothing in these days gets no row. A task opened and closed on
    // one day is in no day's value, only in the flow.
    if (!listed.has(key) && !done && !flow?.some((f) => f.opened || f.closed) && ![c.waiting, c.overdue, c.dueToday, c.open].some((s) => s.days.some(Boolean))) continue;
    const last = lastActivity.get(key);
    projects.push({
      key, ...c, decided: done,
      score: 3 * (c.waiting.now ?? 0) + 2 * (c.overdue.now ?? 0) + (c.dueToday.now ?? 0),
      flow,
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
      ...counted(tasks, waiting, waitingPartial),
      failingJobs: series(days, jobsRead ? failing.length : null, failingAt, Boolean(input.jobs.unread?.length) || unknownJobs > 0),
    },
    projects,
    detail: {
      waitingByKind: [...kinds].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind)),
      oldestOverdue: overdue[0] ?? null,
      dueToday: tasksRead
        ? {
            agent: tasks.filter((x) => inScope(x.t, "due-today", today) && x.t.owner === "ai").length,
            tomorrow: tasks.filter((x) => inScope(x.t, "open", today) && x.t.due === tomorrow).length,
          }
        : null,
      latestFailure: failing[0] ?? null,
      perDay: {
        due: days.map((day) => (tasksRead ? tasks.filter((x) => x.t.due === day && x.t.status !== "dropped").length : null)),
        failedRuns: days.map(failedRunsOn),
      },
    },
    flow: flowOf(tasks),
    unread,
  };
}
