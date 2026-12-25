// What the page of one roadmap shows, and how it counts it (frame 0055). Pure and client-safe; the read is in lib/pages/roadmap.ts.
// Every number of the page comes from here or from the store's own counts over the same steps: a dropped step is in none of them,
// except where the steps of "All" are drawn. Pinned by scripts/roadmap-page.selftest.ts.

import type { RoadmapItemStatus } from "@dodd/roadmaps/types";
import type { StatusName } from "@dodd/ui";
import type { CleanHtml } from "@dodd/ui/document/html";

/** The status of a roadmap, as its page and the Library say it. A word that is not among them stands as it is. */
export const ROADMAP_STATUS: Record<string, { kind: StatusName; label: string }> = {
  active: { kind: "active", label: "Active" }, draft: { kind: "todo", label: "Draft" }, complete: { kind: "done", label: "Complete" },
  "on-hold": { kind: "waiting", label: "On hold" }, archived: { kind: "off", label: "Archived" },
};

export type StepStatusFilter = "open" | "done" | "all";
export const STEP_FILTERS: { value: StepStatusFilter; label: string }[] = [{ value: "open", label: "Open" }, { value: "done", label: "Done" }, { value: "all", label: "All" }];

export interface PrLink {
  href: string;
  number: number;
  /** Absent: never checked. */
  state?: string;
  draft?: boolean;
  checkedAt?: string;
}

export interface Step {
  /** "<stream id>:<step id>", as the ties key it after the roadmap's slug; a step without an id has none. */
  tie: string | null;
  title: string;
  status: RoadmapItemStatus;
  task?: { id: string; key?: string; /** Why its file says nothing: it can't be read, or it is not there. */ lost?: string };
  owner?: "me" | "ai";
  /** The task's day, else the step's own. */
  due?: string;
  /** Waited on something, and everything it waited on is now closed. */
  ready: boolean;
  note?: string;
  /** Its status disagrees with its task, in words. */
  drift?: string;
  /** Done, and its note does not say what was checked. */
  unproven: boolean;
  waitsOn: string[];
  prs: PrLink[];
  /** Its other links. */
  links: { href: string; label: string }[];
  /** Links that are no address, such as a file of the workspace: shown as text. */
  files: string[];
}
export interface Section {
  id: string;
  title: string;
  html: CleanHtml | null;
  file?: string;
  open: boolean;
  error?: string;
}
export interface Phase {
  anchor: string;
  /** Empty: the only phase of its stream, which has no heading. */
  title: string;
  steps: Step[];
}
export interface Stream {
  id: string;
  anchor: string;
  title: string;
  /** It can't be read: why, without a path of this computer. It has no steps then. */
  error?: string;
  /** What to do about a file that can't be read. */
  advice?: "Check" | "Correct";
  mission?: { title: string; href: string };
  summary?: string;
  /** Its "Next" list. */
  next: CleanHtml | null;
  sections: Section[];
  phases: Phase[];
  done: number;
  total: number;
  /** When its file last changed, where that is more than two days ago. */
  stale?: string;
}

export const anchorPart = (id: string) => id.replace(/[^a-zA-Z0-9_-]+/g, "-");
/** Where a stream stands on this page: the id of its section, and the end of an address that leads there. */
export const streamAnchor = (id: string) => `stream-${anchorPart(id)}`;
export const phaseAnchor = (stream: string, phase: string) => `phase-${anchorPart(stream)}-${anchorPart(phase)}`;

export const isOpenStep = (s: Pick<Step, "status">) => s.status !== "done" && s.status !== "dropped";
export const stepsOf = (stream: Stream): Step[] => stream.phases.flatMap((p) => p.steps);

const DAY = 86_400_000;
/** The days a step is past its day; 0 when it is not late. `today` is the workspace's day, "2026-12-23". */
export function lateDays(step: Pick<Step, "status" | "due">, today: string): number {
  if (!isOpenStep(step) || !step.due || !/^\d{4}-\d{2}-\d{2}/.test(step.due)) return 0;
  const days = Math.round((Date.parse(today) - Date.parse(step.due.slice(0, 10))) / DAY);
  return days > 0 ? days : 0;
}

/** What a step's mark says: a waiting or blocked step says that before it says that it is late. */
export type StepMark = RoadmapItemStatus | "late";
/** A step says the same on its roadmap and at its mission. */
export const STEP_MARK: Record<StepMark, { kind: StatusName; label: string }> = {
  done: { kind: "done", label: "Done" }, doing: { kind: "running", label: "Doing" }, waiting: { kind: "waiting", label: "Waiting" },
  late: { kind: "late", label: "Late" }, blocked: { kind: "blocked", label: "Blocked" }, todo: { kind: "todo", label: "To do" }, dropped: { kind: "skipped", label: "Dropped" },
};
export const markOf = (step: Pick<Step, "status" | "due">, today: string): StepMark =>
  (step.status === "todo" || step.status === "doing") && lateDays(step, today) ? "late" : step.status;

/** The parts of a stream's bar: done, in progress, waiting or late, blocked, and the rest open. A dropped step is in none. */
export function barOf(stream: Stream, today: string, held?: (step: Step) => boolean) {
  // A step that a question holds is waiting, as its mark says, not in progress.
  const marks = stepsOf(stream).filter((s) => s.status !== "dropped").map((s) => (held?.(s) && isOpenStep(s) ? "waiting" : markOf(s, today)));
  const is = (...wanted: StepMark[]) => marks.filter((m) => wanted.includes(m)).length;
  return { total: stream.total, done: stream.done, running: is("doing"), waiting: is("waiting", "late"), blocked: is("blocked") };
}

/** Whether a step is drawn under the toolbar's filter and search. */
export function matches(step: Step, status: StepStatusFilter, q: string): boolean {
  if (status === "open" && !isOpenStep(step)) return false;
  if (status === "done" && step.status !== "done") return false;
  if (!q) return true;
  const hay = [step.title, step.note, step.task?.key, step.task?.id, ...step.prs.map((p) => `#${p.number}`)].filter(Boolean).join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).every((word) => hay.includes(word));
}

/** "5 streams · 33 open steps". */
export function totalWords(streams: readonly Stream[], open: number): string {
  return `${streams.length} ${streams.length === 1 ? "stream" : "streams"} · ${open} open ${open === 1 ? "step" : "steps"}`;
}

/** The words of a pull request's tag. "as of" only for a state that can still change and is older than a day. */
export function prWords(pr: PrLink, now: number, ago: (iso: string) => string): string {
  if (!pr.state) return `PR #${pr.number} not checked`;
  const word = pr.draft && pr.state === "open" ? "draft" : pr.state;
  const old = pr.state !== "merged" && pr.checkedAt && now - Date.parse(pr.checkedAt) > DAY;
  return `PR #${pr.number} ${word}${old ? `, as of ${ago(pr.checkedAt!)}` : ""}`;
}

/** The section a link of the task panel leads to on this page, to be followed once the task is closed. Not for a link that keeps the task open
 *  (`?task=`, as a plain `#…` link written into its text does): that one is followed at once, and again would leave the step that was opened. */
export function sectionAfterClose(href: string, pathname: string): string | null {
  if (!URL.canParse(href)) return null;
  const a = new URL(href);
  return a.pathname === pathname && !a.searchParams.has("task") && /^#(stream|phase)-/.test(a.hash) ? a.hash.slice(1) : null;
}
export const driftWords = (n: number) => `Drifting: ${n} ${n === 1 ? "step" : "steps"}`;
export const driftTip = (n: number) => (n === 1 ? "1 step says something else than its task. Press to go to it." : `${n} steps say something else than their tasks. Press to go through them.`);
/** The steps that disagree with their task, in the order of the page: where a press on the warning leads. */
export const driftingSteps = (streams: readonly Stream[]) => streams.flatMap((stream) => stepsOf(stream).filter((s) => s.drift).map((step) => ({ stream, step })));
