// What a job's row says about its state. One rule for the list, for ?status= and for every other page that counts failing jobs.
// Pure; pinned by scripts/jobs-list.selftest.ts.

import type { StatusName } from "@dodd/ui";
import type { JobState, JobSummary } from "@/lib/types";

/** Whether a job is late: switched on here, past its grace period, and its scheduler is dispatching (`firing`:
 *  not off, not paused). The one rule behind the Late status, the job's panel, Needs you and the brief. */
export function jobIsLate(st: { late?: boolean; enabled: boolean; managedBy: string }, firing: boolean): boolean {
  return Boolean(st.late) && st.enabled && st.managedBy === "jobs" && firing;
}

/** Whether a job is failing: this scheduler runs it, it is on, and its latest run failed. A run that was refused is not its latest one. */
export function jobFails(st: { enabled: boolean; managedBy: string; lastRun: { status: string } | null }): boolean {
  return st.enabled && st.managedBy === "jobs" && st.lastRun?.status === "failed";
}

/** What ?status= can ask for. */
export type JobAnswer = "failing" | "on" | "off";
export interface JobStatus {
  kind: StatusName;
  label: string;
  /** What the job answers to: a failing one is on, too. One that runs elsewhere is neither on nor off here. */
  is: readonly JobAnswer[];
}

/** `firing`: this scheduler is dispatching and not paused. Otherwise nothing was due to start a job, so none is late. */
export function jobStatus({ state: st, invalid }: Pick<JobSummary, "state" | "invalid">, firing: boolean): JobStatus {
  if (invalid) return { kind: "failed", label: "Can't be read", is: [] };
  if (!st) return { kind: "unknown", label: "State unknown", is: [] };
  if (st.managedBy !== "jobs") return { kind: "off", label: "Runs elsewhere", is: [] };
  if (st.lastRun?.status === "running") return { kind: "running", label: "Running", is: [st.enabled ? "on" : "off"] };
  if (!st.enabled) return { kind: "off", label: "Off", is: ["off"] };
  if (jobFails(st)) return { kind: "failed", label: "Failed", is: ["failing", "on"] };
  if (jobIsLate(st, firing)) return { kind: "late", label: "Late", is: ["on"] };
  if (st.scheduleError) return { kind: "attention", label: "Not scheduled", is: ["on"] };
  if (st.lastRun?.degraded) return { kind: "attention", label: "Degraded", is: ["on"] };
  return { kind: "active", label: "On", is: ["on"] };
}

/** An agent job spends tokens; a script does not. The words are of its own definition: "Agent · claude", "Script · node". */
export function jobRunner(st: Pick<JobState, "runner" | "agent">): { is: "agent" | "script"; label: string } {
  const agent = (st.agent?.harness ?? (st.runner === "node" ? undefined : st.runner))?.replace(/^claude-code$/, "claude");
  return agent ? { is: "agent", label: `Agent · ${agent}` } : { is: "script", label: `Script · ${st.runner}` };
}

/** What the job does, in one line: its display.summary, else the first sentence of its description. */
export function jobSummary(st: Pick<JobState, "display" | "description"> | null | undefined): string | undefined {
  const text = st?.display.summary || st?.description?.replace(/\s+/g, " ").trim();
  if (!text || st?.display.summary) return text || undefined;
  const first = /^(.+?[.!?])(\s|$)/.exec(text)?.[1] ?? text;
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}
