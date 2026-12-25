// The shapes of the reads behind System > Jobs that go beyond the job list. Types only, so that a client
// component can import them.

import type { JobRunOutcome, JobRunTrigger } from "@/lib/types";

export type OutsideTool = "claude-code" | "codex" | "t3";

/** One schedule an agent tool runs by itself. Dodd only reads it. */
export interface OutsideSchedule {
  /** "<tool>:<id>", as in the address. */
  id: string;
  title: string;
  /** The first line of the prompt, at most 200 characters. */
  firstLine: string | null;
  /** "Daily at 07:00". */
  words: string;
  cron: string | null;
  zone: string | null;
  on: boolean;
  nextRun: string | null;
  /** "Edit in T3 Code". */
  editIn: string;
}

/** GET /api/jobs/outside. `unreadable`: something couldn't be read (`reason` says what); `schedules` then holds
 *  what could. `none`: the tool has no schedule here. */
export interface OutsideSchedules {
  /** `whole`: unreadable is only a prompt, and every schedule is here. */
  tools: { tool: OutsideTool; state: "ok" | "none" | "unreadable"; whole?: boolean; reason: string | null; schedules: OutsideSchedule[] }[];
}

/** GET /api/jobs/facts, by job name. A count with anything in `unread` may be short. */
export interface JobFacts {
  jobs: Record<string, { failing: boolean; onSince: string | null; lastTokens: number | null; runner: "agent" | "script" }>;
  failing: number;
  unread: { source: string; reason: string }[];
}

/** One run of a job, as its row and its log show it. */
export interface JobRun {
  id: number;
  outcome: JobRunOutcome;
  /** It ended well, but a tool was refused to its agent, or its report could not be read. */
  degraded: boolean;
  /** Refused because another run was going: nothing ran. */
  lockBusy: boolean;
  trigger: JobRunTrigger;
  startedAt: string;
  durationMs: number | null;
  exitCode: number | null;
  /** Null: not known. */
  costUsd: number | null;
  /** Why it failed, did not start, or what is to be checked. */
  error: string | null;
  deniedTools: string[];
}

/** A run of any age, with a part of its log. GET /api/jobs/<name>/log?run=<id>&from=<byte>. `next` is the `from` of the following part, null at the end. */
export interface JobLogPart {
  run: string;
  about: JobRun;
  /** The log's file, where the run kept one. */
  path: string | null;
  from: number;
  next: number | null;
  size: number;
  text: string;
  state: "ok" | "gone" | "unreadable";
}
