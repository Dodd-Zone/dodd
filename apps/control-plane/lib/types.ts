// Shared client/server types for the control-plane UI. These mirror the JSON
// shapes the /api/* routes return (and the Express src/routes/* responses the
// vanilla frontend consumed), so the React Library page is wired to the same
// contract. Kept framework-agnostic: importable from server components and
// client components alike.

// ----- Job run-state (Pulse) -----
// These mirror the @dodd/jobs / @dodd/run-state shapes the /api/jobs* routes
// return. Kept independent of @dodd/jobs on purpose — the client types must not
// pull a server-only package into the browser bundle.

export type JobRunTrigger = "cron" | "manual" | "catchup";
export type JobRunStatus = "running" | "success" | "failed" | "skipped";

// One execution attempt (run-state job_runs row).
export interface JobRunRow {
  id: number;
  jobName: string;
  trigger: JobRunTrigger;
  startedAt: string;
  endedAt: string | null;
  status: JobRunStatus;
  exitCode: number | null;
  durationMs: number | null;
  logPath: string | null;
  tokensEstimate: number | null;
  error: string | null;
  // success-but-incomplete: completed cleanly yet hit >=1 permission denial.
  degraded: boolean;
  // claude total_cost_usd (0 for node runs; null when unknown).
  costUsd: number | null;
  // Tools the run was denied.
  deniedTools: string[] | null;
}

export type JobRunOutcome = "completed" | "failed" | "interrupted" | "refused" | "missed" | "skipped" | "running";

// One run as the tick strip sees it (@dodd/jobs RunBrief).
export interface JobRunBrief {
  id: number;
  status: JobRunStatus;
  /** What happened, kept apart (@dodd/jobs runOutcome). */
  outcome?: JobRunOutcome;
  /** Interrupted by a stop with its process cleanup not verified (leftover processes may run). */
  cleanupNotVerified?: boolean;
  /** Refused because the run lock was busy: nothing ran, and it is not a failure. */
  lockBusy?: boolean;
  degraded: boolean;
  trigger: JobRunTrigger;
  startedAt: string;
  durationMs: number | null;
  costUsd: number | null;
  deniedTools: string[] | null;
}

// The @dodd/jobs JobWithState attached to each /api/jobs row (or null when the
// run-state store is cold / unavailable).
export interface JobState {
  name: string;
  /** summary: one sentence on what the job does for the user (config display.summary); category: the kind of work (display.category, or jobs.<name>.category); group: the context, the jobs that belong together (jobs.<name>.group, else display.group, else the module). */
  display: { name: string; label: string; color: string; summary?: string; category?: string; group?: string };
  /** The definition's description: how the job works. */
  description?: string | null;
  runner: string;
  managedBy: string;
  enabled: boolean;
  cron: string | null;
  timezone?: string;
  /** The zone of definedCron, when nothing overrides it. */
  definedTimezone?: string;
  lastRun: JobRunRow | null;
  lastSuccessAt: string | null;
  nextDueAt: string | null;
  graceMin: number;
  late: boolean;
  // Last 20 runs, oldest first.
  recent: JobRunBrief[];
  last30d: { runs: number; failed: number; degraded: number; costUsd: number; costUnknown: number; outcomes?: Record<JobRunOutcome, number>; cleanupNotVerified?: number };
  /** dodd.config.yaml jobs.<name>.cron (edited in Pulse), or null for the definition's schedule. */
  scheduleOverride?: string | null;
  timezoneOverride?: string | null;
  /** dodd.config.yaml jobs.<name>.note: why the job is set as it is here (why it is off, say). */
  note?: string | null;
  definedCron?: string | null;
  /** Why the override cannot schedule the job, or null. */
  scheduleError?: string | null;
  /** Failed runs in a row back to the last success. */
  consecutiveFailures?: number;
  agent?: { harness: string; model: string; reasoningEffort?: string; promptFile: string };
}

// GET /api/jobs → [{ id, name, label, color, total, unread, state }]
export interface JobSummary {
  id: string;
  name: string;
  label: string;
  color: string;
  total: number;
  unread: number;
  // null when run-state is not tracked locally (job still runs on managedBy).
  state: JobState | null;
  // Set when the job's config.yaml fails validation; the scheduler skips it.
  invalid?: string;
  // Set for a content/ops-runs/ folder with no job definition behind it.
  orphan?: true;
  // The core or the pack the definition was loaded from (lib/job-groups.ts).
  source?: { id: string; label: string; kind: "core" | "pack" };
}

// POST /api/jobs/[name]/trigger → { job, ran, run, result }
export interface TriggerResponse {
  job: string;
  ran: boolean;
  /** Its number in the history; null when nothing ran. */
  run: number | null;
  result: {
    status: "success" | "failed";
    exitCode: number | null;
    durationMs: number;
    logPath: string;
    degraded: boolean;
    tokensEstimate: number | null;
    warning?: string;
  } | null;
}

// POST /api/jobs/[name]/enabled → { job, enabled }
export interface EnabledResponse {
  job: string;
  enabled: boolean;
}

export interface CreateResult {
  ok: true;
  id: string;
  [key: string]: unknown;
}

export interface MoveMissionResult {
  ok: true;
  newId: string;
  slug: string;
  from: string | null;
  to: string;
}

// ----- Sessions (GET /api/sessions) -----
// Session reader output (scripts/claude-sessions.cjs, scripts/codex-sessions.cjs) — untrusted JSON; fields optional, narrowed at use.
/** A task (id T-0042, detail = status) or a session log (id = its mission
 *  slug; detail = log folder) that records a session. */
export interface SessionRefRow {
  id: string;
  title: string;
  detail: string;
  /** For a session log, its folder, content-relative (missions/<m>/sessions/<s>). */
  path?: string;
}

export interface SessionRun {
  id: number;
  job: string;
  status: JobRunStatus;
  degraded: boolean;
  trigger: JobRunTrigger;
  costUsd: number | null;
  deniedTools: string[] | null;
}

export interface SessionToolCall {
  id: string;
  name: string;
  input: string;
  timestamp?: string | null;
  sidechain?: boolean;
  error: boolean;
  blocked: boolean;
  result?: string;
}

export interface SessionToolSummary {
  name: string;
  count: number;
  errors: number;
  blocked: number;
}

export interface SessionTopic {
  word: string;
  count: number;
}

export interface SessionUserMessage {
  timestamp?: string;
  content: string;
  isMeta?: boolean;
}

export interface SessionDetail {
  sessionId: string;
  /** Codex: what started the session ("codex-tui", "Codex Desktop", or "Claude Code" when Claude handed the task over). */
  originator?: string | null;
  cwdExists?: boolean;
  /** The Claude config dir or Codex home the session was read from; set only when the machine lists more than one (agentHomes in .dodd/machine.yaml). */
  root?: string;
  /** What accounts for the session (attached by /api/sessions; see lib/data/sessions.ts). */
  tasks?: SessionRefRow[];
  missions?: SessionRefRow[];
  dismissed?: boolean;
  /** A task, a mission log, a scheduled job or a dismissal accounts for it. */
  tracked?: boolean;
  label?: string;
  cwd?: string;
  model?: string;
  startTime?: string;
  endTime?: string;
  userMessageCount?: number;
  toolUseCount?: number;
  errorCount?: number;
  compactionCount?: number;
  costUSD?: number;
  tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
  topics?: SessionTopic[];
  userMessages?: SessionUserMessage[];
  job?: string | null;
  run?: SessionRun | null;
  /** In order, capped at 400; toolSummary counts every call. */
  toolCalls?: SessionToolCall[];
  toolSummary?: SessionToolSummary[];
  /** Calls refused for lack of permission. Absent for an agent whose transcripts do not record it (Codex). */
  blockedCount?: number;
  /** Messages the person typed (tool results and meta lines excluded). */
  turnCount?: number;
  /** The conversation in order: first 60 and last 540 entries, with a gap marker between. */
  messages?: SessionMessage[];
  // Only for a session asked for by its address (lib/session-list.ts), "<where>:<id>":
  where?: "claude-code" | "codex" | "t3" | "job";
  startedBy?: "me" | "agent";
  /** Links that exist, as in the list. */
  project?: string | null;
  task?: string | null;
  taskKey?: string | null;
  mission?: string | null;
  /** The folder of the session log that names the session, content-relative. */
  log?: string | null;
  /** A session log can't be read: a null `mission` or `log` says nothing then. */
  logsUnread?: boolean;
  /** A task file can't be read: a null `task` or `project` says nothing then. */
  tasksUnread?: boolean;
  /** A subagent's: the address of the session that started it. */
  parent?: string | null;
  [key: string]: unknown;
}

/** One block of a reply: text, or a run of tool calls (name -> count). */
export type SessionReplyPart =
  /** `timestamp` and `list` only for a session asked for by its address: when it was said, and the first 100 calls of the run. */
  | { type: "text"; text: string; truncated?: boolean; timestamp?: string | null }
  | { type: "tools"; calls: Record<string, number>; list?: SessionToolCall[] };

export type SessionMessage =
  | { role: "user"; timestamp: string | null; text: string; truncated?: boolean; command?: boolean }
  | { role: "assistant"; timestamp: string | null; parts: SessionReplyPart[] }
  | { role: "compact"; timestamp: string | null }
  | {
      role: "event";
      /** task: a background agent or task finished; notice: another harness notice; interrupted: you stopped Claude. */
      kind: "task" | "notice" | "interrupted";
      timestamp: string | null;
      summary?: string;
      status?: string;
      taskType?: string;
      toolUses?: number;
      tokens?: number;
      durationMs?: number;
    }
  | { role: "gap"; omitted: number };
