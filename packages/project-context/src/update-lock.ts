// The lock of one source file while an update of it is applied, declined or reconciled. It records who holds it, so a lock
// left by a process that is dead for certain is taken over (@dodd/core-lib/locks: one taker at a time, and only the record
// that was judged). Every other lock stays, whatever its age: a live process, another machine or system, a lock without a
// process (Dodd up to 0.65.0 wrote an empty file) and one that can't be read.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readLock, retrying, takeLock, type LockHolder } from "@dodd/core-lib/locks";

/** Where a process id means something, for a lock's `at`. WSL and a container can have this machine's name and other processes; null: it can't be told. */
export function place(): string | null {
  try { return [process.platform, os.hostname(), ...(process.platform === "linux" ? [fs.readlinkSync("/proc/self/ns/pid")] : [])].join(" "); } catch { return null; }
}
/** Its process id, when it is one of this machine and system. */
function pidHere(holder: LockHolder | null): number | null {
  const { pid, at } = (holder ?? {}) as { pid?: unknown; at?: unknown }, here = place();
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && here !== null && at === here ? pid : null;
}
/** Whether the holder is a process of this place that no longer runs. */
export function dead(holder: LockHolder): boolean {
  const pid = pidHere(holder);
  if (pid === null) return false;
  try { process.kill(pid, 0); return false; } catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
}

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
