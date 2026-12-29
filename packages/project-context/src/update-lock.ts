// The lock of one source file while an update of it is applied, declined or reconciled. It records who holds it, so a lock
// left by a process that is dead for certain is taken over (@dodd/core-lib/locks: one taker at a time, and only the record
// that was judged). Every other lock stays, whatever its age: a live process, another machine or system, a lock without a
// process (Dodd up to 0.65.0 wrote an empty file) and one that can't be read.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pidHere, dead, place } from "@dodd/core-lib/lock-owner";
import { readLock, retrying, takeLock, type LockHolder } from "@dodd/core-lib/locks";

/** Whether the lock is still the one taken with this token. One that can't be read may be another's: no. */
export function holds(file: string, token: string): boolean {
  try { return (readLock(file) as { token?: unknown } | null)?.token === token; } catch { return false; }
}
/** Gives the lock back: never another one's, and a lock that can't be removed doesn't undo what was done under it. */
export function giveBack(file: string, token: string): void {
  try { if (holds(file, token)) retrying(() => fs.rmSync(file)); } catch { /* its process is named in it */ }
}

/** Takes the lock and returns how to give it back, or says why it is busy and what to do. */
export function takeUpdateLock(file: string): { release: () => void } | { busy: string } {
  const token = randomUUID();
  let holder: LockHolder | null = null;
  try {
    const taken = takeLock(file, { pid: process.pid, at: place(), token }, { isStale: dead });
    if (taken.ok) return { release: () => giveBack(file, token) };
    holder = taken.holder;
  } catch { /* it can't be read or made */ }
  const remove = `remove .dodd/knowledge-updates/${path.basename(file)} and try again.`, pid = pidHere(holder);
  return { busy: pid === null ? `The file is locked, and it can't be told whether an update of it is still running. When no Dodd is running, ${remove}`
    : `Another update of the file is in progress (process ${pid}). Try again when it has finished. If that process isn't Dodd, ${remove}` };
}
