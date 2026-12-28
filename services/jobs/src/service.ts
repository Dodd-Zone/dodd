// Service wiring + read-functions. openJobsService() discovers job definitions
// and opens the run-state store; listJobsWithState()/jobDetail() are the plain
// read functions the CLI uses now and the control-plane (item 8) will call
// later. The HTTP API wrapper itself is deferred to item 8 (Next.js: UI + API
// in one app) — these functions are its logic, minus a speculative HTTP surface.

import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { configFileOf, repoRootFrom, resolveWorkspace } from "@dodd/core-lib";
import cron from "node-cron";
import { CronExpressionParser } from "cron-parser";
import {
  effectiveEnabled,
  isListedJob,
  isSchedulerPaused,
  loadWorkspaceConfig,
  scheduleOverride,
  timezoneOverride,
  categoryOverride,
  groupOverride,
  defaultJobGroup,
  jobNote,
  writeJobNote,
  writeJobSchedule,
  writeJobEnabled,
  writeSchedulerPaused,
  type JobConfig,
  type JobConfigError,
  type ModuleInfo,
} from "@dodd/job-config";
import { discoverJobDefinitions } from "./discover.ts";
import type { RenderContext } from "./render.ts";
import { INTERRUPTED_CLEANUP_NOT_VERIFIED, RUN_LOCK_BUSY, openRunStore, type RunStore, type RunRow, type JobStateRow } from "@dodd/run-state";
import { CANCELLED_AT_SHUTDOWN, isHeld, readLock, type RunResult } from "@dodd/claude-runner";
import { toCron } from "./derive-cron.ts";
import { isSeedRecord, nextFireIso, plannerCron, planRuns, validTimezone } from "./catchup.ts";
import { REFUSED_PREFIX, executeJob, type JobRunner } from "./execute.ts";
import { recordActivity } from "@dodd/tasks";

export interface JobsServiceOptions {
  repoRoot?: string;
  dbPath?: string; // override run-state DB (tests point this at a temp file)
  workspaceConfigPath?: string; // override dodd.config.yaml (tests point this at a temp file)
  stateDir?: string; // override <workspace>/.dodd for the activity log (tests point this at a temp dir)
}

export interface JobsService {
  /** Code root: job definitions live here. */
  repoRoot: string;
  /** Workspace root (DODD_HOME, default repoRoot): content/ and .dodd/ live here. */
  workspaceRoot: string;
  /** Installed modules (from <code>/modules and dodd.config.yaml moduleRoots). */
  modules: ModuleInfo[];
  jobs: JobConfig[];
  errors: JobConfigError[];
  store: RunStore;
  logDir: string;
  lockPath: string;
  /** <workspace>/dodd.config.yaml: the single source of truth for enabled. */
  workspaceConfigPath: string;
  /** <workspace>/.dodd: where schedule, enable and pause changes are logged (activity/). */
  stateDir: string;
  close(): void;
}

export function openJobsService(opts: JobsServiceOptions = {}): JobsService {
  const repoRoot = opts.repoRoot ?? repoRootFrom(import.meta.url);
  const ws = resolveWorkspace(repoRoot);
  const dbPath = opts.dbPath ?? join(ws.jobsDir, "run-state.db");
  const { modules, jobs, errors } = discoverJobDefinitions(repoRoot, ws.root, opts.workspaceConfigPath);
  const store = openRunStore(dbPath);
  return {
    repoRoot,
    workspaceRoot: ws.root,
    modules,
    jobs,
    errors,
    store,
    logDir: join(ws.jobsDir, "logs"),
    lockPath: join(ws.jobsDir, "jobs.lock"),
    workspaceConfigPath: opts.workspaceConfigPath ?? configFileOf(ws.root),
    stateDir: opts.stateDir ?? ws.stateDir,
    close: () => store.close(),
  };
}

/** The definitions the scheduler in this process runs. On globalThis, because Next loads this file once for the start
 *  and once more for the pages. */
const scheduled = globalThis as typeof globalThis & { __doddScheduledJobs?: Pick<JobsService, "workspaceRoot" | "jobs"> };

/** Called by the scheduler: with its service when it starts, with null once it has stopped. */
export function noteScheduledJobs(svc: Pick<JobsService, "workspaceRoot" | "jobs"> | null): void {
  scheduled.__doddScheduledJobs = svc ? { workspaceRoot: svc.workspaceRoot, jobs: svc.jobs } : undefined;
}

/** The definitions that run for this service's workspace: the ones the scheduler of this process read when it started, and
 *  without one the service's own. A page can open its service long after that start, when the files are already other ones. */
export function runningJobs(svc: Pick<JobsService, "workspaceRoot" | "jobs">): JobsService["jobs"] {
  const running = scheduled.__doddScheduledJobs;
  return running?.workspaceRoot === svc.workspaceRoot ? running.jobs : svc.jobs;
}

export type RestartReason = "changed" | "added";

/**
 * Why a definition, as it is on the disk now, only takes effect after a restart: it isn't among the ones that run
 * ("added"), or it is another one than the one that runs ("changed"). Null: what runs is what is there. The scheduler
 * of another process can't be asked; then this compares with what the service read.
 */
export function restartReason(svc: Pick<JobsService, "workspaceRoot" | "jobs">, now: JobConfig): RestartReason | null {
  const cfg = runningJobs(svc).find((j) => j.name === now.name);
  if (!cfg) return "added";
  return isDeepStrictEqual(cfg, now) ? null : "changed";
}

/**
 * What happened to a run, kept apart for the operator (plan 2.5):
 *   completed    it ran and succeeded
 *   failed       it ran and failed
 *   interrupted  a crash, kill or shutdown ended it; a scheduled slot ended by a
 *                crash is reconciled as handled and is not run again
 *   refused      nothing was spawned: run preparation refused (an unresolved
 *                capability or placeholder)
 *   missed       its fire passed and was deliberately not run (paused, resumed
 *                or rescheduled)
 *   skipped      a planned skip (a biweekly off-week), or the fire that had passed
 *                before the job was switched on
 *   running      in flight
 * Derived from status and the recorded reason; no stored column.
 */
export type RunOutcome = "completed" | "failed" | "interrupted" | "refused" | "missed" | "skipped" | "running";
export const RUN_OUTCOMES: readonly RunOutcome[] = ["completed", "failed", "interrupted", "refused", "missed", "skipped", "running"];

export function runOutcome(r: Pick<RunRow, "status" | "error">): RunOutcome {
  if (r.status === "running") return "running";
  if (r.status === "success") return "completed";
  const why = r.error ?? "";
  // A job that was switched on, by itself or with its pack, missed nothing: it was off when that fire passed.
  if (r.status === "skipped") return /^paused\b|^(?!(pack \S+ )?switched on;).*is not run$/s.test(why) ? "missed" : "skipped";
  if (why.startsWith(REFUSED_PREFIX)) return "refused";
  if (why.startsWith("interrupted:") || why === CANCELLED_AT_SHUTDOWN) return "interrupted";
  return "failed";
}

/** A run the scheduler's stop cancelled whose process cleanup was not verified: leftover
 *  processes may still run. Shown as a warning wherever the run is. */
export function cleanupNotVerified(r: Pick<RunRow, "error">): boolean {
  return r.error === INTERRUPTED_CLEANUP_NOT_VERIFIED;
}

/** A run the busy run lock refused: nothing ran. It is a failed-status record that says nothing about
 *  the job's health, so streaks and the failed count leave it out. */
export function lockBusy(r: Pick<RunRow, "error">): boolean {
  return r.error === RUN_LOCK_BUSY;
}

/** One run, cut down to what a strip of recent runs needs. */
export interface RunBrief {
  id: number;
  status: RunRow["status"];
  outcome: RunOutcome;
  /** Interrupted by a stop with its process cleanup not verified (a warning). */
  cleanupNotVerified: boolean;
  /** Refused because the run lock was busy: nothing ran, and it does not count as a failure. */
  lockBusy: boolean;
  degraded: boolean;
  trigger: RunRow["trigger"];
  startedAt: string;
  durationMs: number | null;
  costUsd: number | null;
  deniedTools: string[] | null;
}

/** Rollup of a job's runs over the last 30 days. */
export interface Window30d {
  runs: number;
  failed: number;
  degraded: number;
  /** Sum of known costs; runs with an unknown cost are counted in costUnknown. */
  costUsd: number;
  costUnknown: number;
  /** Every recorded run in the window by outcome, skips and missed fires included. */
  outcomes: Record<RunOutcome, number>;
  /** Runs in the window interrupted with their process cleanup not verified. */
  cleanupNotVerified: number;
}

export interface JobWithState {
  name: string;
  display: JobConfig["display"];
  /** The definition's `description` (how the job works), trimmed; null when it has none. */
  description: string | null;
  runner: string;
  managedBy: string;
  enabled: boolean;
  cron: string | null;
  /** IANA timezone the schedule is read in: jobs.<name>.timezone, else the definition's. */
  timezone: string;
  /** The zone the definition's own schedule (definedCron) is read in when nothing overrides it. */
  definedTimezone: string;
  lastRun: RunRow | null;
  lastSuccessAt: string | null;
  nextDueAt: string | null;
  /** Minutes past a fire before a switched-on job with no run counts as late. */
  graceMin: number;
  /** Switched on, scheduled here, past next fire + grace, and no run started for it. */
  late: boolean;
  /** The last N runs, oldest first (for a tick strip). */
  recent: RunBrief[];
  last30d: Window30d;
  /** The schedule from dodd.config.yaml jobs.<name>.cron (set in Pulse), or null for the definition's. */
  scheduleOverride: string | null;
  /** jobs.<name>.timezone, or null. It can be set without a cron: the job's own schedule in another zone. */
  timezoneOverride: string | null;
  /** dodd.config.yaml jobs.<name>.note: why the job is set as it is here (why it is off, say), or null. */
  note: string | null;
  /** The definition's own schedule as cron, for "reset to default". */
  definedCron: string | null;
  /** Why the job is not scheduled: its override, its own schedule or its zone cannot be used. Null when it can. */
  scheduleError: string | null;
  /** Failed runs in a row, newest back to the last success (skipped runs are passed over). */
  consecutiveFailures: number;
  agent?: { harness: string; model: string; reasoningEffort?: string; promptFile: string };
}

const RECENT_RUNS = 20;
const DAY_MS = 24 * 3600 * 1000;

/**
 * Late: the scheduler should have fired this job and nothing has started.
 *
 * next_due only advances when a run finishes (or a disabled tick skips it), so
 * a run in flight for this fire has startedAt >= next_due and is not late. The
 * grace covers the sweep, each minute, that recovers a missed fire and a wait in
 * the serial queue. Pure, so the self-test can drive it with fixed clocks.
 */
export function isLate(
  job: { managedBy: string; enabled: boolean; nextDueAt: string | null; graceMin: number; lastRun: Pick<RunRow, "startedAt"> | null },
  now: Date = new Date(),
): boolean {
  if (job.managedBy !== "jobs" || !job.enabled || !job.nextDueAt) return false;
  const due = Date.parse(job.nextDueAt);
  if (!Number.isFinite(due) || now.getTime() <= due + job.graceMin * 60_000) return false;
  const started = job.lastRun ? Date.parse(job.lastRun.startedAt) : NaN;
  return !(Number.isFinite(started) && started >= due);
}

function brief(r: RunRow): RunBrief {
  return {
    id: r.id,
    status: r.status,
    outcome: runOutcome(r),
    cleanupNotVerified: cleanupNotVerified(r),
    lockBusy: lockBusy(r),
    degraded: r.degraded,
    trigger: r.trigger,
    startedAt: r.startedAt,
    durationMs: r.durationMs,
    costUsd: r.costUsd,
    deniedTools: r.deniedTools,
  };
}

function window30d(runs: RunRow[]): Window30d {
  const outcomes = Object.fromEntries(RUN_OUTCOMES.map((o) => [o, 0])) as Record<RunOutcome, number>;
  const w: Window30d = { runs: 0, failed: 0, degraded: 0, costUsd: 0, costUnknown: 0, outcomes, cleanupNotVerified: 0 };
  for (const r of runs) {
    if (isSeedRecord(r)) continue; // the seed's record of a passed fire: nothing ran, nothing was missed
    outcomes[runOutcome(r)] += 1;
    if (cleanupNotVerified(r)) w.cleanupNotVerified += 1;
    if (r.status === "skipped" || r.status === "running" || lockBusy(r)) continue;
    w.runs += 1;
    if (r.status === "failed") w.failed += 1;
    if (r.degraded) w.degraded += 1;
    if (r.costUsd == null) w.costUnknown += 1;
    else w.costUsd += r.costUsd;
  }
  return w;
}

/** Failed runs at the end of a run list (oldest first), up to the last success.
 *  Skipped runs (an off-week, a pause), runs the busy run lock refused and one still
 *  running say nothing about health, so they are passed over rather than ending the streak. */
/** The job whose run lock a live process holds now (its run is in flight), or null.
 *  Boot-time only: the lock's holder is verified (not a reused pid). */
export function liveRunJob(lockPath: string): string | null {
  return isHeld(lockPath, undefined, { verifyHolder: true }) ? (readLock(lockPath)?.label ?? null) : null;
}

/**
 * Settle manual runs ("Run now", `jobs trigger`) whose process ended without
 * recording an outcome, such as a dashboard that crashed or was restarted mid-run.
 * The dashboard calls this when it starts; a scheduler boot does the same for every
 * kind. A run whose job still holds the run lock in a live process is left running.
 * Scheduled rows are left to the scheduler, which owns their slot semantics.
 */
export function reconcileStaleManualRuns(svc: JobsService): number {
  return svc.store.reconcileInterruptedRuns(undefined, false, { liveJob: liveRunJob(svc.lockPath), onlyManual: true });
}

export function failureStreak(runs: (Pick<RunBrief, "status"> & Partial<Pick<RunBrief, "lockBusy">>)[]): number {
  let n = 0;
  for (let i = runs.length - 1; i >= 0; i--) {
    const s = runs[i].status;
    if (s === "skipped" || s === "running" || runs[i].lockBusy) continue;
    if (s === "failed") n += 1;
    else break;
  }
  return n;
}

/** The service with only the jobs that this workspace lists (isListedJob), for a list that a person or an agent reads. */
export function listedJobs(svc: JobsService): JobsService {
  const ws = loadWorkspaceConfig(svc.workspaceRoot, svc.workspaceConfigPath);
  return { ...svc, jobs: svc.jobs.filter((j) => isListedJob(j, ws)) };
}

export function listJobsWithState(svc: JobsService, now: Date = new Date()): JobWithState[] {
  const since = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const ws = loadWorkspaceConfig(svc.workspaceRoot, svc.workspaceConfigPath);
  return svc.jobs.map((defined) => {
    const cfg = effectiveJob(svc, defined);
    const override = scheduleOverride(defined.name, ws);
    let definedCron: string | null = null;
    try {
      definedCron = toCron(defined);
    } catch {
      definedCron = defined.cron ?? null;
    }
    const recent = svc.store.recentRuns(cfg.name, RECENT_RUNS).map(brief).reverse();
    const st = svc.store.getJobState(cfg.name);
    let cron: string | null = null;
    try {
      cron = toCron(cfg);
    } catch {
      cron = cfg.cron ?? null;
    }
    const lastRun = svc.store.getLastRun(cfg.name);
    const enabled = isJobEnabled(svc, cfg);
    const nextDueAt = st?.nextDueAt ?? null;
    // A schedule the workspace sets has the editor's strict rules. A definition's own is only wrong when the scheduler refuses it.
    const refusal = cfg.managedBy === "jobs" || override || cfg.timezone !== defined.timezone ? scheduleRefusal(cfg) : null;
    const scheduleError = override ? cronError(override, cfg.timezone) : refusal;
    return {
      name: cfg.name,
      // The workspace's jobs.<name>.category / .group win over the definition's
      // display.category / display.group; without a group the module is the group.
      display: {
        ...cfg.display,
        category: categoryOverride(cfg.name, ws) ?? cfg.display.category,
        group: groupOverride(cfg.name, ws) ?? cfg.display.group ?? defaultJobGroup(cfg.module) ?? undefined,
      },
      description: cfg.description?.trim() || null,
      runner: cfg.runner,
      managedBy: cfg.managedBy,
      enabled,
      cron,
      timezone: cfg.timezone,
      definedTimezone: defined.timezone,
      lastRun,
      lastSuccessAt: st?.lastSuccessAt ?? null,
      // A job off its schedule has no next run to promise. A due time that has passed stays: it says how late the job is.
      nextDueAt: refusal && nextDueAt && Date.parse(nextDueAt) > now.getTime() ? null : nextDueAt,
      graceMin: cfg.graceMin,
      late: isLate({ managedBy: cfg.managedBy, enabled, nextDueAt, graceMin: cfg.graceMin, lastRun }, now),
      recent,
      last30d: window30d(svc.store.runsSince(cfg.name, since)),
      scheduleOverride: override,
      timezoneOverride: timezoneOverride(defined.name, ws),
      note: jobNote(cfg.name, ws),
      definedCron,
      scheduleError,
      consecutiveFailures: failureStreak(recent),
      agent: cfg.runner === "claude" ? {
        harness: String((cfg as JobConfig & { agentHarness?: string }).agentHarness ?? "claude-code"),
        model: cfg.model,
        reasoningEffort: (cfg as JobConfig & { reasoningEffort?: string }).reasoningEffort,
        promptFile: (cfg as JobConfig & { promptFile?: string }).promptFile
          ? join(svc.workspaceRoot, (cfg as JobConfig & { promptFile: string }).promptFile)
          : join(cfg.defDir, "prompt.md"),
      } : undefined,
    };
  });
}

export interface JobDetail {
  config: JobConfig;
  state: JobStateRow | null;
  recent: RunRow[];
}

export function jobDetail(svc: JobsService, name: string): JobDetail | null {
  const config = findJob(svc, name);
  if (!config) return null;
  return {
    config,
    state: svc.store.getJobState(name),
    recent: svc.store.recentRuns(name, 20),
  };
}

/**
 * Jobs whose LOCAL execution the services/jobs daemon owns (managedBy: jobs).
 * The daemon auto-schedules ONLY these, so it never double-fires jobs that
 * Cowork or another scheduler still runs. Safe by default: with every job at
 * another owner, this is empty and the daemon schedules nothing. Migrating a job
 * = flipping its managedBy to "jobs". (Manual `jobs trigger` ignores the gate.)
 */
/** What prompt templating needs from this service (the run date is added per run). */
export function renderContextOf(svc: JobsService): Omit<RenderContext, "date"> {
  return {
    workspaceRoot: svc.workspaceRoot,
    workspaceConfigPath: svc.workspaceConfigPath,
    jobsDir: dirname(svc.logDir),
    modules: svc.modules,
  };
}

/** name -> definition folder for every discovered job (handed to node jobs as DODD_JOB_DIRS). */
export function jobDirsOf(svc: JobsService): Record<string, string> {
  return Object.fromEntries(svc.jobs.map((j) => [j.name, j.defDir]));
}

export function ownedJobs(jobs: JobConfig[]): JobConfig[] {
  return jobs.filter((j) => j.managedBy === "jobs");
}

// --- control wrappers (the write side of the service API) ---------------------
// Thin wrappers the CLI and the control-plane route handlers call so job-control
// logic stays in the service layer and callers stay transport-only.

export interface TriggerOptions {
  date?: string; // YYYY-MM-DD for the prompt's <today>; defaults to the job-tz today
  runner?: JobRunner; // override the runner (tests inject a fake to avoid tokens/MCP)
}

export interface TriggerResult {
  job: string;
  ran: boolean; // false when the global lock was busy (nothing was recorded)
  result: RunResult | null;
}

const PACK_JOBS_UNKNOWN = "the jobs of the packs are not known";

/** dodd.config.yaml can't be used, so this start by hand is refused. `problem` is the loader's own text, which can quote
 *  the file: whoever shows it says it in the words of System > Jobs (apps/control-plane/lib/format/invalid-file.ts). */
export class SettingsUnusable extends Error {
  readonly problem: string;
  constructor(message: string, problem: string) {
    super(message);
    this.problem = problem;
  }
}

/**
 * Why nothing may be started by hand under this name, or null: while dodd.config.yaml can't be used, what the owner set
 * for an agent job (its model, its agent, that it is off) isn't known, and a run costs tokens. A node job costs nothing
 * and goes by its defaults. A name without a job may be one of a pack, whose folders that file names.
 */
export function refusedByHand(svc: JobsService, name: string): SettingsUnusable | null {
  const cfg = svc.jobs.find((j) => j.name === name);
  const problem = cfg?.runner === "node" ? null : workspaceConfigError(svc);
  return problem === null ? null : new SettingsUnusable(`dodd.config.yaml can't be used, so ${cfg ? "no agent job starts" : PACK_JOBS_UNKNOWN}`, problem);
}

/**
 * Manually trigger one job NOW (trigger: "manual"). Wraps executeJob with the
 * service's store/paths. Ignores the ownership gate BY DESIGN — a manual trigger
 * is an explicit operator action, not the daemon auto-scheduling. Spends tokens
 * for runner: claude jobs; serialized by the lockfile (ran:false if held).
 * Throws SettingsUnusable where refusedByHand says so.
 */
export async function triggerJob(svc: JobsService, name: string, opts: TriggerOptions = {}): Promise<TriggerResult> {
  const refused = refusedByHand(svc, name);
  if (refused) throw refused;
  const cfg = findJob(svc, name);
  if (!cfg) throw new Error(`unknown job: ${name}`);
  const result = await executeJob(cfg, "manual", {
    store: svc.store,
    repoRoot: svc.repoRoot,
    workspaceRoot: svc.workspaceRoot,
    jobDirs: jobDirsOf(svc),
    render: renderContextOf(svc),
    logDir: svc.logDir,
    lockPath: svc.lockPath,
    date: opts.date,
    runner: opts.runner,
  });
  // Advance next_due, exactly as the cron path does in scheduler.runOne.
  //
  // This used to be missing, and the gap was invisible on frequently-scheduled
  // jobs because the next cron tick set it anyway. On a rarely-scheduled job it
  // is not invisible at all: oauth-refresh fires Mon+Thu and had only ever been
  // run by hand, so its next_due was NULL for its whole life and Pulse — the
  // job-health surface — showed "-" for the one job whose purpose is keeping
  // TeamCity auth alive. Nothing was actually unscheduled (node-cron registers
  // from the cron expression, and catch-up recomputes prev/next itself rather
  // than reading next_due), but a health view that cannot say when a job is due
  // is not doing its job.
  //
  // Skipped when the run did not happen (result === null means the global lock
  // was held), so a busy no-op cannot move the due time — same rule as runOne.
  if (result !== null) {
    try {
      svc.store.setNextDue(name, nextFireIso(cfg));
    } catch {
      /* non-derivable schedule; leave next_due as-is */
    }
  }
  return { job: name, ran: result !== null, result };
}

export interface EnabledResult {
  job: string;
  enabled: boolean; // the EFFECTIVE enabled state after the change
  /** Switching on made the fire that just passed look missed; it was recorded as skipped instead of run. */
  skippedCatchup: boolean;
}

/**
 * Effective enabled for one job, read fresh from dodd.config.yaml (mtime-cached)
 * on every call, so a Pulse toggle or a hand edit reaches the running scheduler.
 * Fails closed for Claude jobs when the file is broken (see workspace-config.ts).
 */
export function isJobEnabled(svc: SettingsOf, cfg: JobConfig): boolean {
  return effectiveEnabled(cfg, loadWorkspaceConfig(svc.workspaceRoot, svc.workspaceConfigPath));
}

/** The dodd.config.yaml error, if the file exists but is broken; null when it is fine or absent. */
export function workspaceConfigError(svc: JobsService): string | null {
  return loadWorkspaceConfig(svc.workspaceRoot, svc.workspaceConfigPath).error ?? null;
}

/**
 * Enable/disable a job's local scheduling, persisted as jobs.<name>.enabled in
 * the workspace's dodd.config.yaml (comments preserved). Pass null to remove
 * the override and fall back to the definition default. Returns the effective
 * state. Throws if the file is currently broken rather than overwriting it.
 */
export function setJobEnabled(svc: JobsService, name: string, enabled: boolean | null): EnabledResult {
  const cfg = findJob(svc, name);
  if (!cfg) throw new Error(`unknown job: ${name}`);
  const wasEnabled = isJobEnabled(svc, cfg);
  writeJobEnabled(svc.workspaceRoot, name, enabled, svc.workspaceConfigPath);
  const effective = isJobEnabled(svc, cfg);
  // "On since": the last switch from off to on; a second "on" changes nothing. The switch stands if this can't be
  // written (a locked run database): the date is then missing, or an older one.
  if (effective !== wasEnabled) {
    try {
      svc.store.setOnSince(name, effective ? new Date().toISOString() : null);
    } catch {
      /* no date is shown, and none is guessed */
    }
  }
  // next_due only advances when the cron ticks or a run finishes, so a job
  // that sat switched off keeps a fire weeks in the past. Switching it on
  // re-seeds the next fire from its schedule; otherwise every page reads it
  // as having missed that old fire.
  if (effective) reseedNextDue(svc, cfg);
  // A fire while a job is off leaves no run row, so the moment it is switched
  // on the last scheduled time looks missed and the next sweep (or boot) would
  // run it: a paid run nobody asked for. Settle it, as a schedule change or a
  // resume does. Only on an off -> on change, so re-saving an enabled job never
  // swallows a real catch-up. After the re-seed on purpose: that creates the
  // state row for a job never seen before, without which the planner would
  // seed it now and catch it up later.
  const skippedCatchup = effective && !wasEnabled && settleCatchup(svc, cfg, "switched on");
  recordActivity(svc.stateDir, {
    kind: effective ? "job.enabled" : "job.disabled",
    ref: name,
    title: `${cfg.display?.name || name} switched ${effective ? "on" : "off"}`,
    detail: skippedCatchup ? "the fire that had just passed is not run" : undefined,
    href: `/system?tab=jobs&job=${encodeURIComponent(name)}`,
  });
  return { job: name, enabled: effective, skippedCatchup };
}

/** Set or clear (null or "") the job's note in dodd.config.yaml (jobs.<name>.note). */
export function setJobNote(svc: JobsService, name: string, note: string | null): { job: string; note: string | null } {
  const cfg = findJob(svc, name);
  if (!cfg) throw new Error(`unknown job: ${name}`);
  writeJobNote(svc.workspaceRoot, name, note, svc.workspaceConfigPath);
  const now = jobNote(name, loadWorkspaceConfig(svc.workspaceRoot, svc.workspaceConfigPath));
  recordActivity(svc.stateDir, {
    kind: "job.note",
    ref: name,
    title: `${cfg.display?.name || name}: ${now ? "note set" : "note cleared"}`,
    detail: now ?? undefined,
    href: `/system?tab=jobs&job=${encodeURIComponent(name)}`,
  });
  return { job: name, note: now };
}

// --- schedule overrides and pause-all -------------------------------------------
// They live in dodd.config.yaml (jobs.<name>.cron and .timezone, scheduler.paused), are read
// at the moment of use (the file is mtime-cached), and never mutate svc.jobs:
// the dashboard and the scheduler each hold a service, and both must see an
// edit made through either one, or by hand.

/** All that the settings of a job are read from. The validator has no more than this: it opens no run-state store. */
type SettingsOf = Pick<JobsService, "workspaceRoot"> & Partial<Pick<JobsService, "workspaceConfigPath">>;

/** A job as it is scheduled: its definition with the dodd.config.yaml schedule override applied. */
export function effectiveJob(svc: SettingsOf, cfg: JobConfig): JobConfig {
  const ws = loadWorkspaceConfig(svc.workspaceRoot, svc.workspaceConfigPath);
  const override = scheduleOverride(cfg.name, ws);
  const timezone = timezoneOverride(cfg.name, ws);
  const agent = ws.error || cfg.name !== "dodd-improve-weekly" ? undefined : ws.config.jobs?.[cfg.name]?.agent;
  return {
    ...cfg,
    ...(override ? { cron: override } : {}),
    ...(timezone ? { timezone } : {}),
    ...(agent ? { model: agent.model ?? cfg.model, promptFile: agent.promptFile, agentHarness: agent.harness, reasoningEffort: agent.reasoningEffort } : {}),
  };
}

export function effectiveJobs(svc: JobsService): JobConfig[] {
  return svc.jobs.map((cfg) => effectiveJob(svc, cfg));
}

/** One job by name, with its override applied. */
export function findJob(svc: JobsService, name: string): JobConfig | undefined {
  const cfg = svc.jobs.find((j) => j.name === name);
  return cfg && effectiveJob(svc, cfg);
}

const unknownZone = (timezone: string) => `unknown time zone '${timezone}': use a name such as Europe/London`;

/** Why the scheduler leaves a job unscheduled, or null when it registers it. */
export function scheduleRefusal(cfg: JobConfig): string | null {
  let expr: string;
  try {
    expr = toCron(cfg);
  } catch (e) {
    return (e as Error).message;
  }
  if (!cron.validate(expr)) return `not a valid cron expression: '${expr}'`;
  return validTimezone(cfg.timezone) ? null : unknownZone(cfg.timezone);
}

/** The sentence for a job that is on and Dodd's to start, but that the scheduler leaves unscheduled; else null. A job
 *  that is off or has another scheduler gets none, and one that gets it can still be run by hand. */
export function neverStarts(svc: SettingsOf, defined: JobConfig): string | null {
  const cfg = effectiveJob(svc, defined);
  const refusal = cfg.managedBy === "jobs" && isJobEnabled(svc, cfg) ? scheduleRefusal(cfg) : null;
  return refusal && `[${cfg.name}] does not start by itself: ${refusal}`.replace(/\s+/g, " ");
}

/** Why a cron expression cannot schedule a job, or null when it can. Both
 *  node-cron (which fires it) and cron-parser (which plans catch-up) must
 *  accept it, or "when it fires" and "when it should have fired" disagree. */
export function cronError(expr: string, timezone: string): string | null {
  const e = expr.trim();
  if (e.split(/\s+/).length !== 5) return "use five fields: minute hour day-of-month month day-of-week";
  if (!cron.validate(e)) return `not a valid cron expression: '${e}'`;
  if (!validTimezone(timezone)) return unknownZone(timezone);
  try {
    CronExpressionParser.parse(plannerCron(e), { tz: timezone }).next();
  } catch (err) {
    return `cannot plan '${e}': ${(err as Error).message}`;
  }
  return null;
}

/** How long one discovery answers jobPackHeld; a pack switch reaches a running scheduler within this. */
export const PACK_CHECK_MS = 10_000;
const packChecks = new WeakMap<JobsService, { at: number; names: Set<string>; unusable: boolean }>();

/**
 * Why a job may not run now because of its pack, or null. This service's job list is fixed when it opens, so a job
 * whose pack was turned off or is held since (or that its pack no longer declares) is still in it; at fire time the
 * job must also be in a fresh discovery, which applies the pack gate and the contributions. Cached for
 * PACK_CHECK_MS. While dodd.config.yaml can't be used no pack is found, and the reason is that file. A discovery that
 * fails answers null (the fire proceeds, as before this check).
 */
export function jobPackHeld(svc: JobsService, cfg: JobConfig, now = Date.now()): string | null {
  let check = packChecks.get(svc);
  if (!check || now - check.at > PACK_CHECK_MS) {
    try {
      check = { at: now, names: new Set(discoverJobDefinitions(svc.repoRoot, svc.workspaceRoot, svc.workspaceConfigPath).jobs.map((j) => j.name)), unusable: workspaceConfigError(svc) !== null };
    } catch {
      return null;
    }
    packChecks.set(svc, check);
  }
  if (check.names.has(cfg.name)) return null;
  return check.unusable
    ? `dodd.config.yaml can't be used, so ${PACK_JOBS_UNKNOWN} (System > Jobs)`
    : "its pack is off or held, or the pack no longer declares it (System > Versions and updates)";
}

export function schedulerPaused(svc: JobsService): boolean {
  return isSchedulerPaused(loadWorkspaceConfig(svc.workspaceRoot, svc.workspaceConfigPath));
}

/**
 * A pack switched back on: for each of its jobs (discovered fresh by the caller, since this service's job list is
 * fixed when it opens), do what switching one job on does: re-seed the next fire and record the fire that passed
 * while the pack was off as skipped, so the next start does not run it as a catch-up. Returns the jobs settled.
 */
export function settlePassedFires(svc: JobsService, jobs: JobConfig[], reason: string): string[] {
  const settled: string[] = [];
  for (const job of jobs) {
    const cfg = effectiveJob(svc, job);
    reseedNextDue(svc, cfg);
    if (settleCatchup(svc, cfg, reason)) settled.push(cfg.name);
  }
  return settled;
}

/**
 * A schedule change or a resume must not start a run nobody asked for. Catch-up
 * fires when the last scheduled time is newer than the last success or skip, so
 * moving a daily job from 09:00 to 09:30 at 10:00 would make 09:30 "missed" and
 * run it at once (spending tokens for a Claude job). When the plan says that is
 * about to happen, record a skip now, with the reason, instead.
 */
function settleCatchup(svc: JobsService, cfg: JobConfig, reason: string): boolean {
  if (cfg.managedBy !== "jobs" || !isJobEnabled(svc, cfg)) return false;
  let plan;
  try {
    [plan] = planRuns([cfg], svc.store, new Date(), () => true);
  } catch {
    return false;
  }
  if (plan?.reason !== "catchup" && plan?.reason !== "skip") return false;
  svc.store.recordSkip({ jobName: cfg.name, trigger: "manual", reason: `${reason}; the fire at ${plan.prevFire} is not run` });
  return true;
}

function reseedNextDue(svc: JobsService, cfg: JobConfig): void {
  try {
    svc.store.setNextDue(cfg.name, nextFireIso(cfg));
  } catch {
    /* non-derivable schedule; leave next_due as-is */
  }
}

export interface ScheduleResult {
  job: string;
  /** The schedule now in effect, as cron, and the zone it is read in. */
  cron: string | null;
  timezone: string;
  override: string | null;
  /** A fire the change made look missed was recorded as skipped instead of run. */
  skippedCatchup: boolean;
}

/** Set (cron) or clear (null) a job's schedule override in dodd.config.yaml. A schedule is always written with
 *  its zone: the one given, else the one in effect now, which is what the caller saw beside the old schedule. A zone in
 *  the file that Dodd doesn't know is replaced by the job's own, or a new schedule could never repair it.
 *  Validates before writing; the running scheduler picks it up within 30 s. */
export function setJobSchedule(svc: JobsService, name: string, expr: string | null, timezone?: string): ScheduleResult {
  const defined = svc.jobs.find((j) => j.name === name);
  if (!defined) throw new Error(`unknown job: ${name}`);
  const current = effectiveJob(svc, defined).timezone;
  const zone = timezone?.trim() || (validTimezone(current) ? current : defined.timezone);
  if (expr !== null) {
    const err = cronError(expr, zone);
    if (err) throw new Error(err);
  }
  writeJobSchedule(svc.workspaceRoot, name, expr === null ? null : { cron: expr, timezone: zone }, svc.workspaceConfigPath);
  const cfg = effectiveJob(svc, defined);
  let effective: string | null = null;
  try {
    effective = toCron(cfg);
  } catch {
    effective = null;
  }
  const skippedCatchup = settleCatchup(svc, cfg, `schedule changed to '${effective}' (${cfg.timezone})`);
  reseedNextDue(svc, cfg);
  recordActivity(svc.stateDir, {
    kind: "job.schedule",
    ref: name,
    title: `${defined.display?.name || name}: schedule ${expr === null ? "back to the default" : "changed"}`,
    detail: effective ? `${effective} (${cfg.timezone})` : undefined,
    href: `/system?tab=jobs&job=${encodeURIComponent(name)}`,
  });
  return { job: name, cron: effective, timezone: cfg.timezone, override: expr === null ? null : expr.trim(), skippedCatchup };
}

export interface PauseResult {
  paused: boolean;
  /** Jobs whose fire missed during the pause was recorded as skipped on resume. */
  skipped: string[];
}

/** Pause or resume every scheduled job (scheduler.paused). While paused each
 *  scheduled fire is recorded as skipped; Run now still works. Resuming does not
 *  run what the pause skipped. */
export function setSchedulerPaused(svc: JobsService, paused: boolean): PauseResult {
  writeSchedulerPaused(svc.workspaceRoot, paused, svc.workspaceConfigPath);
  const skipped: string[] = [];
  if (!paused) {
    for (const cfg of ownedJobs(effectiveJobs(svc))) {
      if (settleCatchup(svc, cfg, "resumed after a pause")) skipped.push(cfg.name);
      if (isJobEnabled(svc, cfg)) reseedNextDue(svc, cfg);
    }
  }
  recordActivity(svc.stateDir, {
    kind: paused ? "jobs.paused" : "jobs.resumed",
    title: paused ? "Scheduled jobs paused" : "Scheduled jobs resumed",
    detail: skipped.length ? `missed while paused, not run: ${skipped.join(", ")}` : undefined,
    href: "/system?tab=jobs",
  });
  return { paused, skipped };
}
