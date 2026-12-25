// PID-aware lockfile for run serialization (architecture sec.5 control 4).
//
// PID-liveness is the PRIMARY signal: a dead holder's lock is free at once. A
// living one keeps it up to a staleness backstop, which guards against PID reuse
// after a hard crash: 60 min, or as long as the holder said it may take
// (`limitMs`, from the job's timeoutMin) when that is longer. Without the
// holder's own limit a long job would lose the lock mid-run, exactly when
// serialization matters.

import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, statSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { writeFileAtomic } from "@dodd/core-lib";

export interface LockInfo {
  pid: number;
  startedAt: string;
  label?: string;
  /** How long the holder may take, when it said so: it keeps the lock at least that long. */
  limitMs?: number;
  /** The job's process (macOS and Linux), so that it can be ended when its scheduler was killed. */
  child?: { pid: number; startMs: number };
}

const DEFAULT_STALE_MS = 60 * 60 * 1000;

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // ESRCH -> no such process (dead). EPERM -> exists but not ours (alive).
    return (e as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

export function readLock(lockPath: string): LockInfo | null {
  if (!existsSync(lockPath)) return null;
  try {
    return JSON.parse(readFileSync(lockPath, "utf8")) as LockInfo;
  } catch {
    return null;
  }
}

/** When the OS started process `pid` (epoch ms), or null when it cannot tell. */
export function processStartMs(pid: number): number | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === "linux") {
      // /proc/<pid>/stat field 22 is the start time in clock ticks after boot (CLK_TCK 100).
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
      const btime = Number(/^btime (\d+)/m.exec(readFileSync("/proc/stat", "utf8"))?.[1]);
      return Number.isFinite(ticks) && Number.isFinite(btime) ? btime * 1000 + ticks * 10 : null;
    }
    const out = process.platform === "win32"
      ? execFileSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CreationDate.ToUniversalTime().ToString('o')`], { encoding: "utf8", windowsHide: true, timeout: 15_000, stdio: ["ignore", "pipe", "ignore"] })
      : execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 5_000, env: { ...process.env, LC_ALL: "C" }, stdio: ["ignore", "pipe", "ignore"] });
    const t = Date.parse(out.trim());
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

/** A holder that started this much after it took the lock is another process (pid reuse). */
const REUSED_PID_TOLERANCE_MS = 2_000;

/** The process that took the lock is gone; with `verify` also when its number belongs to another one now. */
function holderGone(info: LockInfo, verify: boolean): boolean {
  if (!pidAlive(info.pid)) return true;
  if (!verify) return false;
  const started = processStartMs(info.pid);
  const taken = Date.parse(info.startedAt);
  return started !== null && Number.isFinite(taken) && started > taken + REUSED_PID_TOLERANCE_MS;
}

function held(info: LockInfo, staleMs: number, verify: boolean): boolean {
  if (holderGone(info, verify)) return false; // -> reclaimable
  const age = Date.now() - Date.parse(info.startedAt);
  const limit = typeof info.limitMs === "number" && Number.isFinite(info.limitMs) ? info.limitMs : 0;
  return age < Math.max(staleMs, limit); // alive AND within backstop -> held
}

/**
 * verifyHolder (boot-time callers): a lock whose pid now belongs to a process the OS
 * started after the lock was taken is stale (the holder died and its pid was reused).
 * A lock held by this very process is not stale: a dashboard runs "Run now" in its own
 * process and its embedded scheduler can (re)start while that run holds the lock. Costs
 * one OS query, so the per-run acquireLock path does not use it.
 */
export function isHeld(lockPath: string, staleMs: number = DEFAULT_STALE_MS, { verifyHolder = false }: { verifyHolder?: boolean } = {}): boolean {
  const info = readLock(lockPath);
  return info !== null && held(info, staleMs, verifyHolder);
}

/** Records the job's process in the lock this process holds. Without it a killed scheduler's job can't be found again, no more. */
export function noteChild(lockPath: string, pid: number): void {
  if (process.platform === "win32") return; // there the job ends with its scheduler
  try {
    const info = readLock(lockPath), startMs = processStartMs(pid);
    if (info?.pid === process.pid && startMs !== null) writeFileAtomic(lockPath, JSON.stringify({ ...info, child: { pid, startMs } } satisfies LockInfo));
  } catch { /* a full disk doesn't stop the job */ }
}

/** Ends the job of a scheduler that was killed: it would work on, without a time limit and beside the next job. */
function endLeftJob({ child, label }: LockInfo): void {
  if (process.platform === "win32" || !child || !Number.isInteger(child.pid) || child.pid <= 1) return;
  const startMs = processStartMs(child.pid);
  if (startMs === null || Math.abs(startMs - child.startMs) > REUSED_PID_TOLERANCE_MS) return; // it ended, or the number is another's now
  try {
    process.kill(-child.pid, "SIGKILL");
    console.warn(`[jobs] ended ${label ?? "a job"} (pid ${child.pid}): the scheduler that ran it was killed`);
  } catch { /* it ended in this moment */ }
}

/** A lock without readable content is being written: so long it stays. */
const WRITING_MS = 5_000;
/** A takeover asks the system once at most, 15 seconds. One that is older was killed. */
const TAKEOVER_MS = 60_000;

/**
 * Removes a lock that nobody holds. Two who see the same dead lock could otherwise take away the new one of a third, so only
 * the holder of `.takeover.lock` removes it, and judges the lock once more first.
 */
function removeUnheld(lockPath: string, staleMs: number, verify = false): boolean {
  // Either way: a file from the future was written before the clock was put back, and would else stay until that time comes.
  const older = (path: string, ms: number) => Math.abs(Date.now() - statSync(path).mtimeMs) > ms;
  const unheld = (): LockInfo | true | null => {
    const text = readFileSync(lockPath, "utf8");
    let info: LockInfo | null = null;
    try { info = JSON.parse(text) as LockInfo | null; } catch { /* not written yet, or never */ }
    if (!info) return older(lockPath, WRITING_MS) || null;
    return held(info, staleMs, verify) ? null : info;
  };
  const turn = `${lockPath}.takeover.lock`;
  let fd: number | undefined;
  try {
    if (!unheld()) return false;
    try { if (older(turn, TAKEOVER_MS)) rmSync(turn, { force: true }); } catch { /* nobody is at it */ }
    fd = openSync(turn, "wx");
    const info = unheld();
    if (!info) return false;
    // Only when no process has the holder's number: on macOS a clock that was put back makes a living holder look like another process.
    if (info !== true && !pidAlive(info.pid)) endLeftJob(info);
    rmSync(lockPath);
    return true;
  } catch {
    return false; // it is gone already, or another process is at it
  } finally {
    if (fd !== undefined) try { closeSync(fd); rmSync(turn, { force: true }); } catch { /* given up after TAKEOVER_MS */ }
  }
}

/** `limitMs`: how long the caller may hold it. Whoever finds the lock later goes by that when it is longer than `staleMs`. */
export function acquireLock(lockPath: string, label?: string, staleMs: number = DEFAULT_STALE_MS, limitMs?: number): boolean {
  mkdirSync(dirname(lockPath), { recursive: true });
  const payload = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), label, limitMs } satisfies LockInfo);
  try {
    writeFileSync(lockPath, payload, { flag: "wx" }); // atomic exclusive create
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== "EEXIST") throw e;
    if (!removeUnheld(lockPath, staleMs)) return false;
    try {
      writeFileSync(lockPath, payload, { flag: "wx" });
      return true;
    } catch {
      return false; // lost a race to another acquirer
    }
  }
}

export function releaseLock(lockPath: string): void {
  const info = readLock(lockPath);
  if (info && info.pid === process.pid) rmSync(lockPath, { force: true });
}

/**
 * Remove a lockfile that is NOT actively held (dead holder PID, or older than the
 * staleness backstop). Returns the cleared LockInfo, or null if there was nothing
 * to clear or the lock is genuinely held. Safe to call at scheduler boot: a hard
 * kill (Ctrl-C / window close / sleep) skips releaseLock's finally, so a lock can
 * outlive its process. A fresh boot holds no locks of its own, so any lock still
 * present is a leftover — clearing the unheld ones makes the first post-restart
 * run deterministic instead of waiting out the acquireLock age backstop (or, on
 * PID reuse, being mistaken for held). A genuinely-held lock (a concurrent manual
 * `jobs trigger`) is left untouched.
 */
export function clearStaleLock(lockPath: string, staleMs: number = DEFAULT_STALE_MS, opts: { verifyHolder?: boolean } = {}): LockInfo | null {
  const info = readLock(lockPath);
  return info && removeUnheld(lockPath, staleMs, opts.verifyHolder) ? info : null;
}

export async function withLock<T>(lockPath: string, fn: () => Promise<T> | T, label?: string): Promise<T> {
  if (!acquireLock(lockPath, label)) {
    const holder = readLock(lockPath);
    throw new Error(`lock held by pid ${holder?.pid} since ${holder?.startedAt} (${lockPath})`);
  }
  try {
    return await fn();
  } finally {
    releaseLock(lockPath);
  }
}
