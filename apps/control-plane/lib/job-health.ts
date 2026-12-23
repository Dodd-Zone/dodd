// What a job's row says about its state. One rule for the list, for ?status= and for every other page that counts failing jobs.
// Pure; pinned by scripts/jobs-list.selftest.ts.

import type { StatusName } from "@dodd/ui";
import type { JobRunOutcome, JobState, JobSummary } from "@/lib/types";

/** Whether a job is late: switched on here, past its grace period, and its scheduler is dispatching (`firing`:
 *  not off, not paused). The one rule behind the Late status, the job's panel, Needs you and the brief. */
export function jobIsLate(st: { late?: boolean; enabled: boolean; managedBy: string }, firing: boolean): boolean {
  return Boolean(st.late) && st.enabled && st.managedBy === "jobs" && firing;
}

/** Whether a job is failing: this scheduler runs it, it is on, and its latest run failed. A run that was refused is not its latest one. */
export function jobFails(st: { enabled: boolean; managedBy: string; lastRun: { status: string } | null }): boolean {
  return st.enabled && st.managedBy === "jobs" && st.lastRun?.status === "failed";
}

/** A run that ended well, but a tool was refused to its agent, or the agent's report could not be read. What it made may be complete or not. */
export const CHECK_RESULT = "Check result";

const NO_LEASE = "Dodd can't tell whether another process starts them, and tries again by itself.";
/** Why no job starts by itself, by the scheduler's reason (SCHEDULER_REASONS in @dodd/core-lib/embedded-scheduler). */
const OFF: Record<string, string> = {
  "DODD_SCHEDULER=0": "This dashboard was started without its scheduler. Restart it in the usual way.",
  "supervised-not-dispatching": "The process that should start them is not working. Restart Dodd.",
  "sqlite-unavailable": "The scheduler needs Node.js 24 or newer. Restart Dodd with it.",
  "start-failed": "The scheduler could not start. Restart Dodd to try again.",
  unreadable: NO_LEASE, "lease-unavailable": NO_LEASE, "lease-lost": NO_LEASE,
};
export function whyOff({ state, reason }: { state: string; reason: string | null }): string {
  return OFF[reason ?? ""] ?? (state === "stopping" || state === "stopped" ? "The scheduler has stopped. Restart Dodd to start it again." : "Dodd can't say why. Restart it to try again.");
}

/** What ?status= can ask for. */
export type JobAnswer = "failing" | "on" | "off";
export interface JobStatus {
  kind: StatusName;
  label: string;
  /** What the job answers to: a failing one is on, too. One that runs elsewhere is neither on nor off here. */
  is: readonly JobAnswer[];
}

/** A new job, or a new definition of one, takes effect only when Dodd is started again. */
export const RESTART_NEEDED = "Restart needed";

/** `firing`: this scheduler is dispatching and not paused. Otherwise nothing was due to start a job, so none is late. */
export function jobStatus({ state: st, invalid, restart }: Pick<JobSummary, "state" | "invalid"> & { restart?: string | null }, firing: boolean): JobStatus {
  if (invalid) return { kind: "failed", label: "Can't be read", is: [] };
  if (!st && restart) return { kind: "waiting", label: RESTART_NEEDED, is: [] };
  if (!st) return { kind: "unknown", label: "State unknown", is: [] };
  if (st.managedBy !== "jobs") return { kind: "off", label: "Runs elsewhere", is: [] };
  if (st.lastRun?.status === "running") return { kind: "running", label: "Running", is: [st.enabled ? "on" : "off"] };
  if (!st.enabled) return { kind: "off", label: "Off", is: ["off"] };
  if (jobFails(st)) return { kind: "failed", label: "Failed", is: ["failing", "on"] };
  if (st.scheduleError) return { kind: "attention", label: "Not scheduled", is: ["on"] }; // also the reason why it is late
  if (jobIsLate(st, firing)) return { kind: "late", label: "Late", is: ["on"] };
  if (st.lastRun?.degraded) return { kind: "attention", label: CHECK_RESULT, is: ["on"] };
  return { kind: "active", label: "On", is: ["on"] };
}

/** An agent job spends tokens; a script does not. The words are of its own definition: "Agent · claude", "Script · node". */
export function jobRunner(st: { runner: string; agent?: { harness: string } }): { is: "agent" | "script"; label: string } {
  const agent = (st.agent?.harness ?? (st.runner === "node" ? undefined : st.runner))?.replace(/^claude-code$/, "claude");
  return agent ? { is: "agent", label: `Agent · ${agent}` } : { is: "script", label: `Script · ${st.runner}` };
}

/** What came of one run, as its row and its log say it. */
export function runStatus(r: { outcome: JobRunOutcome; degraded: boolean; lockBusy: boolean }): { kind: StatusName; label: string } {
  if (r.lockBusy) return { kind: "skipped", label: "Not started" }; // another run was going
  if (r.outcome === "completed") return r.degraded ? { kind: "attention", label: CHECK_RESULT } : { kind: "done", label: "Success" };
  if (r.outcome === "failed" || r.outcome === "interrupted" || r.outcome === "refused") return { kind: "failed", label: r.outcome === "failed" ? "Failed" : r.outcome === "refused" ? "Refused" : "Interrupted" };
  return r.outcome === "running" ? { kind: "running", label: "Running" } : { kind: "skipped", label: r.outcome === "missed" ? "Missed" : "Skipped" };
}

/** "0.4M", "12K": what a run of an agent took. */
export const tokenWords = (n: number): string => (n >= 100_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

/**
 * What came of a job's runs in 30 days: "3 runs: 1 completed, 2 failed, 1 to check. Not started: 2 refused". The number is the sum of the runs
 * that started; what never started stands apart, at the end. (`runs` of the data counts some refused ones too.)
 */
export function runsLine(w: JobState["last30d"] | undefined, cost?: string): string {
  if (!w) return "no runs";
  const some = (outcomes: readonly JobRunOutcome[]) => outcomes.filter((o) => w.outcomes?.[o]).map((o) => `${w.outcomes![o]} ${o}`);
  const ran = w.outcomes ? w.outcomes.completed + w.outcomes.failed + w.outcomes.interrupted : w.runs;
  const what = [...(w.outcomes ? some(["completed", "failed", "interrupted"]) : w.failed ? [`${w.failed} failed`] : [])];
  if (w.degraded) what.push(`${w.degraded} to check`);
  if (w.cleanupNotVerified) what.push(`${w.cleanupNotVerified} stopped with process cleanup not verified (leftover processes may still run)`);
  if (ran && cost) what.push(cost);
  const not = some(["refused", "missed", "skipped"]);
  return `${ran ? `${ran} run${ran === 1 ? "" : "s"}` : "no runs"}${what.length ? `: ${what.join(", ")}` : ""}${not.length ? `. Not started: ${not.join(", ")}` : ""}`;
}

/** What the job does, in one line: its display.summary, else the first sentence of its description. */
export function jobSummary(st: (Pick<JobState, "description"> & { display: { summary?: string } }) | null | undefined): string | undefined {
  const text = st?.display.summary || st?.description?.replace(/\s+/g, " ").trim();
  if (!text || st?.display.summary) return text || undefined;
  const first = /^(.+?[.!?])(\s|$)/.exec(text)?.[1] ?? text;
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}
