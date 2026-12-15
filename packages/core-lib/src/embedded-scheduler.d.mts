export type EmbeddedSchedulerState = "acquiring" | "disabled" | "refused" | "standby" | "owner" | "stopping" | "failed" | "stopped";
export type SchedulerReason =
  | "DODD_SCHEDULER=0"
  | "sqlite-unavailable"
  | "held"
  | "unreadable"
  | "lease-unavailable"
  | "lease-lost"
  | "stop"
  | "start-failed"
  | "dispatched-elsewhere"
  | "supervised-not-dispatching";
export interface EmbeddedSchedulerStatus {
  mode: "embedded" | "supervised";
  state: EmbeddedSchedulerState;
  reason: SchedulerReason | null;
  /** A fixed text for state and reason (schedulerMessage); never a raw error. */
  message: string | null;
  pid: number;
  since: string;
  ownerPid: number | null;
  ownerStartedAt: string | null;
  nextRetryAt: string | null;
  dispatchStartedAt: string | null;
  ready: boolean;
  /** Consecutive failed lease heartbeats while owner (reset on success). */
  heartbeatFailures: number;
}
/** What may leave the process: allowlisted codes and a fixed message. */
export interface PublicSchedulerState {
  state: EmbeddedSchedulerState | "unknown";
  reason: SchedulerReason | "other" | null;
  message: string | null;
  ownerPid: number | null;
  nextRetryAt: string | null;
  since: string;
}
export interface EmbeddedSchedulerController {
  status(): EmbeddedSchedulerStatus;
  /** Resolves once dispatch has stopped and the lease is released; never rejects. */
  stop(): Promise<void>;
}
export const DEFAULT_RETRY_MS: number;
export const DEFAULT_REFRESH_MS: number;
export const LOST_AFTER_FAILURES: number;
export const SCHEDULER_STATES: readonly EmbeddedSchedulerState[];
export const SCHEDULER_REASONS: readonly SchedulerReason[];
export function schedulerMessage(state: string, reason: string | null, ownerPid?: number | null, roleState?: string | null): string | null;
export const SUPERVISED_ROLE_STATES: readonly string[];
export const LEASE_HEARTBEAT_FRESH_MS: number;
export function publicSchedulerState(status: Partial<EmbeddedSchedulerStatus> | null | undefined): PublicSchedulerState | null;
export function embeddedSchedulerStatus(): EmbeddedSchedulerStatus | null;
export function schedulerDispatching(status?: EmbeddedSchedulerStatus | null): boolean;
export function disabledSchedulerStatus(
  lease: { state: string; ownerPid: number | null; ownerLive: boolean; self: boolean; heartbeatAt?: string | null } | null | undefined,
  opts?: { now?: number; scheduler?: { state?: string; refused?: { code?: string } | null } | null },
): {
  state: "disabled" | "refused" | "failed";
  reason: "dispatched-elsewhere" | "supervised-not-dispatching" | "sqlite-unavailable" | "start-failed" | "DODD_SCHEDULER=0";
  roleState?: string | null;
  ownerPid: number | null;
  dispatching: boolean;
};
export function startEmbeddedScheduler(opts: {
  workspace: string;
  start: (signal: AbortSignal) => Promise<{ stop(): unknown }> | { stop(): unknown };
  mode?: "embedded" | "supervised";
  env?: NodeJS.ProcessEnv;
  retryMs?: number;
  refreshMs?: number;
  log?: (line: string) => void;
  logError?: (line: string) => void;
  sqlite?: unknown;
}): EmbeddedSchedulerController;
