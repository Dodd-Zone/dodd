// Run-state schema (architecture sec.6). Two tables:
//   job_runs   — one row per execution attempt (cron | manual | catchup)
//   jobs_state — one row per job: runtime overrides + pointers to recent runs
//
// SOURCE-OF-TRUTH NOTE: the Drizzle table objects below and the CREATE_SQL
// string MUST move together — Drizzle drives typed queries + TS types; the SQL
// creates the actual tables (no drizzle-kit at this scale). openRunStore()
// asserts column parity between the two at open time so they cannot silently
// drift.

import { sqliteTable, integer, real, text, index } from "drizzle-orm/sqlite-core";

export const jobRuns = sqliteTable(
  "job_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobName: text("job_name").notNull(),
    trigger: text("trigger", { enum: ["cron", "manual", "catchup"] }).notNull(),
    startedAt: text("started_at").notNull(),
    scheduledAt: text("scheduled_at"),
    endedAt: text("ended_at"),
    status: text("status", { enum: ["running", "success", "failed", "skipped"] }).notNull(),
    exitCode: integer("exit_code"),
    durationMs: integer("duration_ms"),
    logPath: text("log_path"),
    tokensEstimate: integer("tokens_estimate"),
    error: text("error"),
    // A run that COMPLETED (is_error:false, exit 0) but had >=1 permission denial
    // (claude-runner RunResult.degraded). status stays 'success' — but the output
    // may be incomplete, so the operator must be able to see it wasn't clean.
    degraded: integer("degraded", { mode: "boolean" }).notNull().default(false),
    // What the run cost: claude's total_cost_usd (0 for a node run, null when
    // unknown — e.g. a run recorded before this column existed and not backfilled).
    costUsd: real("cost_usd"),
    // Tools the run was denied (claude's permission_denials tool names), so a
    // degraded run says WHICH calls were blocked without parsing `error`.
    deniedTools: text("denied_tools", { mode: "json" }).$type<string[]>(),
    // Claude's session id for a claude run, so the Sessions page can show a
    // scheduled run's transcript with what it cost.
    sessionId: text("session_id"),
  },
  (t) => ({
    byJob: index("idx_job_runs_job").on(t.jobName, t.startedAt),
  }),
);

export const jobsState = sqliteTable("jobs_state", {
  jobName: text("job_name").primaryKey(),
  // nullable: null = no runtime override (use the config.yaml `enabled` default).
  enabled: integer("enabled", { mode: "boolean" }),
  lastRunId: integer("last_run_id"),
  lastSuccessAt: text("last_success_at"),
  nextDueAt: text("next_due_at"),
});

// Keep this literally in sync with the table objects above.
export const CREATE_SQL = `
CREATE TABLE IF NOT EXISTS job_runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  job_name        TEXT    NOT NULL,
  trigger         TEXT    NOT NULL,
  started_at      TEXT    NOT NULL,
  scheduled_at    TEXT,
  ended_at        TEXT,
  status          TEXT    NOT NULL,
  exit_code       INTEGER,
  duration_ms     INTEGER,
  log_path        TEXT,
  tokens_estimate INTEGER,
  error           TEXT,
  degraded        INTEGER NOT NULL DEFAULT 0,
  cost_usd        REAL,
  denied_tools    TEXT,
  session_id      TEXT
);
CREATE INDEX IF NOT EXISTS idx_job_runs_job ON job_runs (job_name, started_at);

CREATE TABLE IF NOT EXISTS jobs_state (
  job_name        TEXT PRIMARY KEY,
  enabled         INTEGER,
  last_run_id     INTEGER,
  last_success_at TEXT,
  next_due_at     TEXT
);

-- When a job was last switched on. A table of its own: an older Dodd never looks at it, while a new column
-- in the two tables above would make it refuse the database (the parity check in store.ts).
CREATE TABLE IF NOT EXISTS job_switches (
  job_name TEXT PRIMARY KEY,
  on_since TEXT NOT NULL
);
`;

// Columns added after a table first shipped. CREATE TABLE IF NOT EXISTS leaves
// an existing table alone, so openRunStore adds each missing column with
// ALTER TABLE before the parity check. Append only; never reorder or remove.
export const ADDED_COLUMNS: { table: string; column: string; type: string }[] = [
  { table: "job_runs", column: "cost_usd", type: "REAL" },
  { table: "job_runs", column: "denied_tools", type: "TEXT" },
  { table: "job_runs", column: "session_id", type: "TEXT" },
  { table: "job_runs", column: "scheduled_at", type: "TEXT" },
];

export type RunRow = typeof jobRuns.$inferSelect;
export type JobStateRow = typeof jobsState.$inferSelect;
export type Trigger = RunRow["trigger"];
export type RunStatus = RunRow["status"];
