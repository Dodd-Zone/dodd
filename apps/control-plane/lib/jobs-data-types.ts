// The shapes of the reads behind System > Jobs that go beyond the job list. Types only, so that a client
// component can import them.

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
  tools: { tool: OutsideTool; state: "ok" | "none" | "unreadable"; reason: string | null; schedules: OutsideSchedule[] }[];
}

/** GET /api/jobs/facts, by job name. A count with anything in `unread` may be short. */
export interface JobFacts {
  jobs: Record<string, { failing: boolean; onSince: string | null; lastTokens: number | null; runner: "agent" | "script" }>;
  failing: number;
  unread: { source: string; reason: string }[];
}

/** GET /api/jobs/<name>/log?run=<id>&from=<byte>. `next` is the `from` of the following part, null at the end. */
export interface JobLogPart {
  run: string;
  from: number;
  next: number | null;
  size: number;
  text: string;
  state: "ok" | "gone" | "unreadable";
}
