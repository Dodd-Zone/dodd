// Types for @dodd/lessons (the implementation is plain ESM in the .mjs files).

export type Category = "action" | "topic" | "behaviour" | "preference" | "reference";
export type LessonStatus = "active" | "superseded" | "retired";
export type Severity = "high" | "medium" | "low";
export type Guard = "ask" | "deny";

export interface Triggers {
  tools: string[];
  input: string[];
  prompt: string[];
  cwd: string[];
}

/** A usable lesson, as indexed (the fields the hooks and the dashboard need). */
export interface Lesson {
  id: string;
  title: string;
  summary: string;
  category: Category;
  status: LessonStatus;
  superseded_by: string | null;
  severity: Severity;
  always: boolean;
  guard: Guard | null;
  portable: boolean;
  sources: unknown[];
  tags: string[];
  created: string;
  last_verified: string;
  triggers: Triggers;
  /** Content path: vault/lessons/<id>/README.md */
  path: string;
  /** Served from its approved fields while a change or removal waits for approval. */
  pending?: "change" | "removal";
}

/** A lesson change waiting for approval in Review. */
export interface PendingApproval {
  id: string;
  /** new: not injected until approved; change: the approved fields are served; removal: still served; damaged: withheld */
  kind: "new" | "change" | "removal" | "damaged" | "too-large";
  /** Digest of the current activation fields (null: the file is gone or does not validate). */
  currentDigest: string | null;
  approvedDigest: string | null;
  approvedAt: string | null;
  title: string;
}

export interface ActivationStatus {
  /** none: no approval yet (no lesson is served); ok: approvals apply; corrupt: no lesson is served */
  status: "none" | "ok" | "corrupt";
  baselineAt?: string | null;
  error?: string;
  /** none: how many valid lessons are held back until the current set is approved */
  paused?: number;
}

export interface LessonProblem {
  id: string;
  errors: string[];
  warnings: string[];
}

export const CORE_ROOT: string;
export const LESSONS_DIR: string;
export const CATEGORIES: Category[];
export const STATUSES: LessonStatus[];
export const SEVERITIES: Severity[];
export const GUARDS: Guard[];
export const SUMMARY_MAX: number;
export const ID_RE: RegExp;
export const CAPS: { "session-start": number; prompt: number; tool: number };
export const HEADER: string;

export function today(now?: Date): string;
export function findWorkspace(cwd: string | null | undefined, env?: Record<string, string | undefined>): string | null;
export function parseFrontmatter(text: string): Record<string, unknown> | null;
export function validateLesson(fm: Record<string, unknown> | null, id: string, headerTooLarge?: boolean): { errors: string[]; warnings: string[] };
/** deadTools: a non-guard tool trigger that never fires (Edit/Write/MultiEdit run guards only); broadTool: a shell tool regex with no input. */
export function triggerLint(t?: { tools?: string[]; input?: string[]; prompt?: string[]; guard?: string | null; always?: boolean }): { deadTools: boolean; neverFires: boolean; broadTool: boolean };
export const ACTIVATION_PROBLEM_ID: string;
export function loadLessons(ws: string, opts?: { useCache?: boolean }): { lessons: Lesson[]; problems: LessonProblem[]; pending: PendingApproval[]; activation: ActivationStatus };
export function writeFileAtomic(file: string, text: string): void;
export function cwdMatches(lesson: Lesson, cwd: string): boolean;
export function alwaysSet(lessons: Lesson[], cwd: string): Lesson[];
export function matchPrompt(lessons: Lesson[], prompt: string, cwd: string): Lesson[];
/** The keywords of a prompt trigger that nearly every message has. */
export function broadPrompts(keywords: string[]): string[];
export function matchTool(lessons: Lesson[], toolName: string, toolInput: unknown, cwd: string): Lesson[];
export function commandSkeleton(command: string): string;
export function emptyMessages(command: string): string;
export function formatLessons(lessons: Lesson[], cap: number, opts?: { header?: string; extra?: string[] }): { text: string; ids: string[] };
export function externalImportsUnapproved(ws: string, opts?: { claudeJson?: string }): boolean;

export interface ActivationRecord { title: string; summary: string; category: string; status: string; superseded_by: string | null; severity: string; always: boolean; guard: Guard | null; triggers: Triggers }
export interface ApprovalEntry { digest: string; record: ActivationRecord; text: string; approvedAt: string }
export const APPROVAL_TEXT_MAX: number;
export function activationsFile(ws: string): string;
export function activationRecord(fm: Record<string, unknown>): ActivationRecord;
export function recordDigest(record: ActivationRecord): string;
export function entryProblem(entry: unknown): string | null;
export function readActivationState(ws: string, opts?: { read?: (file: string) => string }): { status: "none" } | { status: "ok"; baselineAt: string | null; lessons: Record<string, unknown> } | { status: "corrupt"; error: string };
export function readFileRetry(file: string, opts?: { read?: (file: string) => string; attempts?: number; waitMs?: number }): string;
export function currentLesson(ws: string, id: string): { id: string; exists: boolean; text: string | null; record: ActivationRecord | null; digest: string | null; errors: string[] };
export function lessonDigests(ws: string, id: string): { status: "none" | "ok" | "corrupt"; currentDigest: string | null; approvedDigest: string | null; exists: boolean; errors: string[] };
export class ActivationError extends Error {
  code: "bad-id" | "not-found" | "invalid" | "too-large" | "stale" | "corrupt" | "no-baseline" | "exists" | "refused";
  constructor(code: string, message: string);
}
export function approveLesson(ws: string, id: string, opts: { expectedCurrentDigest: string | null; expectedApprovedDigest: string | null; now?: Date }): { lesson: string; alreadyApproved: boolean; digest: string | null; removed?: boolean; approvedAt: string | null };
export interface PendingReview {
  id: string;
  kind: "new" | "change" | "removal" | "damaged" | "too-large";
  title: string;
  current: ActivationRecord | null;
  approved: ActivationRecord | null;
  /** The activation fields that differ between approved and current. */
  changed: string[];
  currentDigest: string | null;
  approvedDigest: string | null;
  approvedAt: string | null;
  /** Validation errors in the current file (it cannot be approved until they are fixed). */
  errors: string[];
}
export function pendingApprovals(ws: string): PendingReview[];
export function createBaseline(ws: string, committedOf: (id: string) => string | null, opts?: { now?: Date; replaceDamaged?: boolean; expected?: Record<string, string> }): { approved: string[]; pending: string[]; tooLarge: string[] };
export interface CurrentSetPreview { source: "head" | "files"; approve: { id: string; title: string; digest: string; uncommitted: boolean }[]; notInGit: string[]; tooLarge: string[]; invalid: string[]; texts: Map<string, string> }
export function currentSetPreview(ws: string): CurrentSetPreview;
export function previewCounts(p: CurrentSetPreview): string;
export function approveCurrentLessons(ws: string, opts: { expected: Record<string, string>; now?: Date }): { approved: string[]; pending: string[]; tooLarge: string[]; source: "head" | "files"; counts: string };
export function lessonNames(ws: string): string[];
export function gitPrefix(ws: string): string | null;
export function committedTexts(ws: string, prefix: string, names: string[]): Map<string, string>;

export interface FireEntry {
  at: string;
  session: string | null;
  agent: string | null;
  event: string;
  tool: string | null;
  cwd: string;
  lesson: string;
}
export function readFireLog(ws: string, opts?: { sinceMs?: number }): FireEntry[];
export function firedForSession(ws: string, sessionId: string): Set<string>;

// ---- edit
export function splitFrontmatter(text: string): { open: string; yaml: string; close: string; body: string } | null;
export function editFrontmatter(file: string, mutate: (doc: any, text: string) => void): Record<string, unknown>;
export function renderDoc(frontmatter: Record<string, unknown>, body?: string): string;

// ---- logs
export const SIGNAL_TYPES: string[];

// ---- session roots (session-roots.d.ts)
import type { SessionParent } from "./session-roots.js";
export * from "./session-roots.js";
export interface LogFile {
  file: string;
  rel: string;
  /** The parent's slug: the mission. */
  mission: string;
  parent: SessionParent;
  session: string;
  mtimeMs: number;
  size: number;
}
/** Each session folder's log: interaction-log.md, else a summary.md with `schema: 3`. */
export function listLogs(ws: string, opts?: { /** The beginning of a file, for a caller that has it already. */ headText?: (file: string) => string }): LogFile[];
/** Whether a summary.md head declares the lean log (`schema: 3`). */
export function isSchema3Summary(head: string): boolean;
export const SCHEMA3_SIGNALS_MAX: number;
export function readLog(
  file: string,
  lessonIds?: Set<string> | null,
): { parsed: { frontmatter: Record<string, unknown>; data: Record<string, unknown>; blocks: number; errors: string[] }; schema: 1 | 2 | 3; errors: string[]; warnings: string[] };

// ---- queue
export interface CandidateDraft {
  title: string;
  summary: string;
  category?: Category;
  severity?: Severity;
  id?: string;
  triggers?: Partial<Triggers>;
  detail?: string;
  portable?: boolean;
  always?: boolean;
  guard?: "ask" | "deny";
}
export type CandidateSuggestionAction = "accept" | "merge" | "reject" | "tool-fix" | "keep";
export const CANDIDATE_SUGGESTIONS: CandidateSuggestionAction[];
/** Advice next to a pending candidate (dodd:improve, lessons.mjs suggest): it decides nothing. */
export interface CandidateSuggestion {
  action: CandidateSuggestionAction;
  /** merge: the lesson id (it may be one another candidate's Accept will create). */
  target?: string;
  note: string;
  /** Suggested edits for Accept. */
  draft?: Partial<CandidateDraft>;
  by?: string;
  at: string;
}
export interface QueueItem {
  cid: string;
  status: "pending" | "deferred" | "accepted" | "merged" | "rejected" | "expired";
  source: { kind: "log" | "report" | "memory" | "migration" | "improve" | string; path: string; session?: string | null; date?: string | null; memFile?: string };
  draft: CandidateDraft;
  why: string;
  created: string;
  decidedAt?: string;
  /** "me": the owner's click in Review. Absent on older decisions and on those of the command line. */
  decidedBy?: "me";
  /** The owner's reason for a rejection. Private: it isn't in the tracked outcome. */
  decisionNote?: string;
  /** What the owner asked to change in one version of it; read it with changesAskedOf. */
  changesAsked?: ChangesAsked;
  /** Private opaque identity of a new rejection; absent on historical decisions. */
  rejectionOutcome?: { id: string };
  lesson?: string;
  memoryError?: string;
  suggestion?: CandidateSuggestion;
  /** A new source revision; the earlier item and its decision are preserved. */
  revises?: string;
  supersededBy?: string;
  sourceDigest?: string;
  expiresAt?: string;
  expiredAt?: string;
  /** Where an expired item was waiting: offered (pending) or held back (deferred). */
  expiredFrom?: "pending" | "deferred";
  /** When the weekly budget offered it (or Admit now did). Absent on items from before admission existed. */
  admittedAt?: string;
  /** The claim: a hash of the category and the normalised title; a facts candidate uses its cid. */
  claimKey?: string | null;
  /** Every sighting of the claim: one per source and draft. Absent on a queue nothing has read yet. */
  evidence?: QueueEvidence[];
  reopenedAt?: string;
  reopens?: number;
  /** Earlier expiries of a reopened item, and every note of the owner. */
  history?: ({ event: "expired"; at: string; from: "pending" | "deferred" } | ChangesAskedEvent)[];
}
/** `shown`: shownDigest of the version the note is about. */
export interface ChangesAsked { note: string; at: string; shown: string }
export interface ChangesAskedEvent { event: "changes-asked"; at: string; note: string }
export interface QueueEvidence {
  source: { kind: string; path: string; session: string | null; date: string | null };
  draftDigest: string;
  sourceDigest: string;
  at: string;
}
export interface IntakeError { path: string; error: string }
export interface IntakeStatus { at: string; errors: IntakeError[]; maxNewPerWeek?: number; expiryDays?: number }
export interface IssueLookup { status: "ok" | "error" | "skipped"; at: string; error?: string; lastSuccessAt?: string }
export type OpenProposalIssues = { number: number; title: string; url: string }[] & { lookup?: IssueLookup };
export interface Recurrence {
  key: string;
  path: string;
  session: string | null;
  date: string | null;
  claudeSession: string | null;
  fired: boolean | null;
  what: string;
  /** When the intake recorded it (escalations count only later ones). */
  recordedAt?: string;
}
export interface Queue {
  version: number;
  seen: Record<string, number>;
  items: QueueItem[];
  recurrences: Record<string, Recurrence[]>;
  escalations: Record<string, { rung: number; at: string }>;
  memoryBaseline: number | null;
  updated?: string;
  sourceIdentity?: number;
  sourceDigests?: Record<string, string>;
  intake?: IntakeStatus;
}
export const RUNGS: Record<number, string>;
export interface Escalation {
  lesson: string;
  title: string;
  rung: number;
  recurrences: number;
  afterFire: number;
  unfired: number;
  unknown: number;
  last: string | null;
  proposal: { next: number; reason: string; auto: boolean } | null;
}
export function readQueue(ws: string): Queue;
export function slugify(title: string): string;
export function addCandidate(ws: string, c: { source: QueueItem["source"]; draft: CandidateDraft; why?: string }, opts?: { now?: number; maxNewPerWeek?: number; expiryDays?: number }): QueueItem;
/** Offer one held-back candidate now, over the weekly budget; it counts in the window. */
export function admitCandidate(ws: string, cid: string, opts?: { now?: number } & ExpectedItem): QueueItem;
export const INTAKE_MAX_NEW_PER_WEEK: number;
export const INTAKE_WINDOW_DAYS: number;
/** The held-back items the budget allows now, in admission order (pure). */
export function admit(items: QueueItem[], opts?: { now?: number; max?: number; windowDays?: number }): QueueItem[];
/** The held-back items in the order they are admitted. */
export function heldOrder(items: QueueItem[]): QueueItem[];
export function claimKey(draft: { title?: string; category?: string }): string | null;
export function runIntake(ws: string, opts?: { memDir?: string | null; now?: number; maxNewPerWeek?: number; expiryDays?: number }): { logsRead: number; candidates: number; recurrences: number; memories: number; unknownLessons: number; /** held-back candidates offered this run */ admitted: number; /** held back after this run */ held: number; /** candidates that were the same claim as an item from another source */ claims: number; claimOf?: { cid: string; into: string; status: string }[]; reopened: number; errors: IntakeError[]; /** candidates from the session facts files (counted in candidates too) */ facts?: number };
export const FACTS_MIN_SESSIONS: number;
export const FACTS_WINDOW_DAYS: number;
export const FACTS_MAX_NEW: number;
export const CANDIDATE_EXPIRY_DAYS: number;
export function lessonFromCandidate(item: QueueItem, edits?: Partial<CandidateDraft>): { id: string; fm: Record<string, unknown>; body: string };
export function acceptCandidate(ws: string, cid: string, edits?: Partial<CandidateDraft>, opts?: ExpectedItem): { lesson: string; file: string; memoryError?: string; digest: string };
export function mergeCandidate(ws: string, cid: string, into: string, opts?: ExpectedMerge): { lesson: string; file: string; memoryError?: string };
export function rejectCandidate(ws: string, cid: string, opts?: { note?: string } & ExpectedItem & DecidedBy & QueueWait): { cid: string };
export function askCandidateChanges(ws: string, cid: string, note: string, opts?: ExpectedItem): QueueItem;
/** The shareable outcome input of a rejection with a private receipt (publish it with @dodd/core-lib/outcomes), or null. */
export function rejectionOutcomeOf(ws: string, cid: string): { store: "lesson"; id: string; seq: number; effect: "rejected"; at: string; subject: string; summary: string } | null;
export function suggestCandidate(ws: string, cid: string, suggestion: Omit<CandidateSuggestion, "at"> | null): QueueItem;
export function suggestCandidates(
  ws: string,
  entries: ({ cid: string } & (Omit<CandidateSuggestion, "at"> | { action: null }))[],
  opts?: { by?: string },
): { applied: number; errors: { cid: string | null; error: string }[] };
export function verifyLesson(ws: string, id: string): { lesson: string };
export function rungOf(lesson: Lesson): number;
export function escalationReport(ws: string, opts?: { lessons?: Lesson[]; queue?: Queue }): Escalation[];
export function applyEscalation(ws: string, id: string, next: number, opts?: { expectedDigest?: string }): { lesson: string; rung: number; digest: string };
export function escalatedRecord(record: ActivationRecord, next: number): ActivationRecord;
export function fireCounts(ws: string, days?: number): Record<string, number>;

// ---- memory
export const LESSON_MEMORY_TYPES: string[];
export function projectKey(dir: string): string;
export function memoryDirFor(dir: string, env?: Record<string, string | undefined>): string;

// ---- sources
export interface SourceEntry {
  kind: "path" | "link" | "url" | "text";
  value: string;
  lines: [number, number] | null | "invalid";
  digest: string | null;
  note: string | null;
  raw: unknown;
}
export interface SourceCheck {
  ok: boolean;
  problem: "missing" | "outside" | "out-of-range" | "changed" | "invalid" | "unresolved-link" | null;
  detail?: string;
  file?: string;
}
export function parseSources(value: unknown): SourceEntry[];
export function resolveSource(contentRoot: string, entry: SourceEntry, opts?: { linkExists?: ((name: string) => boolean) | null }): SourceCheck;
export function citeEntry(contentRoot: string, relPath: string, lines?: string | null): { path: string; digest: string; lines?: string };
export function sha256(buf: Buffer | string): string;

// ---- health
export const STALE_DAYS: number;
export const MEMORY_INDEX_LIMITS: { lines: number; bytes: number };
export interface KnowledgeHealth {
  generatedAt: string;
  staleDays: number;
  lessons: {
    count: number;
    problems: LessonProblem[];
    stale: { id: string; title: string; last_verified: string; days: number }[];
    deadSources: { id: string; source: string; problem: string | null; detail?: string }[];
    dangling: { id: string; superseded_by: string | null }[];
    duplicates: string[][];
  };
  knownIssues: { staleOpen: { id: string; title: string; status: string; firstSeen: string; lastSeen: string; days: number | null }[] };
  /** v3: lean summary.md logs. invalidV2 lists every log failing its schema (v2 or v3). */
  logs: { v1: number; v2: number; v3: number; invalidV2: { rel: string; errors: string[] }[] };
  vaultSources: { item: string; source: string; problem: string | null; detail?: string }[];
  instructions: {
    files: { file: string; bytes: number; missing: boolean; depth: number }[];
    missingImports: string[];
    importsUnapproved: boolean;
    /** Dodd's rules in this workspace, compared with the core's file; null without `core`, or when they can't be compared. */
    coreRules: "ok" | "twice" | "stale" | "newer" | "edited" | "missing" | null;
    claudeBytes: number;
    memoryIndex: { file: string; lines: number; bytes: number; overLimit: boolean } | null;
    alwaysLoadedBytes: number;
  };
}
export function knowledgeHealth(ws: string, opts?: { now?: number; memDir?: string; linkExists?: ((name: string) => boolean) | null; staleDays?: number; /** The core's folder. */ core?: string; /** For a caller that has the text of a file already. */ readText?: (file: string) => string }): KnowledgeHealth;
export function healthProblemCount(r: KnowledgeHealth): number;

// ---- the monthly maintenance review (review.mjs; docs/lessons.md, "The monthly maintenance review")
export const REVIEW_DAYS: number;
export const DEFAULT_STALE_MARKERS: string[];
export interface ProjectContextReviewDetail {
  registryPresent: boolean;
  discoveryTruncated: boolean;
  projects: { key: string; name?: string; registryPurpose: boolean; purpose?: string | null; kind?: string | null; owned: number; shared: number; relationships?: number }[];
  listed: { id: string; path: string; owner: string; sharedWith?: string[]; status: string }[];
}
export interface MaintenanceReview {
  generatedAt: string;
  days: number;
  health: KnowledgeHealth;
  escalations: Escalation[];
  lessons: {
    deadTriggers: { id: string; neverFires: boolean }[];
    broadTriggers: string[];
    neverFired: string[];
    mostSessions: { id: string; share: number }[];
    use: { id: string; fires: number; sessions: number; denies: number; asks: number; share30: number }[];
    sessions30: number;
  };
  queue: {
    pending: number;
    withSuggestion: number;
    old: { cid: string; title: string; days: number | null }[];
    duplicates: { cid: string; title: string }[][];
    coveredBy: { cid: string; title: string; lesson: string }[];
    orphanMemory: { cid: string; file: string }[];
    deadDrafts: { cid: string; title: string }[];
  };
  proposals: { pending: number; sent: number; old: number; withSuggestion: number; duplicates: { cid: string; title: string }[][]; finished: { cid: string; title: string; why: string }[]; issuesChecked: number };
  projects: {
    available: boolean;
    error?: string;
    untagged: { path: string; sessions: number; latest: string }[];
    registryPresent?: boolean;
    discoveryTruncated?: boolean;
    noPurpose?: string[];
    tasksButNoSources?: { key: string; openTasks: number }[];
    listedProblems?: { id: string; path: string; status: string }[];
    projects?: ProjectContextReviewDetail["projects"];
    sharedSources?: string[];
  };
  staleness: {
    files: number;
    markers: string[];
    hits: { path: string; line: number; marker: string; text: string }[];
    deadPaths: { path: string; line: number; target: string }[];
    memLinks: { file: string; link: string }[];
  };
  cleanup: { backups: { name: string; days: number; bytes: number }[]; noSummary: string[]; noReadme: string[]; unreadable: string[]; empty: string[]; large: { path: string; bytes: number }[] };
}
export function maintenanceReview(
  ws: string,
  opts?: { now?: number; days?: number; memDir?: string; staleMarkers?: string[]; projectDetail?: ProjectContextReviewDetail | null; issueStates?: Record<string, string> },
): MaintenanceReview;
export function reviewFindingCount(r: MaintenanceReview): number;
export function renderMaintenanceReview(r: MaintenanceReview, opts?: { date?: string }): string;
export function similarGroups<T>(items: T[], titleOf: (item: T) => string, min?: number): T[][];
export function parseKnownIssues(text: string): { id: string; title: string; status: string; firstSeen: string; lastSeen: string }[];

// ---- proposals (improvement ideas from sessions; docs/shipping.md "Ideas from sessions")
export type Layer = "core" | "pack" | "workspace" | "lesson" | "unsure";
export const LAYERS: Layer[];
export const IMPROVEMENT_SUMMARY_MAX: number;
export const IMPROVEMENT_DETAIL_MAX: number;
export interface ImprovementDraft {
  title: string;
  summary: string;
  layer: Layer;
  evidence: string[];
  /** The longer case: what to change, where, why, how to check it (at most IMPROVEMENT_DETAIL_MAX chars). */
  detail?: string;
}
export function validateImprovement(c: unknown): string[];
export function listReports(ws: string): { file: string; rel: string; mtimeMs: number }[];
/** Every session folder's report.md. */
export function listSessionReports(ws: string): { file: string; rel: string; session: string; mtimeMs: number }[];
/** The file also has "deferred": over the weekly limit, held back until a place is free (heldProposals). No page shows those. */
export type ProposalStatus = "pending" | "issue" | "task" | "lesson" | "merged" | "rejected" | "done";
export type ProposalSuggestionAction = "done" | "merge" | "issue" | "task" | "lesson" | "reject" | "keep";
export const PROPOSAL_SUGGESTIONS: ProposalSuggestionAction[];
/** Advice next to an open proposal (dodd:improve, proposals.mjs suggest): it decides nothing. */
export interface ProposalSuggestion {
  action: ProposalSuggestionAction;
  /** merge: the proposal cid to merge into. */
  target?: string;
  note: string;
  by?: string;
  at: string;
}
export interface ProposalMention {
  cid: string;
  path: string;
  date: string | null;
}
export interface ProposalItem {
  cid: string;
  key: string;
  status: ProposalStatus;
  source: { kind: "log" | "report" | "summary" | string; path: string; session?: string | null; date?: string | null };
  draft: ImprovementDraft;
  mentions: ProposalMention[];
  created: string;
  /** When the weekly limit offered it (or `proposals.mjs admit` did). Absent on ideas from before there was one. */
  admittedAt?: string;
  decided?: string;
  /** "me": the owner's click in Review (a rejection). Absent on older decisions and on those of the command line. */
  decidedBy?: "me";
  /** What the owner asked to change in one version of it; read it with changesAskedOf. */
  changesAsked?: ChangesAsked;
  /** Every note of the owner. */
  history?: ChangesAskedEvent[];
  /** done: `was` is the status before (issue, task), `prev` the earlier ref it replaced. */
  outcome?: { ref?: string; note?: string; was?: ProposalStatus; prev?: string };
  /** An open issue in the core repo with the same idea, found by the intake. */
  openIssue?: string;
  /** An attempt to open its issue whose result isn't recorded: the issue may exist. */
  posting?: { id: string; at: string; repo: string; title: string };
  suggestion?: ProposalSuggestion;
  revises?: string;
  supersededBy?: string;
  sourceDigest?: string;
  possibleDuplicates?: string[];
  issueLookup?: IssueLookup;
}
export interface ProposalQueue {
  version: number;
  seen: Record<string, number>;
  items: ProposalItem[];
  backfilled: string | null;
  updated?: string;
  sourceIdentity?: number;
  sourceDigests?: Record<string, string>;
  intake?: IntakeStatus;
  issueLookup?: IssueLookup;
}
export interface GhResult {
  status: number | null;
  stdout: string;
  stderr: string;
}
export function readProposals(ws: string): ProposalQueue;
export function ideaKey(title: string): string;
export function summaryImprovements(text: string): { title: string; summary: string }[];
export function runProposalsIntake(ws: string, opts?: { backfill?: boolean; openIssues?: ({ title: string; url?: string; number?: number }[] & { lookup?: IssueLookup }) | null; now?: number; maxNewPerWeek?: number }): ProposalsIntake;
export interface ProposalsIntake {
  read: number; added: number; mentions: number; fromSummaries: number;
  /** Offered for a decision in this run, held back in all, and the held back ones that this run collected. */
  offered: number; held: number; heldNew: { cid: string; title: string; until: string }[];
  maxNewPerWeek: number;
  errors: IntakeError[];
}
/** The held back ideas in the order they are offered; `until` says in words when each gets a place at the earliest. */
export function heldProposals(q: ProposalQueue, opts?: { now?: number; maxNewPerWeek?: number }): { item: ProposalItem; until: string }[];
/** One line for each idea of an intake run that was held back. */
export function heldBackLines(counts: ProposalsIntake): string[];
/** What to tell an agent about the ideas in the log it just wrote (`rel` under content/) that are over the limit; null: none. */
export function newIdeasHeldBack(ws: string, rel: string, parsed: ParsedLog, opts?: { now?: number }): string | null;
/** Offer one held back idea now, over the weekly limit; it counts in the window. */
export function admitProposal(ws: string, cid: string, opts?: { now?: number }): ProposalItem;
export function rejectProposal(ws: string, cid: string, note?: string, opts?: ExpectedItem & DecidedBy & QueueWait): ProposalItem;
export function askProposalChanges(ws: string, cid: string, note: string, opts?: ExpectedItem): ProposalItem;
export function mergeProposal(ws: string, cid: string, into: string, opts?: ExpectedMerge): ProposalItem;
export function proposalToLesson(ws: string, cid: string, edits?: { title?: string; summary?: string }, opts?: ExpectedItem): ProposalItem;
/** `task`: a task's id, or a function that makes the task from the stored idea, in the queue's lock. */
export function proposalToTask(ws: string, cid: string, task: string | ((item: ProposalItem) => string), opts?: ExpectedItem): ProposalItem;
/** Record that an idea is built (from pending, issue or task). `expectedSent`: the "sent-proposal" digest of one shown with its issue or task. */
export function markProposalDone(ws: string, cid: string, opts?: { note?: string; ref?: string; expectedSent?: string } & ExpectedItem): ProposalItem;
export function suggestProposal(ws: string, cid: string, suggestion: Omit<ProposalSuggestion, "at"> | null): ProposalItem;
export function suggestProposals(
  ws: string,
  entries: ({ cid: string } & (Omit<ProposalSuggestion, "at"> | { action: null }))[],
  opts?: { by?: string },
): { applied: number; errors: { cid: string | null; error: string }[] };
export function proposalIssue(item: ProposalItem, opts?: { title?: string; summary?: string; instance?: string; instanceKind?: string | null }): { title: string; body: string };
export function proposalToIssue(
  ws: string,
  cid: string,
  opts: {
    repo: string | null;
    runGh: (args: string[]) => GhResult;
    scan: (text: string) => { findings: number; lines: string[] };
    instanceKind?: string | null;
    force?: boolean;
    title?: string;
    summary?: string;
    instance?: string;
    /** issueDigest of the previewed text: another text isn't posted. */
    expectedText?: string;
    /** The `attempt` of a POSTING_UNKNOWN error, after the owner has confirmed it: post again. */
    again?: string;
  } & ExpectedItem & QueueWait,
): ProposalItem;
/** An earlier attempt to post the idea without a recorded result: posting it again takes its `attempt` as `again`. */
export function unansweredPosting(item: ProposalItem, repo: string | null): { attempt: string; issues: string; words: string } | null;
export function issueDigest(issue: { repo: string | null; title: string; body: string }): string;
export function openProposalIssues(repo: string | null, runGh: (args: string[]) => GhResult): OpenProposalIssues;
export function repoFromRemote(url: string | null | undefined): string | null;

// ---- a decision applies to the item as it was shown (shown-state.mjs)
/** `expected`: shownDigest of the item as it was shown. Left out: nothing is compared. */
export interface ExpectedItem { expected?: string }
/** `expectedInto`: the same for what it is merged into ("lesson-target", "proposal-target"). */
export interface ExpectedMerge extends ExpectedItem { expectedInto?: string }
export function shownDigest(kind: "candidate", stored: QueueItem): string;
export function shownDigest(kind: "proposal" | "proposal-target" | "sent-proposal", stored: ProposalItem): string;
/** `stored`: the text of the lesson's README.md. */
export function shownDigest(kind: "lesson-target", stored: string): string;
export class ShownStateError extends Error {
  reason: "changed" | "decided";
  /** When it was decided; null when the store keeps no time. */
  at: string | null;
  constructor(reason: "changed" | "decided", message: string, at?: string | null);
}
export function assertShown(kind: "candidate", item: QueueItem | undefined, expected: string | undefined): void;
export function assertShown(kind: "proposal" | "sent-proposal", item: ProposalItem | undefined, expected: string | undefined): void;
export function assertTarget(kind: "lesson-target", stored: string | null | undefined, expected: string | undefined): void;
export function assertTarget(kind: "proposal-target", stored: ProposalItem | undefined, expected: string | undefined): void;

// ---- the owner's notes (owner-notes.mjs)
/** The longest note or reason, in characters; a longer one is refused, never cut. */
export const NOTE_MAX: number;
/** Only the dashboard's own route gives it, after its check that the request is the owner's click. */
export interface DecidedBy { decidedBy?: "me" }
/** How long to wait for the queue's lock (10 seconds when left out). Still locked then: an error with the code "QUEUE_LOCKED". */
export interface QueueWait { waitMs?: number }
/** What the owner asked to change in the item as it is now; null once it is another version. */
export function changesAskedOf(kind: "candidate", item: QueueItem | undefined): { note: string; at: string } | null;
export function changesAskedOf(kind: "proposal", item: ProposalItem | undefined): { note: string; at: string } | null;

// ---- secrets (secrets.mjs): credential shapes for text written into the workspace or machine state
export const SECRET_RULES: { id: string; re: RegExp; find?: (text: string) => { id: string; start: number; end: number }[] }[];
export const KEY_VALUE_RE: RegExp;
export function findSecrets(text: string): { rule: string; line: number; kind: "secret" | "key-value" }[];
export function redactSecrets(text: string): string;

// ---- session facts (facts.mjs): <workspace>/.dodd/sessions/<session>/facts.jsonl
export interface FactSig { tool: string; sig: string; n: number }
export interface Facts {
  tools: Record<string, number>;
  skills: Record<string, number>;
  agents: Record<string, number>;
  errors: FactSig[];
  denied: FactSig[];
  retries: { tool: string; n: number }[];
  compactions: { trigger: string | null; preTokens: number | null }[];
}
export interface FactsRecord extends Facts {
  v: number;
  at: string;
  session: string;
  harness: string;
  event: string;
  from: number;
  to: number;
  lessons: string[];
}
export const FACTS_VERSION: number;
export const FACTS_READ_MAX: number;
export function signature(text: string): string;
export function extractFacts(text: string, opts?: { notFailures?: string[] }): Facts;
export function factsDir(ws: string, sessionId: string): string;
export function collectFacts(ws: string, opts: { sessionId: string; transcriptPath: string; harness?: string; event?: string; now?: Date }): FactsRecord | null;
export function listFacts(ws: string, opts?: { sinceIso?: string | null }): { session: string; records: FactsRecord[] }[];
export function aggregateFacts(
  list: { session: string; records: FactsRecord[] }[],
  opts?: { minSessions?: number },
): {
  sessions: number;
  tools: Record<string, number>;
  skills: Record<string, number>;
  agents: Record<string, number>;
  compactions: number;
  retries: number;
  lessons: Record<string, number>;
  errors: (FactSig & { sessions: number })[];
  denied: (FactSig & { sessions: number })[];
};

// ---- session home (session-home.mjs): where a session's log goes; shared by session_log_write and the checkpoint hook
export const SESSION_FILES_WITH_ID: string[];
export function checkpointFile(ws: string, sessionId: string): string;
export function findSessionFolder(contentDir: string, sessionId: string, opts?: { home?: string | null; noLinks?: boolean }): import("./session-roots.js").SessionFolder | null;
export const GENERAL_MISSION: string;
export const GENERAL_MISSION_README: string;
export function parseHome(home: string): { kind: "mission"; home: string; sessions: string } | null;
export function resolveParentLink(contentDir: string, link: string): { kind: "mission"; home: string; sessions: string } | null;
export function resolveSessionHome(
  ws: string,
  opts: { sessionId: string; home?: string | null; task?: string | null; depth?: number },
): { kind: string; home: string; sessions: string; folder?: import("./session-roots.js").SessionFolder; elsewhere?: import("./session-roots.js").SessionFolder; general?: boolean; why: string };
export function newSessionFolderName(contentDir: string, sessionsRel: string, opts: { date: string; slug?: string | null; sessionId: string }): string;
export function isWritableSessionFolder(rel: string): boolean;

// ---- logs: parse and validate one log's text
export interface ParsedLog { frontmatter: Record<string, unknown>; data: Record<string, unknown>; blocks: number; errors: string[] }
export function parseLog(text: string): ParsedLog;
export function validateLog(parsed: ParsedLog, lessonIds?: Set<string> | null): { schema: 1 | 2 | 3; errors: string[]; warnings: string[] };

// ---- checkpoint (checkpoint.mjs): the local pre-compaction checkpoint
export const CHECKPOINT_MAX: number;
export const CHECKPOINT_SUMMARY_MAX: number;
export const CHECKPOINT_ENTRIES: number;
export const CHECKPOINT_INSTRUCTION: string;
export function redactForCheckpoint(text: string): string;
export function transcriptTouches(transcriptPath: string): { files: string[]; tasks: string[]; prs: string[] };
export function writeCheckpoint(
  ws: string,
  opts: { sessionId: string; harness?: string; trigger?: string | null; summary?: string | null; transcriptPath?: string | null; event?: string; now?: Date },
): { file: string; entries: number; bytes: number } | null;
