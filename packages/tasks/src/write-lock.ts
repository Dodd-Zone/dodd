import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadSqlite } from "@dodd/core-lib/scheduler-lease";

type Scope = "decision" | "task" | "feedback" | "session log";

/** Only lock acquisition contention is retryable, not arbitrary write errors. */
export class StoreBusyError extends Error {
  readonly errcode = 5;
  constructor(scope: Scope) {
    super(`Another ${scope} write is in progress; try again.`);
  }
}

/** What made the turn to write impossible, whatever the system calls it: the folder .dodd is at fault, not the file that was to be written. */
const lockFaults = new WeakSet<object>();
export const isLockFault = (error: unknown): boolean => typeof error === "object" && error !== null && lockFaults.has(error);
const turn = <T>(take: () => T): T => {
  try {
    return take();
  } catch (error) {
    if (typeof error === "object" && error !== null) lockFaults.add(error);
    throw error;
  }
};

/** The OS releases the lock on exit. Keep the backing file in place so all
 *  compatible writers lock the same file; content still lives in JSON/Markdown.
 *  `waitMs`: how long another writer may hold it before this is a StoreBusyError. */
export function withStoreWrite<T>(stateDir: string, scope: Scope, operation: () => T, waitMs = 500): T {
  const runDir = join(stateDir, "run");
  const lock = turn(() => {
    const sqlite = loadSqlite();
    if (!sqlite) throw new Error("Store updates require a Node runtime with built-in SQLite.");
    mkdirSync(runDir, { recursive: true });
    return new sqlite.DatabaseSync(join(runDir, `${scope.replace(" ", "-")}-writes.sqlite`));
  });
  try {
    try {
      turn(() => lock.exec(`PRAGMA busy_timeout = ${waitMs}; BEGIN IMMEDIATE`));
    } catch (error) {
      if ((error as { errcode?: number })?.errcode === 5) throw new StoreBusyError(scope);
      throw error;
    }
    return operation();
  } finally {
    lock.close();
  }
}
