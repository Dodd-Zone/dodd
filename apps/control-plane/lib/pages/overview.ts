// The loader of Overview, the page at "/". The numbers are the shared counts (lib/data/counts.ts): nothing is counted here, only put
// into the words of the page. What stands beside them is read in lib/data/overview.ts. What can't be read is named by the part of the
// page that needs it (`missing`), and the other parts stay. What only makes the decisions waiting uncertain is said at that number.
// Pinned by scripts/overview.selftest.ts.

import { accessSync, constants } from "node:fs";
import { join } from "node:path";
import { readProjectDocuments } from "@dodd/core-lib/project-identity";
import type { LoadedSettings } from "@dodd/tasks";
import type { Counts, CountSeries, CountsUnread } from "@dodd/tasks/counts";
import { daysBetween } from "@dodd/tasks/derive";
import { WORKSPACE_ROOT } from "@/lib/config";
import { loadCounts, tasksOpen } from "@/lib/data/counts";
import { CONFIG, configError, readComing, readDone, readHealth, RUNS, type ComingItem, type DoneItem, type OverviewHealth, type Unread } from "@/lib/data/overview";
import { taskStore, workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import { frameSent } from "@/lib/frame-sent";
import { KIND_NAMES, type ReviewKind } from "@/lib/review-queue";
import { pageLoader, type PageError } from "./page-view";
import { projectState, type ProjectState } from "./projects";
import { counted, countedNoun, nounOf } from "./words";

/** Coming up looks this many days ahead, as /tasks?due=week does. */
export const COMING_DAYS = 7;
/** Rows of "Projects needing attention". */
const MOST_PROJECTS = 6;

export interface OverviewNumber {
  value: number | null;
  /** Read in part: it is at least this many. */
  partial: boolean;
  /** Against the end of yesterday; undefined: not known. */
  change?: number;
  /** One line below the number, and why it isn't whole when the alert doesn't say so. */
  note: string;
  /** 14 days, oldest first; null is a day that isn't known. */
  days: (number | null)[];
}
export interface OverviewProject {
  key: string;
  name: string;
  open: number | null;
  overdue: number | null;
  dueToday: number | null;
  decisions: number | null;
  lastActivity: string | null;
  state: ProjectState;
}
export interface OverviewDay { date: string; opened: number; closed: number }

/** A part of the page that can miss a source. The page names all of them in one alert. */
export type OverviewPart = "numbers" | "projects" | "coming" | "health" | "done";
export interface OverviewPage {
  timeZone: string;
  waiting: OverviewNumber;
  overdue: OverviewNumber;
  dueToday: OverviewNumber;
  failing: OverviewNumber & { latest: { label: string; at: string } | null };
  /** Null: the tasks can't be read. */
  projects: { rows: OverviewProject[]; /** Others with something overdue, due today or to decide. */ more: number; quiet: number; /** A number is missing, so a quiet one may not be. */ unsure: boolean } | null;
  /** Null: the tasks can't be read. */
  coming: ComingItem[] | null;
  flow: OverviewDay[] | null;
  health: OverviewHealth;
  /** Null: nothing could be read. */
  done: DoneItem[] | null;
  missing: Partial<Record<OverviewPart, Unread>>;
}

const none = (): OverviewNumber => ({ value: null, partial: false, note: "", days: [] });
const blank: OverviewPage = {
  timeZone: "UTC", waiting: none(), overdue: none(), dueToday: none(), failing: { ...none(), latest: null }, projects: null, coming: null, flow: null,
  health: { jobs: null, packs: null, backup: null }, done: null, missing: {},
};

/** `unread`: sources of this number that can't be read and that the alert doesn't name, so the first words of their reason stand here. */
function numberOf({ now, yesterday, days, partial, pastPartial }: CountSeries, note: string, line = days, unread: readonly CountsUnread[] = []): OverviewNumber {
  const [why, ...others] = [...new Set(unread.map((u) => u.reason.split(/[,;:.](?: |$)/)[0]!))];
  const lacks = why && (now === null || partial) ? `${why}${others.length ? ` and ${others.length} more` : ""}` : "";
  return {
    value: now, partial, ...(now === null || yesterday === null || partial || pastPartial ? {} : { change: now - yesterday }),
    note: [now === null ? "" : note, lacks].filter(Boolean).join(" · "), days: line,
  };
}

/** "6 actions · 4 ideas · 1 lesson": what only the owner can do first, then the largest. */
export function kindsLine(kinds: Counts["detail"]["waitingByKind"]): string {
  const by = new Map<string, number>(), first = nounOf("owner");
  for (const { kind, count } of kinds) by.set(nounOf(kind), (by.get(nounOf(kind)) ?? 0) + count);
  return [...by].sort((a, b) => Number(b[0] === first) - Number(a[0] === first) || b[1] - a[1]).map(([noun, n]) => countedNoun(n, noun)).join(" · ");
}

/** "of which 2 agent · 3 tomorrow". Of tasks that are known only in part a 0 is not known, so it is left out. */
export function dueLine({ now, partial }: Pick<CountSeries, "now" | "partial">, due: Counts["detail"]["dueToday"]): string {
  if (!due) return "";
  return [now && (due.agent || !partial) ? `of which ${due.agent} agent` : "", due.tomorrow || !partial ? `${due.tomorrow} tomorrow` : ""].filter(Boolean).join(" · ");
}

/** The days of the chart. `closed` counts dropped tasks too, so it is never called "done". */
const flowOf = (flow: Counts["flow"]): OverviewDay[] | null => flow?.map(({ day, opened, closed }) => ({ date: day, opened, closed })) ?? null;

/** Kinds whose items belong to no project, and a tab of Inbound that isn't loaded yet: only the decisions waiting are uncertain then. */
const ONE_NUMBER = new Set(["candidate", "lesson", "proposal", "inbound", "feedback"]);
/** The names that Review, Jobs and the page of a project have for these. */
const SOURCES: Record<string, string> = { tasks: "Tasks", jobs: "Jobs", waiting: "What waits for you", roadmap: "Owner actions of roadmaps", project: "Projects of these items" };
const nameOf = (source: string) => SOURCES[source] ?? KIND_NAMES[source as ReviewKind]?.[1] ?? source;

export const loadOverviewPage = pageLoader("Overview", blank, async () => {
  await frameSent(); // the counts hold the process longer than the head start of every loader (e2e/specs/25-frame-first)
  const now = new Date(), today = workspaceToday(), timeZone = workspaceTimeZone();
  const counts = await loadCounts(now);
  const { total, detail } = counts;
  const store = taskStore(), settings = store.settings();
  const lost = lostProjects(settings);
  const work = (() => {
    try {
      tasksOpen();
      return readComing(store.list(), settings, today, COMING_DAYS, lost.length > 0);
    } catch {
      return null; // the numbers name the tasks
    }
  })();
  const [{ health, unread }, done] = await Promise.all([readHealth(now), readDone()]);
  const of = (...sources: string[]) => counts.unread.filter((u) => sources.includes(u.source));
  const lostWaiting = counts.unread.filter((u) => !["tasks", "jobs", ...ONE_NUMBER].includes(u.source));
  // Review misses the projects of its items for a fault that is named here already.
  const named = lost.length || of("tasks").length ? lostWaiting.filter((u) => u.source !== "project") : lostWaiting;
  // Without any count of the jobs it is their file or the record of their runs that can't be read.
  const jobs = of("jobs").map(({ reason }) => ({ name: total.failingJobs.now !== null ? SOURCES.jobs! : configError() ? CONFIG : RUNS, reason }));

  return {
    timeZone,
    waiting: numberOf(total.waiting, kindsLine(detail.waitingByKind), undefined, of(...ONE_NUMBER)),
    overdue: numberOf(total.overdue, detail.oldestOverdue ? `oldest ${counted(daysBetween(detail.oldestOverdue, today), "day")}` : ""),
    dueToday: numberOf(total.dueToday, dueLine(total.dueToday, detail.dueToday), detail.perDay.due),
    failing: { ...numberOf(total.failingJobs, "", detail.perDay.failedRuns), latest: detail.latestFailure },
    projects: total.open.now === null ? null : projectsOf(counts, settings.projects, today, timeZone, lost.length > 0 || lostWaiting.length > 0),
    coming: work?.items ?? null,
    flow: flowOf(counts.flow),
    health,
    done: done.items,
    missing: {
      numbers: [...[...of("tasks"), ...named].map(({ source, reason }) => ({ name: nameOf(source), reason })), ...jobs],
      projects: lost,
      coming: work?.unread ?? [],
      // What keeps the failing jobs from being known counts for Health too.
      health: [...jobs, ...unread.filter((u) => u.name !== RUNS || !jobs.length)],
      // The Feed's words. Its name for the settings is "Settings", which on this page are those of the tasks.
      done: done.unread.map((u) => (u.name === "Settings" ? { ...u, name: SETTINGS } : u)),
    },
  };
});

const SETTINGS = "Task settings";
/** Why projects may be missing: the settings, the folder of the project files, or one of these. */
function lostProjects({ error, identityError, manifestIssues }: LoadedSettings): PageError[] {
  const own = (error && error !== identityError) || !mayRead("content/tasks/settings.yaml");
  return [
    ...(own ? [{ name: SETTINGS, reason: "The projects and statuses in content/tasks/settings.yaml can't be used, so projects may be missing and numbers too high. Correct the file, then retry." }] : []),
    ...(identityError && !manifestIssues ? [{ name: "content/projects", reason: "The project files in content/projects can't be used, so projects may be missing: the folder can't be read, or two files have the same key. Correct it, then retry." }] : []),
    ...(manifestIssues?.invalid ?? []).map(({ file, keys }) => ({ name: keys[0] ?? file.split("/").at(-2)!, reason: `${file} can't be read or is not a valid project file, so this project is missing. Correct the file, then retry.` })),
  ];
}

/** The settings' reader takes a file it may not look at for none. */
function mayRead(rel: string): boolean {
  try {
    accessSync(join(WORKSPACE_ROOT, rel), constants.R_OK);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** A row can't say "at least": a 0 that is known only in part is not known. */
const inRow = ({ now, partial }: CountSeries) => (partial && now === 0 ? null : now);

/** The projects in the order of the counts. A name on tasks that is no project has no page, so it is only in the totals. */
function projectsOf({ projects, total }: Counts, named: readonly { key: string; name: string }[], today: string, timeZone: string, unsure: boolean): NonNullable<OverviewPage["projects"]> {
  const names = new Map(named.map((p) => [p.key, p.name]));
  const statuses = new Map<string, "active" | "paused" | "archived">();
  try {
    for (const { manifest } of readProjectDocuments(WORKSPACE_ROOT, () => {}).canonical) if (manifest.status) statuses.set(manifest.key, manifest.status);
  } catch { /* the settings name what is wrong with the project files */ }
  const known = projects.filter((p) => names.has(p.key));
  const rows = known.filter((p) => p.score > 0);
  return {
    rows: rows.slice(0, MOST_PROJECTS).map((p) => {
      const last = p.lastActivity ? Date.parse(p.lastActivity) : null, decisions = inRow(p.waiting);
      return {
        key: p.key, name: names.get(p.key)!, open: inRow(p.open), overdue: inRow(p.overdue), dueToday: inRow(p.dueToday), decisions, lastActivity: p.lastActivity,
        state: projectState({ status: statuses.get(p.key) ?? "active", overdue: p.overdue.now ?? 0, dueToday: p.dueToday.now ?? 0, decisions, lastActivity: last, tasksUnread: p.open.partial }, today, timeZone),
      };
    }),
    more: Math.max(0, rows.length - MOST_PROJECTS),
    quiet: known.length - rows.length,
    unsure: unsure || total.waiting.now === null || total.open.partial,
  };
}
