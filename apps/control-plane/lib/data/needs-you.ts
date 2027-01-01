import "server-only";

// Everything Needs you is built from, loaded once: the Overview renders it and
// /api/brief summarises it, so the two cannot disagree. Every source settles on
// its own; one that fails is named in `unchecked` instead of read as "nothing
// wrong".

import { readDecisions, type Decision } from "@dodd/tasks";
import { readRounds } from "@dodd/tasks/rounds";
import type { JobWithState } from "@dodd/jobs";
import { STATE_ROOT } from "@/lib/config";
import { contributions } from "@/lib/data/contributions";
import { getInbound, getJobs, getReports } from "@/lib/data/server";
import { buildAttention } from "@/lib/data/attention";
import { getLessonsState } from "@/lib/data/lessons";
import { releasesWaiting } from "@/lib/data/install";
import { sessionTracking, taskStore } from "@/lib/data/tasks";
import { SessionReaderTimeout, unreadableAgents, untrackedSessions } from "@/lib/data/sessions";
import { counted } from "@/lib/pages/words";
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
  const [reports, inbound, jobs, tasks, untracked, decisions, rounds, lessons, releases] = await Promise.allSettled([
    getReports(),
    getInbound(),
    getJobs(),
    // Checked against content/tasks/ on every render; only changed files are read again.
    Promise.resolve().then(() => timed("tasks list", () => taskStore().list())),
    // The session reader is a child process; a short limit keeps a slow
    // transcript folder from holding anything up (there is then no notice).
    timed("untracked sessions", () => untrackedSessions(4_000)),
    Promise.resolve().then(() => timed("decisions", () => readDecisions(STATE_ROOT, { open: true }))),
    Promise.resolve().then(() => timed("rounds", () => readRounds(STATE_ROOT))),
    Promise.resolve().then(() => timed("lessons", () => getLessonsState())),
    // Local tags only (release-check fetches them), so no network here.
    releasesWaiting(),
  ]);

  // The questions that could be read; `unchecked` says when one of them couldn't.
  const questions: PromiseSettledResult<Decision[]> = decisions.status === "fulfilled" ? { status: "fulfilled", value: decisions.value.decisions } : decisions;
  const questionsShort = decisions.status === "rejected" || decisions.value.unread.length > 0;

  const jobList: JobWithState[] = jobs.status === "fulfilled" ? jobs.value.states : [];
  const attention = buildAttention({
    jobs: jobList,
    reports: reports.status === "fulfilled" ? reports.value : [],
    inbound: inbound.status === "fulfilled" ? inbound.value : null,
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
  const unchecked: string[] = (
    [
      ["jobs", jobs],
      ["reports", reports],
      ["inbound", inbound],
      ["tasks", tasks],
      ["lessons", lessons],
      ["releases", releases],
    ] as const
  )
    .filter(([, r]) => r.status === "rejected")
    .map(([name]) => name);
  if (questionsShort) unchecked.push("questions");
  if (rounds.status === "rejected" || rounds.value.unread.length) unchecked.push("rounds of questions");
  // A reader that only ran into its short time limit is slow, not broken: there is then no notice, as the limit means.
  // A home that can't be listed answers "no sessions", so it is asked about too (untrackedSessions reads Claude Code's).
  const sessionsFailed = untracked.status === "rejected" ? !(untracked.reason instanceof SessionReaderTimeout) : unreadableAgents().includes("claude");
  if (sessionsFailed) unchecked.push("sessions");
  // A session log that can't be read is named: its session may be counted as untracked. Of many, the first three: the brief has little room.
  try {
    const { unreadLogs: logs } = sessionTracking();
    unchecked.push(...logs.slice(0, 3).map((rel) => `content/${rel}`));
    if (logs.length > 3) unchecked.push(counted(logs.length - 3, "more session log"));
  } catch {
    if (!sessionsFailed) unchecked.push("sessions");
  }

  return { contrib, reports, inbound, jobs, tasks, untracked, questions, rounds, lessons, releases, jobList, attention, unchecked };
}
