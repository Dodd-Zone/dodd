export const SCHEDULER_LEASE_FILE: string;
export const SQLITE_UNAVAILABLE_MESSAGE: string;
export function schedulerLeaseFile(workspace: string): string;
export function writeJsonAtomic(file: string, value: unknown): void;
export function readJson(file: string): any;
export function loadSqlite(): Pick<typeof import("node:sqlite"), "DatabaseSync"> | null;
export interface LeaseOwner { pid: number; startedAt: string }
export type AcquireResult =
  | { ok: true }
  | { ok: false; owner: LeaseOwner | null; reason?: string };
export function acquireSchedulerLease(
  file: string,
  opts: { pid?: number; instanceId: string; sqlite?: unknown },
): AcquireResult;
export function refreshSchedulerLease(file: string, instanceId: string): boolean;
export function releaseSchedulerLease(file: string, instanceId: string): void;
export function pidAlive(pid: unknown): boolean;
export interface LeaseDescription {
  state: "free" | "held" | "stale" | "unreadable";
  ownerPid: number | null;
  ownerLive: boolean;
  self: boolean;
  startedAt: string | null;
  heartbeatAt: string | null;
}
export function describeSchedulerLease(file: string, opts?: { selfPid?: number }): LeaseDescription;
