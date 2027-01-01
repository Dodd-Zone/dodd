import "server-only";

// Process-wide singleton wrapper around @dodd/jobs. The run-state store is
// backed by a better-sqlite3 connection that must NOT be reopened per request —
// each openJobsService() call opens a fresh SQLite handle, so in a Next.js
// server we open it exactly once and cache it for the life of the process.
// Route handlers import the helpers here instead of calling openJobsService()
// directly. Trigger/enable mutations are Phase 3 and live in @dodd/jobs, not
// here — this module is read-only.

import {
  openJobsService,
  listedJobs,
  listJobsWithState,
  jobDetail,
  triggerJob,
  SettingsUnusable,
  setJobEnabled,
  setJobNote,
  setJobSchedule,
  schedulerPaused,
  setSchedulerPaused,
  workspaceConfigError,
  restartReason,
  runningJobs,
  runOutcome,
  lockBusy,
} from "@dodd/jobs";
import type { JobsService, JobDefinition, JobWithState, JobDetail, RestartReason, TriggerResult, EnabledResult, ScheduleResult, PauseResult } from "@dodd/jobs";
import { settingsUnwritten, withoutPath } from "@/lib/data/read-error";
import { refusalInWords, settingsProblem } from "@/lib/format/invalid-file";
import { makeLogger } from "@/lib/logger";
import type { JobRun } from "@/lib/jobs-data-types";

let cached: JobsService | undefined;

/**
 * Returns the process-wide JobsService, opening it lazily on first call.
 * Lets the service default its repoRoot/dbPath — no overrides. The underlying
 * SQLite connection is opened once and reused for every subsequent request.
 */
export function getJobsService(): JobsService {
  if (!cached) {
    cached = openJobsService();
  }
  return cached;
}

/** The service with the definitions that run. After an edit they are the older ones until the restart, and the list, a job, the counts and
 *  Run now must all go by the same ones. */
export function runningService(): JobsService {
  const svc = getJobsService();
  return { ...svc, jobs: runningJobs(svc) };
}

/** All jobs that run and are listed here, or the one with this name, with their current run-state, via the cached service. */
export function jobsWithState(only?: string): JobWithState[] {
  const svc = listedJobs(runningService());
  return listJobsWithState(only === undefined ? svc : { ...svc, jobs: svc.jobs.filter((j) => j.name === only) });
}

/** Why each of these definitions, read from the disk now, needs a restart to take effect; by job name, without the ones that don't. */
export function restartReasons(now: JobDefinition[]): Map<string, RestartReason> {
  return new Map(now.flatMap((cfg) => {
    const why = restartReason(getJobsService(), cfg);
    return why ? [[cfg.name, why] as const] : [];
  }));
}

/** Recent runs for one job, newest first.
 *
 *  jobDetail() caps at 20, which is under three hours for an hourly job — too
 *  short to answer "how many times did this run in the last 30 days". The
 *  default here covers an hourly job's full month (~720 runs) with room, and
 *  callers filter by date themselves. A dedicated counting query on
 *  @dodd/run-state would be tidier but drags that package's schema and
 *  selftest along for one call site. */
export function recentRunsFor(name: string, limit = 2000) {
  return getJobsService().store.recentRuns(name, limit);
}

/** Job runs keyed by their claude session id (the Sessions page joins on it). */
export function runsBySessionId() {
  return getJobsService().store.runsBySession();
}

/** Detail for one job by name (config + state + recent runs), or null if unknown. */
export function oneJobDetail(name: string): JobDetail | null {
  return jobDetail(runningService(), name);
}

/** One run of a job, also an old one that `recent` no longer holds; null when this job has none with that number. */
export function oneRun(name: string, id: string) {
  const run = /^\d{1,15}$/.test(id) ? getJobsService().store.getRun(Number(id)) : null;
  return run?.jobName === name ? run : null;
}

/** A run of the history as the job's panel shows it. */
export function jobRun(r: NonNullable<ReturnType<typeof oneRun>>): JobRun {
  const { id, degraded, trigger, startedAt, durationMs, exitCode, costUsd, error } = r;
  return { id, outcome: runOutcome(r), degraded, lockBusy: lockBusy(r), trigger, startedAt, durationMs, exitCode, costUsd, error, deniedTools: r.deniedTools ?? [] };
}

// --- control passthroughs (the write side; back the /api/jobs/[name]/* routes) ---

/** Run now runs a job in this process, and the request waits for its end. When the dashboard is told to stop, Next waits for that request and is
 *  killed in the end. On Linux and macOS a job has a process group of its own and would go on alone. So this ends the process first: the
 *  runner stops its job when the process exits, and the next start records the run as interrupted. Pinned by scripts/run-now-stops.selftest.ts. */
async function endsWithDashboard<T>(run: () => Promise<T>): Promise<T> {
  // A second for the other requests that are open.
  const end = () => void setTimeout(() => process.exit(0), 1_000);
  process.once("SIGTERM", end).once("SIGINT", end);
  try {
    return await run();
  } finally {
    process.off("SIGTERM", end).off("SIGINT", end);
  }
}

/** Manually trigger a job by name. Spends tokens for runner: claude jobs; the
 *  lockfile serializes (result.ran is false if another run holds it). `run`: its number in the history. While
 *  dodd.config.yaml can't be used an agent job is refused; that error has the `status` for the route. */
export async function triggerJobByName(name: string): Promise<TriggerResult & { run: number | null }> {
  const svc = runningService();
  const done = await endsWithDashboard(() => triggerJob(svc, name)).catch((err: unknown) => {
    throw err instanceof SettingsUnusable ? Object.assign(new Error(`${err.message}: ${withoutPath(settingsProblem(err.problem))}`), { status: 409 }) : err;
  });
  return { ...done, run: done.ran ? svc.store.getLastRun(name)?.id ?? null : null };
}

/** A change of dodd.config.yaml. Where the file or the system refuses it, the error says why in a sentence, and its `path` is for the log only. */
function saved<T>(change: () => T): T {
  try {
    return change();
  } catch (err) {
    const unwritten = settingsUnwritten("workspace", err);
    if (unwritten) makeLogger("jobs").error("dodd.config.yaml not written", { error: (err as Error).message });
    const words = unwritten ?? refusalInWords((err as Error).message);
    throw words ? Object.assign(new Error(words), { path: getJobsService().workspaceConfigPath }) : err;
  }
}

/** Enable/disable a job, written to dodd.config.yaml (null clears the override -> definition default). */
export function setJobEnabledByName(name: string, enabled: boolean | null): EnabledResult {
  return saved(() => setJobEnabled(runningService(), name, enabled));
}

/** Set or clear a job's note (jobs.<name>.note: why it is off, say). `before`: the note that stood there when the typing began; where another
 *  one stands there by now, nothing is saved. */
export function setJobNoteByName(name: string, note: string | null, before?: string): { job: string; note: string | null } {
  const now = before === undefined ? undefined : jobsWithState(name)[0]?.note ?? "";
  if (now !== before) throw new Error("The note was changed elsewhere in the meantime.");
  return saved(() => setJobNote(runningService(), name, note));
}

/** Set (cron) or clear (null) a job's schedule override; validated, written to dodd.config.yaml. */
export function setJobScheduleByName(name: string, cron: string | null, timezone?: string): ScheduleResult {
  return saved(() => setJobSchedule(runningService(), name, cron, timezone));
}

/** scheduler.paused: every scheduled fire is skipped while true. */
export function allJobsPaused(): boolean {
  return schedulerPaused(getJobsService());
}

/** Pause or resume every scheduled job. Resuming never runs what the pause skipped. */
export function setAllJobsPaused(paused: boolean): PauseResult {
  return saved(() => setSchedulerPaused(runningService(), paused));
}

/** Where enabled lives, and why the file can't be used when it is broken (Claude jobs are then off). */
export function workspaceConfigStatus(): { path: string; error: string | null } {
  const svc = getJobsService();
  const error = workspaceConfigError(svc);
  return { path: svc.workspaceConfigPath, error: error && settingsProblem(error) };
}
