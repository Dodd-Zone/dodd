import "server-only";
import {
  disabledSchedulerStatus,
  embeddedSchedulerStatus,
  publicSchedulerState,
  schedulerDispatching,
  type PublicSchedulerState,
} from "@dodd/core-lib/embedded-scheduler";
import { describeSchedulerLease, schedulerLeaseFile } from "@dodd/core-lib/scheduler-lease";
import { readSupervisorStatus } from "@dodd/core-lib/service-health";
import { WORKSPACE_ROOT } from "@/lib/config";

// Whether scheduled jobs are dispatched for this dashboard's workspace.
// instrumentation.ts boots the lease-gated embedded scheduler once per process
// unless DODD_SCHEDULER=0. It dispatches when it holds the workspace's scheduler
// lease ("owner"); on "standby" another live process (a second dashboard or a
// supervised scheduler) dispatches instead, so jobs still run. With
// DODD_SCHEDULER=0 (the supervised web role, or a UI-only run) jobs run when a
// live process holds the lease with a fresh heartbeat ("disabled", reason
// "dispatched-elsewhere"); otherwise a running supervisor's scheduler role state
// is reported (refused, failed, not dispatching), and DODD_SCHEDULER=0 only
// when no supervisor runs.
// Otherwise ("disabled", "refused", "stopping", "failed", "stopped"), a
// switched-on job never fires on its schedule, so "late" and "never run" stop
// meaning anything: the pages say the scheduler is off instead.

type SchedulerGlobal = typeof globalThis & { __doddSchedulerBooted?: boolean };

function disabledHere() {
  const scheduler = readSupervisorStatus(WORKSPACE_ROOT)?.roles?.scheduler ?? null;
  return disabledSchedulerStatus(describeSchedulerLease(schedulerLeaseFile(WORKSPACE_ROOT)), { scheduler });
}

export function schedulerRunning(): boolean {
  if (process.env.DODD_SCHEDULER === "0") return disabledHere().dispatching;
  const status = embeddedSchedulerStatus();
  if (status) return schedulerDispatching(status);
  return Boolean((globalThis as SchedulerGlobal).__doddSchedulerBooted);
}

/** A freshness warning requires local dispatch to be off and the lease to be free or stale. */
export function schedulerKnownOff(): boolean {
  const state = process.env.DODD_SCHEDULER === "0" ? "disabled" : embeddedSchedulerStatus()?.state;
  if (state !== "disabled" && state !== "refused" && state !== "stopping" && state !== "failed" && state !== "stopped") {
    return false;
  }
  const { state: lease } = describeSchedulerLease(schedulerLeaseFile(WORKSPACE_ROOT));
  return lease === "free" || lease === "stale";
}

/**
 * The scheduler's state for System > Jobs and GET /api/jobs/pause:
 * allowlisted state and reason codes and a fixed message (publicSchedulerState).
 * Raw start errors stay in the dashboard's log; no paths, no ids.
 */
export function schedulerState(): PublicSchedulerState | null {
  if (process.env.DODD_SCHEDULER === "0") return publicSchedulerState(disabledHere());
  return publicSchedulerState(embeddedSchedulerStatus());
}
