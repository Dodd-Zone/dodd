// Shared client/server types for the control-plane UI. These mirror the JSON
// shapes the /api/* routes return (and the Express src/routes/* responses the
// vanilla frontend consumed), so the React Library page is wired to the same
// contract. Kept framework-agnostic: importable from server components and
// client components alike.

export type ItemKind =
  | "report"
  | "ops-job"
  | "session"
  | "mission"
  | "initiative"
  | "review"
  | "lab"
  | "intel"
  | "decision"
  | "learning"
  | "lesson"
  | "investigation"
  | "project"
  | "doc"
  | "inbox-item"
  // A workspace content.yaml can declare more kinds; keep the names above for autocomplete.
  | (string & {});

// Mission statuses come from the content model (content.yaml statuses:).
export type MissionStatus = string;

// A discovered content item (GET /api/items → items[], GET /api/search → results[].item).
export interface Item {
  id: string;
  kind: ItemKind;
  status?: string | null;
  title: string;
  summary?: string;
  metrics?: Record<string, unknown> | null;
  reviewed?: boolean;
  reviewed_at?: unknown;
  tags?: string[];
  date?: string;
  mtime?: number;
  filename?: string;
  /** Frontmatter `aliases:`: other names a [[name]] link may use for this document. */
  aliases?: string[];
  job?: string;
  mission?: string;
  /** A meta initiative session: its initiative slug (meta/initiatives/<initiative>/sessions/...). */
  initiative?: string;
  session?: string;
  slug?: string;
  domain?: string;
  area?: string;
  // search-only enrichments
  snippet?: string | null;
  matchCount?: number;
}

export interface ItemsResponse {
  counts: {
    total: number;
    unread: number;
    byKind: Record<string, number>;
  };
  items: Item[];
}

export interface SearchResult {
  item: Item;
  snippet: string | null;
  score: number;
  matchCount?: number;
}

export interface SearchResponse {
  query: string;
  counts: { total: number };
  results: SearchResult[];
}

// A saved view from views.yaml (GET /api/views). NOTE field names: id + name
// (+ optional description) — not the {id,label,count} shape the static mockup used.
export interface View {
  id: string;
  name: string;
  description?: string;
  preset?: string;
  filter?: Record<string, unknown>;
}

export interface ViewCount {
  id: string;
  total: number;
  unread: number;
}

// GET /api/tags → [{ tag, count }]
export interface TagCount {
  tag: string;
  count: number;
}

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

// The jobs_state row half of GET /api/jobs/[name] (runtime overrides + pointers).
export interface JobStateRow {
  jobName: string;
  enabled: boolean | null;
  lastRunId: number | null;
  lastSuccessAt: string | null;
  nextDueAt: string | null;
}

// GET /api/jobs/[name]?tail=N → { config, state, recent, logTail }
export interface JobDetailResponse {
  config: Record<string, unknown>;
  state: JobStateRow | null;
  recent: JobRunRow[];
  logTail: string | null;
}

// POST /api/jobs/[name]/trigger → { job, ran, result }
export interface TriggerResponse {
  job: string;
  ran: boolean;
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

// ----- Reader extras (GET /api/items/render → extras) -----
export interface SessionSibling {
  filename: string;
  id: string;
}
export interface MissionSession {
  id: string;
  session: string;
  title: string;
  summary: string;
  date: string;
  mtime: number;
  siblings: SessionSibling[];
}
export interface SessionContextParent {
  id: string;
  slug: string;
  status: string | null;
  title: string;
}
export interface BacklinkItem {
  id: string;
  kind: ItemKind;
  title: string;
  summary: string;
  date: string;
}
export interface RenderExtras {
  backlinks?: BacklinkItem[];
  sessions?: MissionSession[]; // mission
  parent?: SessionContextParent | null; // session
  prev?: MissionSession | null;
  next?: MissionSession | null;
  siblings?: SessionSibling[];
  /** Wiki-links in the body (lib/render-extras.ts LinkRef), resolved or broken. */
  outgoing?: { name: string; id: string | null; title?: string }[];
  /** Superseded-by / supersedes links from frontmatter, in both directions. */
  supersede?: unknown;
}

// GET /api/items/render → { id, frontmatter, html, relPath, extras }
export interface RenderResponse {
  id: string;
  frontmatter: Record<string, unknown>;
  html: string;
  relPath: string;
  extras?: RenderExtras;
  /** Inbox notes only: the body as markdown, rendered as elements in the reader. */
  markdown?: string;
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

// ----- Reports (GET /api/reports) -----
// reportsList() rows — used by the Overview "Today's Briefing" widget. Kept
// loose because the scanner owns the schema; only the read fields are typed.
export interface ReportRow {
  id: string;
  job?: string;
  title?: string;
  summary?: string;
  reviewed?: boolean;
  date?: string;
  time?: string;
  mtime?: number;
  modified?: string;
  [key: string]: unknown;
}

export interface ReportsResponse {
  counts: { total: number; unread: number };
  reports: ReportRow[];
}

// ----- Inbound (GET /api/inbound) -----
// One unified inbound row across GitHub / Jira / Slack / Cal.
export interface InboundRow {
  source: string;
  srcLabel: string;
  type: string;
  key: string;
  title?: string;
  url?: string;
  age?: string;
  age_iso?: string;
  prio?: string;
  status?: string;
  meta?: Record<string, unknown>;
  raw?: unknown;
}

// Per-source envelope: rows + cache/freshness/error/hint metadata.
export interface InboundSource {
  rows: InboundRow[];
  cached: boolean;
  fetchedAt?: string;
  stale?: boolean;
  ageMs?: number;
  error?: string;
  hint?: string;
  summary?: {
    passing?: number;
    failing?: number;
    queued?: number;
    noBuild?: number;
    [key: string]: unknown;
  };
}

/** A registered source id ("github", "jira", ...); sources come from module declarations. */
export type InboundSourceId = string;

export interface InboundResponse {
  sources: Record<InboundSourceId, InboundSource>;
  all: InboundRow[];
  tabs: { id: string; label: string; renderer: string }[];
  problems: string[];
}

// ----- Pulse (GET /api/pulse) -----
export interface PulseSchedulerEntry {
  id: string;
  name: string;
  label: string;
  color: string;
  schedule: unknown;
  last_run_at: string | null;
  last_title: string | null;
  last_reviewed: unknown;
  runs_30d: number;
  unread_30d: number;
}

export interface PulseResponse {
  scheduler: PulseSchedulerEntry[];
  usage: {
    total: number;
    spark: { day: string; count: number }[];
    byProject: { proj: string; count: number }[];
  } | null;
  self: {
    pid: number;
    node: string;
    platform: string;
    uptimeMs: number;
    bootedAt: string;
    cwd: string;
    memMB: number;
  };
  framework: { skillsRoot: string | null; pluginCount: number | null; skillCount: number | null };
  generated_at: string;
  elapsed_ms: number;
}

// ----- Sessions (GET /api/sessions) -----
// Session reader output (scripts/claude-sessions.cjs, scripts/codex-sessions.cjs) — untrusted JSON; fields optional, narrowed at use.
export interface SessionListRow {
  sessionId: string;
  /** Codex: what started the session ("codex-tui", "Codex Desktop", or "Claude Code" when Claude handed the task over). */
  originator?: string | null;
  label?: string;
  cwd?: string;
  /** The project folder still exists, so --resume can run there. */
  cwdExists?: boolean;
  /** The Claude config dir or Codex home the session was read from; set only when the machine lists more than one (agentHomes in .dodd/machine.yaml). */
  root?: string;
  model?: string;
  mtime?: string;
  startTime?: string;
  endTime?: string;
  /** Set when the session is a scheduled Dodd job run (from its prompt). */
  job?: string | null;
  /** The run-state row for a scheduled run, joined by session id (cost is exact). */
  run?: SessionRun | null;
  /** Deep search only: hit count and a snippet with **bold** terms. */
  matchCount?: number;
  matchSnippet?: string | null;
  /** Where the best match is: "you", "claude" or "codex" (the agent's replies), "tool input" or "tool output". */
  matchIn?: string | null;
  /** What accounts for the session (attached by /api/sessions; see lib/data/sessions.ts). */
  tasks?: SessionRefRow[];
  missions?: SessionRefRow[];
  dismissed?: boolean;
  /** A task, a mission log, a scheduled job or a dismissal accounts for it. */
  tracked?: boolean;
  [key: string]: unknown;
}

/** A task (id T-0042, detail = status) or a session log (id = its mission or
 *  initiative slug, or "meta"; detail = log folder) that records a session. */
export interface SessionRefRow {
  id: string;
  title: string;
  detail: string;
  /** For a session log, its folder, content-relative (missions/<m>/sessions/<s>, meta/sessions/<s>, ...). */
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
  /** Codex: what started the session (see SessionListRow). */
  originator?: string | null;
  cwdExists?: boolean;
  /** Where the transcript was read from (see SessionListRow). */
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
  [key: string]: unknown;
}

/** One block of a reply: text, or a run of tool calls (name -> count). */
export type SessionReplyPart =
  | { type: "text"; text: string; truncated?: boolean }
  | { type: "tools"; calls: Record<string, number> };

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

// The /api/sessions error envelope (500 → { error, scriptPath }).
export interface SessionsError {
  error: string;
  scriptPath?: string;
}

// ----- Investigations workbench (GET /api/investigations*) -----
// The markdown README is the single source of truth, workflow state included:
// status, pinned, last_reviewed and linked are README frontmatter (the old
// _triage.json store is read only as a fallback until it is migrated). These mirror the lib/investigations.ts server shapes — kept
// independent so the server-only module never reaches the browser bundle.

export type TriageStatus = "open" | "active" | "resolved";

// One triage row layered on top of an investigation README.
export interface InvestigationTriage {
  status: TriageStatus;
  pinned: boolean;
  lastReviewed: string | null;
  linked: string[];
  updated: string;
}

// A partial triage update (the POST /api/investigations/[slug]/triage body).
export interface InvestigationTriagePatch {
  status?: TriageStatus;
  pinned?: boolean;
  lastReviewed?: string | null;
  linked?: string[];
}

// GET /api/investigations → InvestigationRow[] (pinned-first, then most-recent).
export interface InvestigationRow {
  slug: string;
  id: string; // logical id: vault/investigations/<slug>/README.md
  title: string;
  symptom: string;
  candidateCount: number;
  evidenceCount: number;
  mdStatus: string | null;
  date: string;
  mtime: number;
  pinned: boolean;
  triage: InvestigationTriage;
}

// GET /api/investigations/[slug] → InvestigationRow + rendered body + extras.
export interface InvestigationDetail extends InvestigationRow {
  frontmatter: Record<string, unknown>;
  html: string;
  relPath: string;
  absPath: string;
  extras?: RenderExtras;
}
