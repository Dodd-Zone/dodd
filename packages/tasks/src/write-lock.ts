import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { againWhenChanged, FileChangedError } from "@dodd/core-lib/fs-atomic";
import { loadSqlite } from "@dodd/core-lib/scheduler-lease";

type Scope = "decision" | "task" | "feedback" | "session log";

/** Another writer is at work: Dodd's own (the lock), or a program that saves the same file all the time. Nothing was
 *  written, and the same call can be made again. Not for arbitrary write errors. */
export class StoreBusyError extends Error {
  readonly errcode = 5;
  constructor(scope: Scope, message = `Another ${scope} write is in progress; try again.`) {
    super(message);
  }
}

/** Runs a read-change-write, again when an editor saved the file in between. */
export function overSaves<T>(scope: Scope, run: () => T): T {
  try {
    return againWhenChanged(run);
  } catch (error) {
    if (error instanceof FileChangedError) throw new StoreBusyError(scope, error.message);
    throw error;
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
