import type { WaitingTally } from "./waiting.ts";

/** `dropped`: decided against. It is neither done nor open, and no count treats it as progress. */
export type RoadmapItemStatus = "done" | "doing" | "waiting" | "blocked" | "todo" | "dropped";

export type RoadmapKind = "program" | "phased-migration" | "release-train" | "milestone-timeline";

export type RoadmapViewType = "phases" | "timeline" | "matrix" | "dependencies";

export interface RoadmapTaskQuery {
  project?: string;
  labels?: string[];
  owner?: "me" | "ai";
  includeClosed?: boolean;
}

export interface RoadmapStreamItem {
  id?: string;
  step?: string;
  title: string;
  status: RoadmapItemStatus;
  owner?: "me" | "ai";
  task?: string;
  note?: string;
  links?: string[];
  due?: string;
  scheduled?: string;
  depends_on?: string[];
  blocked_by?: string[];
  /** `depends_on` / `blocked_by` entries that are neither text nor a number (a mapping, a list, true),
   *  as YAML text: each is a blocker that never resolves. */
  invalid_refs?: string[];
  dimensions?: Record<string, string>;
}

export interface RoadmapPhase {
  id: string;
  title: string;
  items: RoadmapStreamItem[];
  query?: RoadmapTaskQuery;
}

export interface RoadmapOwnerAction {
  title: string;
  why?: string;
  task?: string;
  stream?: string;
}

export interface RoadmapMilestone {
  id: string;
  title: string;
  date: string;
  items?: string[];
  note?: string;
}

export interface RoadmapCustomSection {
  id: string;
  title: string;
  markdown: string;
  file?: string;
  open: boolean;
  error?: string;
}

export interface RoadmapStream {
  id: string;
  title: string;
  session?: string;
  mission?: string;
  updated?: string;
  summary?: string;
  phases: RoadmapPhase[];
  owner_actions?: RoadmapOwnerAction[];
  next?: string[];
  sections?: RoadmapCustomSection[];
  error?: string;
}

export interface StatusCounts {
  done: number;
  doing: number;
  waiting: number;
  blocked: number;
  todo: number;
  /** Dropped steps. Not part of `total` or `pct`. */
  dropped: number;
  /** Every step that is not dropped. */
  total: number;
  pct: number;
}

export interface LinkedTaskSnapshot {
  id: string;
  key?: string;
  title: string;
  status: string;
  category: string;
  owner: "me" | "ai";
  due?: string;
  scheduled?: string;
  pr?: string;
  branch?: string;
}

export interface LiveWorkerSnapshot {
  session: string;
  harness: string;
  state: string;
  branch?: string;
  doing?: string;
}

export interface PrStatusSnapshot {
  state: string;
  draft?: boolean;
  /** When the state was asked for, ISO 8601. */
  checkedAt?: string;
}

/** One thing a step waits for (its `depends_on` and `blocked_by` entries), with where it stands now. */
export interface RoadmapBlocker {
  /** As written in the stream file: a step id or number, `<stream>:<step>`, a task id (T-0042) or a task
   *  key (CSA-12). An entry that is not text or a number shows as its YAML text. */
  ref: string;
  kind: "task" | "step" | "unknown";
  /** The task or step title, when the ref resolved. */
  title?: string;
  /** The task's status id or the step's effective status. */
  status?: string;
  /** Closed (a task in the closed category) or done (a step). An unknown, invalid, ambiguous or
   *  self-naming ref is never resolved, and neither is one that was dropped: the step may still need it. */
  resolved: boolean;
  /** Why the ref cannot resolve: it names nothing, is not a reference, names this step itself, or
   *  matches more than one task or step. */
  reason?: string;
}

export interface ResolvedRoadmapItem extends RoadmapStreamItem {
  effectiveStatus: RoadmapItemStatus;
  /** Each declared blocker with its current state; absent when the step declares none. */
  blockers?: RoadmapBlocker[];
  /** Derived, never written to the file: the step waited on something (it is stored blocked, or lists blockers),
   *  every blocker is now closed or done, and the step is not started or finished. A step stored as blocked
   *  whose blockers all closed reports `todo` as its effective status. */
  ready?: boolean;
  drift?: string;
  /** Done, but its note has no `Proof:` part (hasProof). Never set on a query row, which has no note. */
  unproven?: boolean;
  linkedTask?: LinkedTaskSnapshot;
  liveWorker?: LiveWorkerSnapshot;
  linkStates?: Record<string, PrStatusSnapshot>;
}

export interface ResolvedRoadmapPhase {
  id: string;
  title: string;
  items: ResolvedRoadmapItem[];
  counts: StatusCounts;
  complete: boolean;
}

export interface ResolvedRoadmapStream {
  id: string;
  title: string;
  session?: string;
  mission?: string;
  updated?: string;
  stale: boolean;
  summary?: string;
  next: string[];
  phases: ResolvedRoadmapPhase[];
  ownerActions: RoadmapOwnerAction[];
  sections: RoadmapCustomSection[];
  counts: StatusCounts;
  /** Steps that are ready (ResolvedRoadmapItem.ready). */
  readyCount: number;
  liveWorker?: LiveWorkerSnapshot;
  error?: string;
}

export interface RoadmapWaitingItem {
  kind: "action" | "decision";
  streamId?: string;
  streamTitle?: string;
  title: string;
  why?: string;
  task?: string;
  taskKey?: string;
  taskStatus?: string;
  taskTitle?: string;
  decisionId?: string;
  /** The answer precondition the page shows (answerPreconditionOf); sent back when answering. */
  decisionExpected?: string;
  options?: string[];
}

export interface ResolvedRoadmap {
  slug: string;
  id: string;
  title: string;
  status: string;
  kind: RoadmapKind;
  defaultView: RoadmapViewType;
  views: RoadmapViewType[];
  summary?: string;
  updated?: string;
  /** The project the roadmap belongs to, as its canonical key: `project:` in roadmap.yaml, else in the README's
   *  frontmatter; with neither, the one project all its missions share. Absent when that is no registered
   *  project or more than one: never a guess. */
  project?: string;
  missions: string[];
  milestones: RoadmapMilestone[];
  sections: RoadmapCustomSection[];
  streams: ResolvedRoadmapStream[];
  waitingOnOwner: RoadmapWaitingItem[];
  /** Owner actions whose task is closed. They no longer count as waiting: remove each one, or point it at an open
   *  task when the owner still has something to do. */
  staleOwnerActions: RoadmapWaitingItem[];
  counts: StatusCounts;
  driftCount: number;
  /** Steps that are ready across every stream. */
  readyCount: number;
  /** Steps that are done without proof (ResolvedRoadmapItem.unproven). */
  unprovenCount: number;
  /** Set on an active roadmap where nothing has moved for STALLED_MS: when it last did. */
  stalledSince?: string;
  mtime: number;
  error?: string;
  /** No `project:` is written, and what would say it (a file of the roadmap, a mission) can't be read. */
  projectUnread?: boolean;
}

/** A stream that can't be read. */
export interface RoadmapStreamError {
  stream: string;
  /** Relative to the roadmap's folder; absent for a stream that stands in roadmap.yaml itself. */
  file?: string;
  /** Never holds an absolute path of this machine. */
  reason: string;
}

export interface RoadmapSummary {
  slug: string;
  title: string;
  status: string;
  kind: RoadmapKind;
  summary?: string;
  updated?: string;
  /** ResolvedRoadmap.project. */
  project?: string;
  /** ResolvedRoadmap.projectUnread. */
  projectUnread?: boolean;
  streamCount: number;
  streams: { id: string; title: string; pct: number }[];
  /** Owner actions and open questions: tallyWaiting (waiting.ts) over the roadmap's waitingOnOwner. */
  waiting: WaitingTally;
  /** waiting.total. */
  waitingCount: number;
  /** The open questions among them, so a question on a task two roadmaps use counts once across roadmaps. */
  waitingDecisionIds?: string[];
  driftCount: number;
  readyCount: number;
  unprovenCount: number;
  /** Set on an active roadmap where nothing has moved for STALLED_MS: when it last did. */
  stalledSince?: string;
  counts: StatusCounts;
  mtime: number;
  error?: string;
  /** One entry per stream with an error; absent when every stream can be read. */
  streamErrors?: RoadmapStreamError[];
}

export interface RoadmapHealthProblem {
  slug: string;
  kind: "error" | "missing-task" | "stale-stream" | "stale-action" | "unknown-project";
  message: string;
  streamId?: string;
  taskId?: string;
}
