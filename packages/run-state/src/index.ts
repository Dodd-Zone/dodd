// @dodd/run-state — Drizzle/SQLite run-history + per-job state store.
// Consumed as TypeScript source via tsx (no build step).

export { openRunStore, INTERRUPTED_SCHEDULED_RUN, INTERRUPTED_CLEANUP_NOT_VERIFIED, RUN_LOCK_BUSY } from "./store.ts";
export type {
  RunStore,
  StartRunArgs,
  FinishRunArgs,
  SkipArgs,
  RunUsage,
} from "./store.ts";

export { jobRuns, jobsState, CREATE_SQL, ADDED_COLUMNS } from "./schema.ts";
export type { RunRow, JobStateRow, Trigger, RunStatus } from "./schema.ts";
