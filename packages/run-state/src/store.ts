// Run-state store: open + lifecycle (start/finish/skip), crash reconcile, and
// the catch-up / enabled predicates the services/jobs scheduler relies on.
//
// Connection note: run-state owns its own better-sqlite3 handle via Drizzle and
// is deliberately NOT unified with @dodd/core-lib's raw openDb (that's for a tool's own
// plain-SQLite opener). Architecture sec.7 puts run-state on Drizzle; keep them
// separate until something actually shares them.

import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { eq, ne, and, or, notLike, gte, inArray, isNull, isNotNull, desc, getTableColumns, sql } from "drizzle-orm";
import { jobRuns, jobsState, CREATE_SQL, ADDED_COLUMNS, type RunRow, type JobStateRow, type Trigger } from "./schema.ts";

function nowIso(): string {
  return new Date().toISOString();
}

/** The recorded reason of a scheduled run a lease-owning scheduler did not see through
 * (a crash, a kill, or a stop that cut it short). It counts as handled for its slot,
 * so the run is never started again automatically. */
export const INTERRUPTED_SCHEDULED_RUN = "interrupted: scheduler exited before recording the outcome";
/** The same, for a run the scheduler's stop cancelled whose process cleanup could not be
 * verified (leftover processes may still run). Handled like it, never re-run automatically,
 * and shown with a warning. */
export const INTERRUPTED_CLEANUP_NOT_VERIFIED = "interrupted: stopped by the scheduler; process cleanup not verified";

/** The recorded reason of a run the global run lock refused because another run held it. A
 * distinct, failed-status record (outcome "refused") that stays out of failure streaks and does
 * not stop the slot from being retried: it is neither handled nor attempted for its period. */
export const RUN_LOCK_BUSY = "refused: run lock busy";

// --- schema-drift guard: Drizzle column names must equal the live table's ---
function schemaColumns(table: typeof jobRuns | typeof jobsState): string[] {
  return Object.values(getTableColumns(table))
    .map((c) => c.name)
    .sort();
}
function tableColumns(raw: Database.Database, tableName: string): string[] {
  return (raw.prepare(`PRAGMA table_info(${tableName})`).all() as { name: string }[])
    .map((r) => r.name)
    .sort();
}
/** Add columns that shipped after a table was first created (see ADDED_COLUMNS). */
function migrate(raw: Database.Database): void {
  for (const { table, column, type } of ADDED_COLUMNS) {
    if (!tableColumns(raw, table).includes(column)) {
      raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }
}
function assertSchemaParity(raw: Database.Database): void {
  for (const [name, table] of [["job_runs", jobRuns], ["jobs_state", jobsState]] as const) {
    const want = schemaColumns(table);
    const got = tableColumns(raw, name);
    if (JSON.stringify(want) !== JSON.stringify(got)) {
      throw new Error(
        `run-state schema drift in ${name}: drizzle=[${want.join(",")}] db=[${got.join(",")}] — update CREATE_SQL and the Drizzle table together.`,
      );
    }
  }
}

export interface StartRunArgs {
  jobName: string;
  trigger: Trigger;
  startedAt?: string; // ISO; defaults to now
  scheduledAt?: string; // ISO fire time, independent of when the run started
}

export interface FinishRunArgs {
  status: "success" | "failed";
  exitCode?: number | null;
  durationMs?: number | null;
  logPath?: string | null;
  tokensEstimate?: number | null;
  error?: string | null;
  degraded?: boolean; // completed but with permission denials (output may be incomplete)
  costUsd?: number | null; // claude total_cost_usd; 0 for node runs
  deniedTools?: string[] | null; // permission_denials tool names
  sessionId?: string | null; // claude session id
  endedAt?: string; // ISO; defaults to now
}

/** Cost and denials learned after the fact (the backfill from run logs). */
export interface RunUsage {
  costUsd: number | null;
  deniedTools: string[] | null;
  tokensEstimate?: number | null;
  sessionId?: string | null;
}

export interface SkipArgs {
  jobName: string;
  trigger: Trigger;
  reason?: string;
  at?: string; // ISO; defaults to now
  scheduledAt?: string;
}

export type RunStore = ReturnType<typeof openRunStore>;

export function openRunStore(dbPath: string) {
  if (!existsSync(dirname(dbPath))) mkdirSync(dirname(dbPath), { recursive: true });
  const raw = new Database(dbPath);
  raw.pragma("journal_mode = WAL");
  // WAL alone may lose the last commits in a power cut: the run would be missing, and its job would run a second time.
  raw.pragma("synchronous = FULL");
  raw.pragma("foreign_keys = ON");
  raw.exec(CREATE_SQL);
  migrate(raw);
  assertSchemaParity(raw);
  const db = drizzle(raw);

  function upsertJobState(jobName: string, patch: Partial<Omit<JobStateRow, "jobName">>): void {
    db.insert(jobsState)
      .values({ jobName, ...patch })
      .onConflictDoUpdate({ target: jobsState.jobName, set: patch })
      .run();
  }

  function getRun(id: number): RunRow | null {
    return db.select().from(jobRuns).where(eq(jobRuns.id, id)).get() ?? null;
  }

  function getJobState(jobName: string): JobStateRow | null {
    return db.select().from(jobsState).where(eq(jobsState.jobName, jobName)).get() ?? null;
  }

  /** The most recent run of ANY status (via jobs_state.last_run_id). */
  function getLastRun(jobName: string): RunRow | null {
    const st = getJobState(jobName);
    if (st?.lastRunId == null) return null;
    return getRun(st.lastRunId);
  }

  /** Insert a 'running' row and point jobs_state.last_run_id at it. Returns the run id. */
  function startRun(args: StartRunArgs): number {
    const startedAt = args.startedAt ?? nowIso();
    const { id } = db
      .insert(jobRuns)
      .values({ jobName: args.jobName, trigger: args.trigger, startedAt, scheduledAt: args.scheduledAt, status: "running" })
      .returning({ id: jobRuns.id })
      .get();
    upsertJobState(args.jobName, { lastRunId: id });
    return id;
  }

  /** Close out a run. Updates last_success_at only when status === 'success'. */
  function finishRun(id: number, args: FinishRunArgs): void {
    const endedAt = args.endedAt ?? nowIso();
    db.update(jobRuns)
      .set({
        status: args.status,
        endedAt,
        exitCode: args.exitCode ?? null,
        durationMs: args.durationMs ?? null,
        logPath: args.logPath ?? null,
        tokensEstimate: args.tokensEstimate ?? null,
        error: args.error ?? null,
        degraded: args.degraded ?? false,
        costUsd: args.costUsd ?? null,
        deniedTools: args.deniedTools ?? null,
        sessionId: args.sessionId ?? null,
      })
      .where(eq(jobRuns.id, id))
      .run();
    const run = getRun(id);
    if (!run) throw new Error(`finishRun: no run #${id}`);
    const patch: Partial<JobStateRow> = { lastRunId: id };
    if (args.status === "success") patch.lastSuccessAt = endedAt;
    upsertJobState(run.jobName, patch);
  }

  /**
   * Record a deliberate skip (e.g. pip-review-audit on odd ISO weeks). A skip is
   * a TERMINAL run that counts as "period handled" for catch-up — but it does
   * NOT touch last_success_at (that stays the last actually-green run).
   */
  function recordSkip(args: SkipArgs): number {
    const at = args.at ?? nowIso();
    const { id } = db
      .insert(jobRuns)
      .values({
        jobName: args.jobName,
        trigger: args.trigger,
        startedAt: at,
        scheduledAt: args.scheduledAt,
        endedAt: at,
        status: "skipped",
        error: args.reason ?? null,
      })
      .returning({ id: jobRuns.id })
      .get();
    upsertJobState(args.jobName, { lastRunId: id });
    return id;
  }

  /**
   * Record that the run lock was busy, so the refusal shows in the history. A scheduled slot gets one
   * record, however often it is refused again (boot catch-up, sweep); a manual trigger gets one per
   * refusal. Does not move jobs_state.last_run_id, so the job's last run stays its last real run.
   * Returns the new run id, or null when the slot already has its record.
   */
  function recordBusyRefusal(args: { jobName: string; trigger: Trigger; scheduledAt?: string; at?: string }): number | null {
    if (args.scheduledAt) {
      const existing = db.select({ id: jobRuns.id }).from(jobRuns)
        .where(and(eq(jobRuns.jobName, args.jobName), scheduledFor(args.scheduledAt), eq(jobRuns.error, RUN_LOCK_BUSY)))
        .get();
      if (existing) return null;
    }
    const at = args.at ?? nowIso();
    const { id } = db
      .insert(jobRuns)
      .values({ jobName: args.jobName, trigger: args.trigger, startedAt: at, scheduledAt: args.scheduledAt, endedAt: at, status: "failed", error: RUN_LOCK_BUSY, costUsd: 0, durationMs: 0 })
      .returning({ id: jobRuns.id })
      .get();
    return id;
  }

  /** Record this owner's active scheduled run synchronously during process exit. */
  function interruptScheduledRun(id: number): void {
    // Do not spend SQLite's normal lock wait in an exit listener. If a writer
    // holds the database, the next lease owner will reconcile the running row.
    const busyTimeout = Number(raw.pragma("busy_timeout", { simple: true }));
    raw.pragma("busy_timeout = 0");
    try {
      db.update(jobRuns)
        .set({ status: "failed", endedAt: nowIso(), error: INTERRUPTED_SCHEDULED_RUN })
        .where(and(eq(jobRuns.id, id), eq(jobRuns.status, "running")))
        .run();
    } finally {
      raw.pragma(`busy_timeout = ${busyTimeout}`);
    }
  }

  /**
   * A lease owner can account for abandoned scheduled runs without replaying
   * their side effects. The standalone scheduler keeps its existing retry policy.
   */
  function reconcileInterruptedRuns(
    reason = "interrupted: no finishRun (likely crash/reboot)",
    preserveScheduledPeriod = false,
    { liveJob = null, onlyManual = false }: { liveJob?: string | null; onlyManual?: boolean } = {},
  ): number {
    // liveJob: the job whose run lock a live process holds now. Runs are serialized
    // by that lock, so its newest running row is in flight (a manual run in the
    // dashboard, or a CLI trigger) and is left alone; every other running row is stale.
    const inFlight = liveJob
      ? db.select({ id: jobRuns.id }).from(jobRuns).where(and(eq(jobRuns.jobName, liveJob), eq(jobRuns.status, "running"))).orderBy(desc(jobRuns.id)).get()?.id
      : undefined;
    const running = db.select().from(jobRuns).where(eq(jobRuns.status, "running")).all()
      .filter((r) => r.id !== inFlight && (!onlyManual || r.trigger === "manual"));
    const at = nowIso();
    for (const r of running) {
      const error = preserveScheduledPeriod && r.scheduledAt && (r.trigger === "cron" || r.trigger === "catchup")
        ? INTERRUPTED_SCHEDULED_RUN : reason;
      db.update(jobRuns).set({ status: "failed", endedAt: at, error }).where(eq(jobRuns.id, r.id)).run();
    }
    return running.length;
  }

  // Compare instants so ".000Z" and "Z" agree at a boundary.
  const scheduledFor = (slot: string) => sql`julianday(${jobRuns.scheduledAt}) = julianday(${slot})`;

  /** Recorded slot identity takes precedence. Older and manual successes/skips
   * keep the legacy start-time boundary. An interruption requires a known slot.
   * A slot that failed twice is handled too: a failed job is tried once more at the
   * next start, not at every start, where each try of a Claude job costs money. A refusal
   * ("refused: ": a value was missing, or the lock was busy) started nothing and doesn't count. */
  function isHandledForPeriod(jobName: string, periodStartIso: string): boolean {
    const good = inArray(jobRuns.status, ["success", "skipped"]);
    const failed = db.select({ id: jobRuns.id }).from(jobRuns)
      .where(and(eq(jobRuns.jobName, jobName), scheduledFor(periodStartIso), eq(jobRuns.status, "failed"), or(isNull(jobRuns.error), notLike(jobRuns.error, "refused: %"))))
      .limit(2).all();
    if (failed.length === 2) return true;
    return !!db
      .select({ id: jobRuns.id })
      .from(jobRuns)
      .where(and(eq(jobRuns.jobName, jobName), or(
        and(scheduledFor(periodStartIso), or(
          good,
          and(eq(jobRuns.status, "failed"), inArray(jobRuns.error, [INTERRUPTED_SCHEDULED_RUN, INTERRUPTED_CLEANUP_NOT_VERIFIED])),
        )),
        and(isNull(jobRuns.scheduledAt), good, sql`julianday(${jobRuns.startedAt}) >= julianday(${periodStartIso})`),
      )))
      .get();
  }

  /** The sweep skips any already attempted slot, regardless of outcome, except a refusal by the
   * busy run lock: nothing ran, so the slot is still open for a retry. */
  function isAttemptedForPeriod(jobName: string, periodStartIso: string): boolean {
    const last = getLastRun(jobName);
    if (last && last.scheduledAt === null && Date.parse(last.startedAt) >= Date.parse(periodStartIso)) return true;
    return !!db.select({ id: jobRuns.id }).from(jobRuns)
      .where(and(eq(jobRuns.jobName, jobName), scheduledFor(periodStartIso), or(isNull(jobRuns.error), ne(jobRuns.error, RUN_LOCK_BUSY))))
      .get();
  }

  /** Effective enabled: runtime override (jobs_state.enabled) wins over the config default. */
  function isEnabled(jobName: string, configDefault: boolean): boolean {
    const st = getJobState(jobName);
    return st?.enabled ?? configDefault;
  }

  function setEnabled(jobName: string, enabled: boolean | null): void {
    upsertJobState(jobName, { enabled });
  }

  function setNextDue(jobName: string, nextDueAtIso: string | null): void {
    upsertJobState(jobName, { nextDueAt: nextDueAtIso });
  }

  /** The last switch from off to on, or null: off since, or on since before this was recorded. */
  function onSince(jobName: string): string | null {
    const row = raw.prepare("SELECT on_since AS at FROM job_switches WHERE job_name = ?").get(jobName) as { at: string } | undefined;
    return row?.at ?? null;
  }

  function setOnSince(jobName: string, at: string | null): void {
    if (at === null) raw.prepare("DELETE FROM job_switches WHERE job_name = ?").run(jobName);
    else raw.prepare("INSERT INTO job_switches (job_name, on_since) VALUES (?, ?) ON CONFLICT (job_name) DO UPDATE SET on_since = excluded.on_since").run(jobName, at);
  }

  function recentRuns(jobName: string, limit = 20): RunRow[] {
    return db
      .select()
      .from(jobRuns)
      .where(eq(jobRuns.jobName, jobName))
      .orderBy(desc(jobRuns.id))
      .limit(limit)
      .all();
  }

  /** Finished runs whose cost was never recorded (they predate cost_usd). */
  function runsMissingUsage(): RunRow[] {
    return db
      .select()
      .from(jobRuns)
      .where(and(isNull(jobRuns.costUsd), isNotNull(jobRuns.endedAt), inArray(jobRuns.status, ["success", "failed"])))
      .orderBy(jobRuns.id)
      .all();
  }

  /** Record cost/denials for a finished run after the fact. Touches nothing else. */
  function setRunUsage(id: number, usage: RunUsage): void {
    const set: Partial<RunRow> = { costUsd: usage.costUsd, deniedTools: usage.deniedTools };
    if (usage.tokensEstimate !== undefined) set.tokensEstimate = usage.tokensEstimate;
    if (usage.sessionId !== undefined) set.sessionId = usage.sessionId;
    db.update(jobRuns).set(set).where(eq(jobRuns.id, id)).run();
  }

  /** Every finished run, oldest first (backfill passes). */
  function recentRunsAll(): RunRow[] {
    return db.select().from(jobRuns).where(isNotNull(jobRuns.endedAt)).orderBy(jobRuns.id).all();
  }

  /** Runs that recorded a claude session id, keyed by it (for the Sessions page). */
  function runsBySession(): Map<string, RunRow> {
    const rows = db.select().from(jobRuns).where(isNotNull(jobRuns.sessionId)).all();
    return new Map(rows.map((r) => [r.sessionId as string, r]));
  }

  /** Runs of one job started at/after `sinceIso`, newest first. For rollups
   *  (cost and counts over a window) without a fixed row limit. */
  function runsSince(jobName: string, sinceIso: string): RunRow[] {
    return db
      .select()
      .from(jobRuns)
      .where(and(eq(jobRuns.jobName, jobName), gte(jobRuns.startedAt, sinceIso)))
      .orderBy(desc(jobRuns.id))
      .all();
  }

  /** What the shared counter reads (@dodd/tasks/counts): every job's runs started at/after `sinceIso`, and each job's
   *  last real run before it, however long ago (one the busy run lock refused ran nothing). One query for all jobs. */
  function runsForCounts(sinceIso: string): (Pick<RunRow, "id" | "jobName" | "status" | "startedAt" | "endedAt"> & { lockBusy: boolean })[] {
    // Worded for idx_job_runs_job (job_name, started_at): `names` steps from one job to the next in it, so only the
    // window and one run before it are read per job, not the whole history.
    const columns = "id, job_name AS jobName, status, started_at AS startedAt, ended_at AS endedAt";
    const rows = raw.prepare(`WITH RECURSIVE names(n) AS (
        SELECT MIN(job_name) FROM job_runs
        UNION ALL SELECT (SELECT MIN(job_name) FROM job_runs WHERE job_name > n) FROM names WHERE n IS NOT NULL)
      SELECT ${columns}, error IS ? AS lockBusy FROM names CROSS JOIN job_runs ON job_name = n AND started_at >= ?
      UNION ALL
      SELECT ${columns}, 0 AS lockBusy FROM names CROSS JOIN job_runs ON job_runs.id =
        (SELECT id FROM job_runs WHERE job_name = n AND started_at < ? AND error IS NOT ? ORDER BY started_at DESC, id DESC LIMIT 1)`)
      .all(RUN_LOCK_BUSY, sinceIso, sinceIso, RUN_LOCK_BUSY) as (Pick<RunRow, "id" | "jobName" | "status" | "startedAt" | "endedAt"> & { lockBusy: number })[];
    return rows.map((r) => ({ ...r, lockBusy: Boolean(r.lockBusy) }));
  }

  function close(): void {
    raw.close();
  }

  return {
    db,
    raw,
    startRun,
    finishRun,
    interruptScheduledRun,
    recordSkip,
    recordBusyRefusal,
    reconcileInterruptedRuns,
    getRun,
    getLastRun,
    getJobState,
    upsertJobState,
    isHandledForPeriod,
    isAttemptedForPeriod,
    isEnabled,
    setEnabled,
    setNextDue,
    onSince,
    setOnSince,
    recentRuns,
    runsMissingUsage,
    setRunUsage,
    recentRunsAll,
    runsBySession,
    runsSince,
    runsForCounts,
    close,
  };
}
