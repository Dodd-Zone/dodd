// Whether the process that took a lock still lives. Plain ESM, types in lock-owner.d.mts; the locks are in locks.mjs.
// Two rules: installHolderGone goes by the number and the start of the process; dead() clears nothing of another system or container.
// lockHolderGone (ops/scripts/lib/dashboard-ownership.mjs) is the first one with the listing of all processes. Both ask elsewhere().
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from './child-process.mjs';
import { windowsPowerShell } from './program-paths.mjs';

const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
};

/**
 * An exact identity of process `pid`'s start that never depends on the wall clock, or null when it cannot be
 * read: Windows its creation FILETIME; Linux the boot id and its start in clock ticks since boot (no btime
 * arithmetic: btime moves when the clock steps); elsewhere `ps -o lstart` read in the C locale and UTC.
 * Two reads for the same process are equal; a reused pid gives another value.
 */
export function processBirth(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
      const boot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
      return /^\d+$/.test(ticks ?? '') && boot ? `linux:${boot}:${ticks}` : null;
    }
    if (process.platform === 'win32') {
      const out = execFileSync(windowsPowerShell(), ['-NoProfile', '-Command', `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToFileTimeUtc()`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 15000 }).trim();
      return /^\d+$/.test(out) ? `win:${out}` : null;
    }
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }).trim();
    return out ? `ps:${out}` : null;
  } catch {
    return null;
  }
}

let ownBirth;
/**
 * This process for a lock's record: its number, where that means something and, on Linux only, its start. There that is one
 * read, and there a container gives the same numbers again after each start. On other systems it would start a program for each lock.
 */
export function thisHolder() {
  if (process.platform === 'linux') ownBirth ??= processBirth(process.pid);
  return { pid: process.pid, at: place(), started: Date.now(), ...(ownBirth && { birth: ownBirth }) };
}

/**
 * Whether a lock's holder is gone: an unreadable record, or a pid that is not running, as the
 * bootstrap CLI's lock.mjs judges it (the install lock, the content index and the project files). A record the core wrote also carries its holder's `birth`
 * (processBirth): a running pid whose birth now differs exactly is another process (a reused pid). A record
 * without one (the CLI's) is judged by its pid alone. A birth that cannot be read, or that another system wrote, keeps the lock.
 * A short lock whose birth is from another boot stays for its first minute (below).
 */
export function installHolderGone(h, { birthOf = processBirth } = {}) {
  if (h.unreadable || !alive(h.pid)) return true;
  if (typeof h.birth !== 'string' || elsewhere(h)) return false;
  const now = birthOf(h.pid), told = /^(?:linux|win|ps):/.exec(h.birth)?.[0] ?? '';
  if (now === null || !now.startsWith(told) || now === h.birth) return false;
  // Two Linux computers of one host name write the same `at`: only the boot in a start tells them apart. Such a short lock (with
  // `started`) stays for its first minute too, as from a second container of the same name.
  const boot = (birth) => /^linux:([^:]+):/.exec(birth)?.[1];
  return !(boot(h.birth) && boot(h.birth) !== boot(now) && Math.abs(Date.now() - h.started) < 60_000);
}

/** The other half of every "safe to delete": a number of another computer or container is another program here, and its lock can be in use. */
export const ELSEWHERE = 'on another computer or in another container that shares the folder';

/** Where a process id means something, for a lock's `at`. WSL and a container can have this machine's name and other processes; null: it can't be told. */
export function place() {
  try { return [process.platform, os.hostname(), ...(process.platform === 'linux' ? [fs.readlinkSync('/proc/self/ns/pid')] : [])].join(' '); } catch { return null; }
}
/**
 * Whether a holder can live on another computer, or in another container or system. Its number is another program's here, so
 * that one's start proves nothing. By its `at`: another name, or the same name with another process namespace. That is this
 * container before it was started again, or a second one of the same name: a short lock (with `started`) stays for its first minute.
 */
export function elsewhere(holder) {
  const machine = (at) => at.replace(/ pid:\[\d+\]$/, ''), here = place();
  if (typeof holder?.at !== 'string' || holder.at === here) return false;
  return here === null || machine(holder.at) !== machine(here) || Math.abs(Date.now() - holder.started) < 60_000;
}
/** The holder's process id, when it is one of this machine and system. */
export function pidHere(holder) {
  const { pid, at } = holder ?? {}, here = place();
  return Number.isSafeInteger(pid) && pid > 0 && here !== null && at === here ? pid : null;
}
/** Whether the holder is a process of this place that no longer runs. */
export function dead(holder) {
  const pid = pidHere(holder);
  return pid !== null && !alive(pid);
}
