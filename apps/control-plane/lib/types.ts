// Shared client/server types for the control-plane UI: the JSON shapes the /api/* routes return. Importable from server
// components and client components alike: only types come from @dodd/jobs, and those are gone after the build.

import type { JobWithState, RunBrief, RunOutcome } from "@dodd/jobs";

export type JobRunTrigger = RunBrief["trigger"];
export type JobRunStatus = RunBrief["status"];
export type JobRunOutcome = RunOutcome;
export type JobRunBrief = RunBrief;
/** The state attached to each /api/jobs row (null when the run-state store can't be read). */
export type JobState = JobWithState;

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
  tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
  job?: string | null;
  run?: SessionRun | null;
  /** In order, capped at 400. */
  toolCalls?: SessionToolCall[];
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
