import "server-only";

// GET /api/jobs/facts: what System > Jobs says about a job beyond its state. A source that can't be read is named,
// so that a job without an entry, or a count of 0, is never taken for "all is well".

import {
  discoverJobDefinitions, effectiveJob, isJobEnabled, isListedJob, loadWorkspaceConfig, lockBusy, runningJobs, runOutcome, standsAt, unreadableDefinitions,
  type JobDefinition, type JobsService,
} from "@dodd/jobs";
import { runFailed } from "@dodd/tasks/counts";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { getJobsService } from "@/lib/jobs";
import type { JobFacts } from "@/lib/jobs-data-types";

/** Far enough back to pass a long pause, which records a skip for every fire. */
const RUNS_BACK = 200;
const RAN = new Set(["completed", "failed", "interrupted"]);

/** `runs`: the definition the scheduler runs. After an edit it is the older one until the restart, and the job list goes by it, too. */
function factsOf(svc: JobsService, defined: JobDefinition, runs: JobDefinition | undefined): JobFacts["jobs"][string] {
  const job = effectiveJob(svc, runs ?? defined);
  const on = isJobEnabled(svc, job);
  const runner = job.runner === "claude" ? "agent" : "script";
  const ran = runner === "agent" ? svc.store.recentRuns(job.name, RUNS_BACK).find((r) => RAN.has(runOutcome(r)) && !lockBusy(r)) : undefined;
  return {
    // The rule of System > Jobs' filter and of the shared counter: on, run here, and the latest run failed. A job that waits for a restart to be
    // run at all has no state in the list, so it isn't failing there either.
    failing: Boolean(runs) && on && job.managedBy === "jobs" && runFailed(svc.store.getLastRun(job.name)),
    onSince: on ? svc.store.onSince(job.name) : null,
    lastTokens: ran?.tokensEstimate ?? null,
    runner,
  };
}

/** Of one job that runs: since when it is on, and what the last run of its agent took. */
export function runningFacts(name: string): Pick<JobFacts["jobs"][string], "onSince" | "lastTokens"> {
  const svc = getJobsService();
  const runs = runningJobs(svc).find((job) => job.name === name);
  const { onSince, lastTokens } = runs ? factsOf(svc, runs, runs) : { onSince: null, lastTokens: null };
  return { onSince, lastTokens };
}

export async function loadJobFacts(): Promise<JobFacts> {
  const facts: JobFacts = { jobs: {}, failing: 0, unread: [] };
  const unread = (source: string, reason: string) => void facts.unread.push({ source, reason });

  // Discovery passes over a folder it isn't allowed to look into, and its jobs are then just not there.
  const hidden = unreadableDefinitions(ROOT, WORKSPACE_ROOT);
  if (hidden) unread("job definitions", `${hidden === 1 ? "1 folder" : `${hidden} folders`} of job definitions can't be read, so jobs may be missing.`);

  let found: ReturnType<typeof discoverJobDefinitions>;
  try {
    // Found anew each time: a definition that was repaired counts again without a restart.
    found = discoverJobDefinitions(ROOT, WORKSPACE_ROOT);
  } catch {
    unread("job definitions", "The folders of the jobs can't be read.");
    return facts;
  }
  if (found.errors.length) unread("job definitions", `${found.errors.length === 1 ? "A job definition" : `${found.errors.length} job definitions`} can't be read.`);

  let svc: JobsService;
  try {
    svc = getJobsService();
  } catch {
    unread("run history", "The record of job runs can't be read.");
    return facts;
  }
  const settings = loadWorkspaceConfig(WORKSPACE_ROOT, svc.workspaceConfigPath);
  if (settings.error || standsAt(svc.workspaceConfigPath) === "hidden") unread("settings", "The settings can't be read, so which jobs are on may be wrong.");

  const running = new Map(runningJobs(svc).map((job) => [job.name, job]));
  for (const defined of found.jobs) {
    if (!isListedJob(defined, settings)) continue;
    try {
      const one = factsOf(svc, defined, running.get(defined.name));
      facts.jobs[defined.name] = one;
      if (one.failing) facts.failing += 1;
    } catch {
      unread("run history", "The record of job runs can't be read.");
      break;
    }
    // Each job is a few queries; other requests get their turn between them.
    await new Promise((resolve) => setImmediate(resolve));
  }
  return facts;
}
