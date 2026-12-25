// PID-aware lockfile for run serialization (architecture sec.5 control 4).
//
// PID-liveness is the PRIMARY signal: a dead holder's lock is free at once. A
// living one keeps it up to a staleness backstop, which guards against PID reuse
// after a hard crash: 60 min, or as long as the holder said it may take
// (`limitMs`, from the job's timeoutMin) when that is longer. Without the
// holder's own limit a long job would lose the lock mid-run, exactly when
// serialization matters.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface LockInfo {
  pid: number;
  startedAt: string;
  label?: string;
  /** How long the holder may take, when it said so: it keeps the lock at least that long. */
  limitMs?: number;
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

/**
 * verifyHolder (boot-time callers): a lock whose pid now belongs to a process the OS
 * started after the lock was taken is stale (the holder died and its pid was reused).
 * A lock held by this very process is not stale: a dashboard runs "Run now" in its own
 * process and its embedded scheduler can (re)start while that run holds the lock. Costs
 * one OS query, so the per-run acquireLock path does not use it.
 */
export function isHeld(lockPath: string, staleMs: number = DEFAULT_STALE_MS, { verifyHolder = false }: { verifyHolder?: boolean } = {}): boolean {
  const info = readLock(lockPath);
  if (!info) return false;
  if (!pidAlive(info.pid)) return false; // holder dead -> reclaimable
  if (verifyHolder) {
    const started = processStartMs(info.pid);
    const taken = Date.parse(info.startedAt);
    if (started !== null && Number.isFinite(taken) && started > taken + REUSED_PID_TOLERANCE_MS) return false;
  }
  const age = Date.now() - Date.parse(info.startedAt);
  const limit = typeof info.limitMs === "number" && Number.isFinite(info.limitMs) ? info.limitMs : 0;
  return age < Math.max(staleMs, limit); // alive AND within backstop -> held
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
    if (isHeld(lockPath, staleMs)) return false;
    rmSync(lockPath, { force: true }); // stale (dead holder / PID reuse) -> reclaim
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
  if (!info) return null;
  if (isHeld(lockPath, staleMs, opts)) return null;
  rmSync(lockPath, { force: true });
  return info;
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
