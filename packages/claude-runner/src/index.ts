// @dodd/claude-runner — spawn claude -p for a job with its scoped allowlist,
// timeout, output capture, and a PID-aware run lock. Consumed as TS source via tsx.

export { buildClaudeInvocation } from "./build-args.ts";
export type { RunContext, ClaudeInvocation, PermissionMode } from "./build-args.ts";

export { runClaudeJob, spawnCapture, parseClaudeJson, interpretSpawnResult, writeRunLog, CANCELLED_AT_SHUTDOWN } from "./run.ts";
export type { RunResult, SpawnResult, SpawnOptions, RunJobOptions, ClaudeJsonResult } from "./run.ts";

export { acquireLock, releaseLock, isHeld, readLock, withLock, clearStaleLock, noteChild, processStartMs } from "./lock.ts";
export type { LockInfo } from "./lock.ts";
