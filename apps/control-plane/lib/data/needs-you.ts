import "server-only";

// Everything Needs you is built from, loaded once: the Overview renders it and
// /api/brief summarises it, so the two cannot disagree. Every source settles on
// its own; one that fails is named in `unchecked` instead of read as "nothing
// wrong".

import { listDecisions } from "@dodd/tasks";
import type { JobWithState } from "@dodd/jobs";
import { STATE_ROOT } from "@/lib/config";
import { contributions } from "@/lib/data/contributions";
import { getInbound, getInvestigations, getJobs, getReports } from "@/lib/data/server";
import { buildAttention } from "@/lib/data/attention";
import { getLessonsState } from "@/lib/data/lessons";
import { releasesWaiting } from "@/lib/data/install";
import { taskStore } from "@/lib/data/tasks";
import { untrackedSessions } from "@/lib/data/sessions";
import { schedulerRunning, schedulerState } from "@/lib/scheduler-state";
import { allJobsPaused } from "@/lib/jobs";
import { timed } from "@/lib/perf";

/** A supervised scheduler that is not dispatching is named by its fixed public
 *  message (its real state); other states keep their reason code. */
function offReason(s: ReturnType<typeof schedulerState>): string | null {
  if (!s) return null;
  return s.reason === "supervised-not-dispatching" ? (s.message ?? s.reason) : s.reason;
}

export async function loadNeedsYou() {
  const contrib = contributions();
  const [reports, inbound, jobs, investigations, tasks, untracked, questions, lessons, releases] = await Promise.allSettled([
    getReports(),
    getInbound(),
    getJobs(),
    getInvestigations(),
    // Read from content/tasks/ on every render; nothing is kept in memory.
    Promise.resolve().then(() => timed("tasks list", () => taskStore().list())),
    // The session reader is a child process; a short limit keeps a slow
    // transcript folder from holding anything up (there is then no notice).
    timed("untracked sessions", () => untrackedSessions(4_000)),
    Promise.resolve().then(() => timed("decisions", () => listDecisions(STATE_ROOT, { open: true }))),
    Promise.resolve().then(() => timed("lessons", () => getLessonsState())),
    // Local tags only (release-check fetches them), so no network here.
    releasesWaiting(),
  ]);

  const jobList: JobWithState[] = jobs.status === "fulfilled" ? jobs.value.states : [];
  const attention = buildAttention({
    jobs: jobList,
    reports: reports.status === "fulfilled" ? reports.value : [],
    inbound: inbound.status === "fulfilled" ? inbound.value : null,
    investigations: investigations.status === "fulfilled" ? investigations.value : [],
    rules: contrib.attention,
    tasks: tasks.status === "fulfilled" ? tasks.value : undefined,
    untrackedSessions: untracked.status === "fulfilled" ? untracked.value : undefined,
    decisions: questions.status === "fulfilled" ? questions.value : undefined,
    schedulerRunning: schedulerRunning(),
    jobsPaused: (() => {
      try {
        return allJobsPaused();
      } catch {
        return false;
      }
    })(),
    schedulerOffReason: offReason(schedulerState()),
    releases: releases.status === "fulfilled" ? releases.value : undefined,
    lessons:
      lessons.status === "fulfilled"
        ? {
            pending: lessons.value.pending.length,
            approvals: lessons.value.approvals.length,
            paused: lessons.value.activation.status === "none" ? lessons.value.activation.paused ?? 0 : lessons.value.activation.status === "corrupt" ? -1 : 0,
            errors: lessons.value.problems.filter((p) => p.errors.length).length,
            intakeErrors: new Set((lessons.value.intake?.errors ?? []).map((e) => e.path)).size,
            recurredAfterInjection: lessons.value.escalations.filter((e) => e.afterFire > 0).map((e) => ({ id: e.lesson, title: e.title, times: e.afterFire })),
          }
        : undefined,
  });

  // Which sources could not be consulted. Named explicitly so an
  // all-clear is never claimed over data we failed to read.
  const unchecked = (
    [
      ["jobs", jobs],
      ["reports", reports],
      ["inbound", inbound],
      ["investigations", investigations],
      ["tasks", tasks],
      ["lessons", lessons],
    ] as const
  )
    .filter(([, r]) => r.status === "rejected")
    .map(([name]) => name);

  return { contrib, reports, inbound, jobs, investigations, tasks, untracked, questions, lessons, releases, jobList, attention, unchecked };
}
