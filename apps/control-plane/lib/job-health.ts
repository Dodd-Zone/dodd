// A job's state as one word and severity, ranked so the worst sorts first (System > Jobs). Pure, so a
// selftest can check it (scripts/status-jobs.selftest.ts).

import type { Severity } from "@/components/ui/Chips";
import type { JobSummary } from "@/lib/types";

/** Whether a job is late: switched on here, past its grace period, and its scheduler is dispatching (`firing`:
 *  not off, not paused). The one rule behind the Late chip, the job inspector, Needs you and the brief. */
export function jobIsLate(st: { late?: boolean; enabled: boolean; managedBy: string }, firing: boolean): boolean {
  return Boolean(st.late) && st.enabled && st.managedBy === "jobs" && firing;
}

export type Health = { word: string; severity: Severity; rank: number };

/** `firing`: this scheduler is dispatching and not paused. A job whose scheduler is off or paused cannot be
 *  late (nothing was due to start it), so its stale overdue time never reads "Late". */
export function healthOf(j: JobSummary, firing = true): Health {
  const st = j.state;
  if (j.invalid) return { word: "Invalid", severity: "critical", rank: 0 };
  if (!st) return { word: "No state", severity: "notice", rank: 6 };
  const lr = st.lastRun;
  const local = st.managedBy === "jobs" && st.enabled;
  if (lr?.status === "running") return { word: "Running", severity: "notice", rank: 4 };
  if (jobIsLate(st, firing)) return { word: "Late", severity: "critical", rank: 1 };
  if (local && lr?.status === "failed") return { word: (st.consecutiveFailures ?? 0) >= 3 ? "Failing" : "Failed", severity: "critical", rank: 2 };
  if (local && lr?.degraded) return { word: "Degraded", severity: "attention", rank: 3 };
  if (!lr) return { word: "Never run", severity: "notice", rank: 7 };
  if (!local) return { word: st.managedBy !== "jobs" ? "Runs elsewhere" : "Off", severity: "notice", rank: 8 };
  return { word: "On", severity: "success", rank: 5 };
}
