import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadSqlite } from "@dodd/core-lib/scheduler-lease";

/** Only lock acquisition contention is retryable, not arbitrary write errors. */
export class StoreBusyError extends Error {
  readonly errcode = 5;
  constructor(scope: "decision" | "task" | "feedback") {
    super(`Another ${scope} write is in progress; try again.`);
  }
}

/** The OS releases the lock on exit. Keep the backing file in place so all
 *  compatible writers lock the same file; content still lives in JSON/Markdown. */
export function withStoreWrite<T>(stateDir: string, scope: "decision" | "task" | "feedback", operation: () => T): T {
  const sqlite = loadSqlite();
  if (!sqlite) throw new Error("Store updates require a Node runtime with built-in SQLite.");
  const runDir = join(stateDir, "run");
  mkdirSync(runDir, { recursive: true });
  const lock = new sqlite.DatabaseSync(join(runDir, `${scope}-writes.sqlite`));
  try {
    try {
      lock.exec("PRAGMA busy_timeout = 500; BEGIN IMMEDIATE");
    } catch (error) {
      if ((error as { errcode?: number })?.errcode === 5) throw new StoreBusyError(scope);
      throw error;
    }
    return operation();
  } finally {
    lock.close();
  }
}
