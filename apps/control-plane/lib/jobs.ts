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
  listJobsWithState,
  jobDetail,
  triggerJob,
  setJobEnabled,
  setJobNote,
  setJobSchedule,
  schedulerPaused,
  setSchedulerPaused,
  workspaceConfigError,
  restartReason,
  runningJobs,
} from "@dodd/jobs";
import type { JobsService, JobDefinition, JobWithState, JobDetail, RestartReason, TriggerResult, EnabledResult, ScheduleResult, PauseResult } from "@dodd/jobs";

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

/** All jobs that run, with their current run-state, via the cached service. */
export function jobsWithState(): JobWithState[] {
  const svc = getJobsService();
  return listJobsWithState({ ...svc, jobs: runningJobs(svc) });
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
  return jobDetail(getJobsService(), name);
}

/** One run of a job, also an old one that `recent` no longer holds; null when this job has none with that number. */
export function oneRun(name: string, id: string) {
  const run = /^\d{1,15}$/.test(id) ? getJobsService().store.getRun(Number(id)) : null;
  return run?.jobName === name ? run : null;
}

// --- control passthroughs (the write side; back the /api/jobs/[name]/* routes) ---

/** Manually trigger a job by name. Spends tokens for runner: claude jobs; the
 *  lockfile serializes (result.ran is false if another run holds it). */
export function triggerJobByName(name: string): Promise<TriggerResult> {
  return triggerJob(getJobsService(), name);
}

/** Enable/disable a job, written to dodd.config.yaml (null clears the override -> definition default). */
export function setJobEnabledByName(name: string, enabled: boolean | null): EnabledResult {
  return setJobEnabled(getJobsService(), name, enabled);
}

/** Set or clear a job's note (jobs.<name>.note: why it is off, say). */
export function setJobNoteByName(name: string, note: string | null): { job: string; note: string | null } {
  return setJobNote(getJobsService(), name, note);
}

/** Set (cron) or clear (null) a job's schedule override; validated, written to dodd.config.yaml. */
export function setJobScheduleByName(name: string, cron: string | null, timezone?: string): ScheduleResult {
  return setJobSchedule(getJobsService(), name, cron, timezone);
}

/** scheduler.paused: every scheduled fire is skipped while true. */
export function allJobsPaused(): boolean {
  return schedulerPaused(getJobsService());
}

/** Pause or resume every scheduled job. Resuming never runs what the pause skipped. */
export function setAllJobsPaused(paused: boolean): PauseResult {
  return setSchedulerPaused(getJobsService(), paused);
}

/** Where enabled lives, and its error when the file is broken (Claude jobs are then off). */
export function workspaceConfigStatus(): { path: string; error: string | null } {
  const svc = getJobsService();
  return { path: svc.workspaceConfigPath, error: workspaceConfigError(svc) };
}
