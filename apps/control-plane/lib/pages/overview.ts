// The loader of Overview, the page at "/". The numbers are the shared counts (lib/data/counts.ts): nothing is counted here, only put
// into the words of the page. What stands beside them is read in lib/data/overview.ts. What can't be read is named by the part of the
// page that needs it (`missing`), and the other parts stay. What only makes the decisions waiting uncertain is said at that number.
// Pinned by scripts/overview.selftest.ts.

import { accessSync, constants } from "node:fs";
import { join } from "node:path";
import type { LoadedSettings } from "@dodd/tasks";
import type { Counts, CountSeries, CountsUnread } from "@dodd/tasks/counts";
import { daysBetween } from "@dodd/tasks/derive";
import { WORKSPACE_ROOT } from "@/lib/config";
import { loadCounts, tasksOpen } from "@/lib/data/counts";
import { SOURCE_GAPS } from "@/lib/data/contributions";
import { CONFIG, configError, readComing, readDone, readHealth, RUNS, type ComingItem, type DoneItem, type OverviewHealth, type Unread } from "@/lib/data/overview";
import { readFirstSteps, type FirstSteps } from "@/lib/data/first-steps";
import { loadProjects, type ProjectsRead } from "@/lib/data/projects";
import { taskStore, workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import { frameSent } from "@/lib/frame-sent";
import { KIND_NAMES, type ReviewKind } from "@/lib/review-queue";
import { pageLoader, type PageError } from "./page-view";
import { activityLine, listedProject, type ListedProject } from "./projects";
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
  projects: { rows: ListedProject[]; /** Others with something overdue, due today or to decide. */ more: number; quiet: number; /** A number is missing, so a quiet one may not be. */ unsure: boolean } | null;
  /** Null: the tasks can't be read. */
  coming: ComingItem[] | null;
  flow: OverviewDay[] | null;
  health: OverviewHealth;
  /** Null: nothing could be read. */
  done: DoneItem[] | null;
  /** Null: the workspace is in use. */
  start: FirstSteps | null;
  missing: Partial<Record<OverviewPart, Unread>>;
}

const none = (): OverviewNumber => ({ value: null, partial: false, note: "", days: [] });
const blank: OverviewPage = {
  timeZone: "UTC", waiting: none(), overdue: none(), dueToday: none(), failing: { ...none(), latest: null }, projects: null, coming: null, flow: null,
  health: { jobs: null, packs: null, backup: null, push: null }, done: null, start: null, missing: {},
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
/** Interrupted updates of a project that is gone. No file is damaged, so an alert with Retry has nothing to offer: the number says it, after what
 *  can't be read. One with a damaged record has its alert. */
const ofGone = (u: CountsUnread) => u.source === "update" && Boolean(u.elsewhere) && !/ damaged\.$/.test(u.reason);
const goneWords = ({ reason }: CountsUnread) => `${counted(parseInt(reason, 10), "interrupted update")} without a project`;
/** The names that Review, Jobs and the page of a project have for these. Of a roadmap this page misses more than your steps. */
const SOURCES: Record<string, string> = { tasks: "Tasks", jobs: "Jobs", waiting: "Waiting", roadmap: "Roadmaps", project: "Projects of these items" };
const nameOf = (source: string) => SOURCES[source] ?? KIND_NAMES[source as ReviewKind]?.[1] ?? source;

export const loadOverviewPage = pageLoader("Overview", blank, async () => {
  await frameSent(); // the counts hold the process longer than the head start of every loader (e2e/specs/25-frame-first)
  const now = new Date(), today = workspaceToday(), timeZone = workspaceTimeZone();
  const counts = await loadCounts(now);
  const { total, detail } = counts;
  const store = taskStore(), settings = store.settings();
  const lost = lostProjects(settings);
  const read = total.open.now === null ? null : await loadProjects(counts);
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
  const lostWaiting = counts.unread.filter((u) => !["tasks", "jobs"].includes(u.source) && !ONE_NUMBER.has(u.source) && !ofGone(u));
  // Review misses the projects of its items for a fault that is named here already.
  const named = lost.length || of("tasks").length ? lostWaiting.filter((u) => u.source !== "project") : lostWaiting;
  // Without any count of the jobs it is their file or the record of their runs that can't be read.
  const jobs = of("jobs").map(({ reason }) => ({ name: total.failingJobs.now !== null ? SOURCES.jobs! : configError() ? CONFIG : RUNS, reason }));

  const projects = read && projectsOf(read, lost.length > 0 || lostWaiting.some((u) => !u.elsewhere) || total.waiting.now === null || total.open.partial);
  const activity = read?.ok && projects?.rows.some((p) => p.activityUnread) ? activityLine(read.unread) : [];

  // One fault has one name, however many parts miss something for it. A roadmap is put together with the tasks and questions it names: while
  // its own files are well, it is these that can't be read. The Feed has names of its own.
  const tasksShut = total.open.now === null, questions = nameOf("question"), allRoadmaps = (u: CountsUnread) => u.reason === "The roadmaps can't be read.";
  const behindRoadmaps = tasksShut ? SOURCES.tasks! : work?.roadmapsWell && of("roadmap").every(allRoadmaps) && named.some((u) => nameOf(u.source) === questions) ? questions : null;
  const reasonOf = (u: CountsUnread) => (behindRoadmaps && u.source === "roadmap" && allRoadmaps(u) ? "Your roadmap steps are missing." : u.reason);
  const called = (name: string): string => {
    if (name === "Settings") return called(SETTINGS);
    if (name === SETTINGS && tasksShut) return SOURCES.tasks!;
    if (name === "Projects" && lost.length) return called(lost.at(-1)!.name);
    if ((name === "Missions" || name === "Sessions") && activity.length) return activity[0]!.name;
    return (name === SOURCES.roadmap && behindRoadmaps) || name;
  };
  const byName = (unread: Unread): Unread => unread.map((u) => ({ ...u, name: called(u.name) }));
  // The settings and the packs have their alert at Health. What keeps a single source from loading is said nowhere else.
  const atHealth = unread.some((u) => u.name === CONFIG || u.name === "Packs"), gaps = Object.values(SOURCE_GAPS);
  const waiting = numberOf(total.waiting, kindsLine(detail.waitingByKind), undefined, of(...ONE_NUMBER).filter((u) => !atHealth || !gaps.includes(u.reason)));

  return {
    timeZone,
    waiting: { ...waiting, note: [waiting.note, ...counts.unread.filter(ofGone).map(goneWords)].filter(Boolean).join(" · ") },
    overdue: numberOf(total.overdue, detail.oldestOverdue ? `oldest ${counted(daysBetween(detail.oldestOverdue, today), "day")}` : ""),
    dueToday: numberOf(total.dueToday, dueLine(total.dueToday, detail.dueToday), detail.perDay.due),
    failing: { ...numberOf(total.failingJobs, "", detail.perDay.failedRuns), latest: detail.latestFailure },
    projects,
    coming: work?.items ?? null,
    flow: flowOf(counts.flow),
    health,
    done: done.items,
    start: readFirstSteps(),
    missing: {
      numbers: byName([...[...of("tasks"), ...named].map((u) => ({ name: nameOf(u.source), reason: reasonOf(u) })), ...jobs]),
      projects: byName([...lost, ...(read && !read.ok && !lost.length ? [{ name: "Projects", reason: read.error }] : []), ...activity]),
      // Under the name of what is at fault, a roadmap only says what is missing of it.
      coming: byName((work?.unread ?? []).map((u) => (behindRoadmaps ? { ...u, reason: u.reason.replace(/^(The dated steps of the roadmap .+ are missing): something it uses, .+$/, "$1.") } : u))),
      // What keeps the failing jobs from being known counts for Health too.
      health: [...jobs, ...unread.filter((u) => u.name !== RUNS || !jobs.length)],
      // The Feed speaks of "some rows": on this page those are the ones of its last list.
      done: byName(done.unread).map((u) => ({ ...u, reason: u.reason.replace(/\bsome rows\b/, 'some rows of "Since yesterday"') })),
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
    ...(manifestIssues?.invalid ?? []).map(({ file, keys }) => ({ name: `Project ${keys[0] ?? file.split("/").at(-2)!}`, reason: `${file} can't be read or is not a valid project file, so this project is missing. Correct the file, then retry.` })),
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

/** The projects in which something is overdue, due today or to decide, in the order of the Projects list. The others are the ones that its
 *  first look has: no paused and no archived ones. */
function projectsOf(read: ProjectsRead, unsure: boolean): NonNullable<OverviewPage["projects"]> {
  const known = read.ok ? read.model.projects.map(listedProject) : [];
  const rows = known.filter((p) => p.weight > 0).sort((a, b) => b.weight - a.weight || (b.lastActivity ?? 0) - (a.lastActivity ?? 0));
  return { rows: rows.slice(0, MOST_PROJECTS), more: Math.max(0, rows.length - MOST_PROJECTS), quiet: known.filter((p) => p.status === "active" && p.weight <= 0).length, unsure: unsure || !read.ok };
}
