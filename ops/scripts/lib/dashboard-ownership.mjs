// Private lifecycle evidence for the stock launcher. A command name, health
// response or old pid alone is never proof that a listener belongs to Dodd.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import { readJson } from '../../../packages/core-lib/src/scheduler-lease.mjs';
import { elsewhere, place } from '../../../packages/core-lib/src/lock-owner.mjs';
import { takeLock } from '../../../packages/core-lib/src/locks.mjs';
import { windowsPowerShell } from '../../../packages/core-lib/src/program-paths.mjs';

const run = (command, args) => execFileSync(command, args, {
  encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
}).trim();
const powershell = (script) => run(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', script]);
const canonical = (workspace) => fs.realpathSync.native(path.resolve(workspace));
export const ownerFile = (workspace) => path.join(workspace, '.dodd', 'run', 'dashboard-owner.json');
const validPid = (pid) => Number.isInteger(pid) && pid > 1 && pid <= 0x7fffffff;
export const sameProcess = (a, b) => !!a && !!b && validPid(a.pid) && a.pid === b.pid &&
  typeof a.birth === 'string' && a.birth.length > 0 && a.birth === b.birth;

/** Linux: the id of this start of the computer. */
const bootId = () => fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();

let own; // of this process; it never changes

/** OS identities, never inferred from command lines. Failure refuses a stop. `pgid`, the process group, only on macOS and Linux. */
export function processSnapshot() {
  const rows = new Map();
  if (process.platform === 'win32') {
    const json = powershell("Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate -ErrorAction Stop | Where-Object { $null -ne $_.CreationDate } | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; ppid=[int]$_.ParentProcessId; birth=$_.CreationDate.ToUniversalTime().ToString('o'); born=[double]($_.CreationDate.ToUniversalTime().Ticks) } } | ConvertTo-Json -Compress");
    for (const row of [].concat(JSON.parse(json))) rows.set(row.pid, row);
  } else if (process.platform === 'linux') {
    const boot = bootId();
    for (const dir of fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
      try {
        // comm can contain spaces and parentheses; fields start after its last ')'.
        const stat = fs.readFileSync(`/proc/${dir}/stat`, 'utf8');
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        if (fields[0] === 'Z') continue;
        // An empty or cut-off record has no birth: a made-up one would call a living owner gone.
        if (fields.length < 21 || !/^\d+$/.test(fields[19])) continue;
        const pid = Number(dir), born = Number(fields[19]);
        rows.set(pid, { pid, ppid: Number(fields[1]), pgid: Number(fields[2]), birth: `${boot}:${fields[19]}`, born });
      } catch { /* exited or unavailable: cannot establish ownership through it */ }
    }
  } else {
    const text = run('ps', ['-axo', 'pid=,ppid=,pgid=,lstart=']);
    for (const line of text.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
      const born = m ? Date.parse(m[4]) : NaN;
      if (Number.isFinite(born)) rows.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), birth: String(born), born });
    }
  }
  own ??= rows.get(process.pid)?.birth;
  return rows;
}

/** The start of this process, or null. A listing that this process took before is enough: on Windows a new one takes a while. */
export function ownBirth() {
  try { return own ?? processSnapshot().get(process.pid)?.birth ?? null; } catch { return null; }
}

/** When the process with this row of processSnapshot was started, in ms since 1970. */
export function startedAtMs(row, platform = process.platform) {
  if (platform === 'win32') return row.born / 1e4 - 62_135_596_800_000; // .NET ticks
  if (platform === 'linux') return Date.now() - os.uptime() * 1000 + row.born * 10; // 1/100 s since boot
  return row.born;
}

/** Parse `netstat.exe -ano` output for TCP listeners on `port` (handles multi-word localized states). */
export function parseNetstatListeners(text, port) {
  const pids = new Set();
  let anyListening = false;
  for (const line of String(text || '').split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    // TCP listening rows have >= 5 tokens (localized states can be two words) with foreign address 0.0.0.0:0 or [::]:0.
    if (parts.length < 5 || parts[0] !== 'TCP' || (parts[2] !== '0.0.0.0:0' && parts[2] !== '[::]:0')) continue;
    const pid = Number(parts.at(-1));
    if (!Number.isInteger(pid) || pid <= 0) continue;
    anyListening = true;
    const colon = parts[1].lastIndexOf(':');
    if (colon < 0 || Number(parts[1].slice(colon + 1)) !== port) continue;
    pids.add(pid);
  }
  return { pids: [...pids], anyListening };
}

/**
 * Linux, from /proc and without lsof: it may not be installed, and lsof 4.95 skips a process whose name has an
 * unclosed bracket, as `next-server (v1` has, the name that Linux cuts off. A listener whose process can't be
 * seen (another user's) is an error, never "nothing listens".
 */
function linuxListenerPids(port, tries = 5) {
  const hex = port.toString(16).toUpperCase().padStart(4, '0');
  const sockets = new Set();
  let read = 0;
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); read += 1; } catch (e) { if (e.code === 'ENOENT') continue; throw new Error('cannot inspect dashboard listeners'); }
    for (const line of text.split('\n').slice(1)) {
      const row = line.trim().split(/\s+/); // 1: local address:port in hex, 3: state (0A listens), 9: inode
      if (row[3] === '0A' && row[1].endsWith(`:${hex}`)) sockets.add(`socket:[${row[9]}]`);
    }
  }
  if (!read) throw new Error('cannot inspect dashboard listeners');
  const pids = [], seen = new Set();
  for (const dir of sockets.size ? fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name)) : []) {
    let handles;
    try { handles = fs.readdirSync(`/proc/${dir}/fd`); } catch { continue; } // another user's process, or gone
    const before = pids.length;
    for (const fd of handles) {
      let target;
      try { target = fs.readlinkSync(`/proc/${dir}/fd/${fd}`); } catch { continue; }
      if (!sockets.has(target)) continue;
      seen.add(target);
      if (pids.length === before) pids.push(Number(dir));
    }
  }
  if (seen.size !== sockets.size) { // it closed between the two reads, or another user's process has it: only that one stays
    if (tries <= 1) throw new Error('cannot inspect dashboard listeners');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    return linuxListenerPids(port, tries - 1);
  }
  return pids;
}

/** All listeners matter (including separate IPv4/IPv6 owners). */
export function listenerPids(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid dashboard port');
  if (process.platform === 'win32') {
    try {
      const parsed = parseNetstatListeners(run('netstat.exe', ['-ano']), port);
      if (!parsed.anyListening) throw new Error('netstat reported no TCP listeners');
      return parsed.pids;
    } catch {
      const json = powershell(`@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -eq ${port} } | Select-Object -ExpandProperty OwningProcess -Unique) | ConvertTo-Json -Compress`);
      return json ? [].concat(JSON.parse(json)).map(Number) : [];
    }
  }
  if (process.platform === 'linux') return linuxListenerPids(port);
  try {
    return [...new Set(run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).split(/\s+/).map(Number).filter(validPid))];
  } catch (e) {
    if (e.status === 1 && !String(e.stderr ?? '').trim() && !String(e.stdout ?? '').trim()) return [];
    throw new Error('cannot inspect dashboard listeners');
  }
}

const ownerRecord = (record, workspace, port) => record?.schema === 1 && record.kind === 'stock-dashboard-launcher' &&
  record.workspace === workspace && record.port === port && sameProcess(record.owner, record.owner) &&
  Number.isFinite(record.owner.born) && typeof record.nonce === 'string' && record.nonce.length > 0;

/**
 * Linux: a thread answers to its number as a process does, and no listing has it. So the number of a holder from
 * before the last start of the computer can be a thread's now. With a birth from this very start, or in another
 * system's form, the holder can live in another namespace (a container, Windows beside WSL): that proves nothing.
 * Not seen: a holder that lives on another computer, or in a container with a start id of its own, and shares the
 * folder. It counts as gone here, as it always did when its number is free or another process's.
 * A killed process keeps answering too until its parent asks for it; in a container whose first program never does, for good.
 */
function definitelyGone({ pid, birth }) {
  try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') return true; }
  if (process.platform !== 'linux') return false;
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    if (/^State:\s*Z/m.test(status)) return true;
    const born = /^([0-9a-f-]{36}):\d+$/.exec(birth), boot = bootId();
    if (!born || boot.length !== 36 || born[1] === boot) return false;
    const tgid = /^Tgid:\s*(\d+)$/m.exec(status);
    return !!tgid && Number(tgid[1]) !== pid;
  } catch { return false; }
}

/**
 * True only when the holder of a lock, or of the dashboard's claim, is proven gone: its pid is free, or it
 * belongs to a process born at another time (a reused pid) or to a thread (definitelyGone). A live pid whose
 * identity cannot be read keeps the lock: missing OS metadata is not evidence that the holder went away. So does a
 * live pid when the holder's `at` names another computer or container: there it can be the holder's too.
 *
 * A pid can answer although the listing doesn't know it, or has no birth for it: the system gave the
 * number to a new process since the listing. So one fresh listing is asked for: `snapshot({ fresh: true })`,
 * where a caller that keeps its listing must take a new one.
 */
export function lockHolderGone(holder, { snapshot = processSnapshot } = {}) {
  if (!validPid(holder?.pid) && holder?.pid !== 1) return true; // 1: Dodd as the first program of a container
  const away = elsewhere(holder);
  const reused = (row) => !away && typeof holder.birth === 'string' && typeof row?.birth === 'string' && row.birth !== holder.birth;
  let row;
  try { row = snapshot().get(holder.pid); } catch { return definitelyGone(holder); }
  if (reused(row)) return true;
  // The process can exit after enumeration, including when recovery reuses
  // the lock's snapshot. Check the PID before treating that snapshot as live.
  if (definitelyGone(holder)) return true;
  if (typeof holder.birth !== 'string' || typeof row?.birth === 'string') return false;
  try { row = snapshot({ fresh: true }).get(holder.pid); } catch { return definitelyGone(holder); }
  return reused(row) || definitelyGone(holder);
}

/** This workspace's launcher claim while its launcher lives (or cannot be proven gone), else null.
 * Missing OS metadata is not evidence that an existing claimant went away. */
export function liveDashboardClaim(workspace, { snapshot = processSnapshot } = {}) {
  const ws = canonical(workspace);
  const record = readJson(ownerFile(ws));
  if (!Number.isInteger(record?.port) || record.port < 1 || record.port > 65535 || !ownerRecord(record, ws, record.port)) return null;
  return lockHolderGone(record.owner, { snapshot }) ? null : record;
}

/**
 * A line to add to a refusal because of this workspace's claim: what to do when its launcher is not seen running here. Empty
 * when that launcher is seen, or there is no claim. Only words: liveDashboardClaim decides, and nothing is deleted.
 */
export function unseenOwnerHint(workspace, { snapshot = processSnapshot } = {}) {
  try {
    const claim = liveDashboardClaim(workspace, { snapshot });
    if (!claim) return '';
    let row;
    try { row = snapshot().get(claim.owner.pid); } catch { /* not seen */ }
    if (sameProcess(claim.owner, row)) return '';
    return `\nDodd can't tell if that dashboard still runs. It is safe to delete ${ownerFile(claim.workspace)} when no dashboard of this workspace runs any more, on this computer or in another container or computer that shares the folder.`;
  } catch { return ''; }
}

/** A live workspace claimant on another port must be resolved before maintenance. */
export function conflictingDashboardPort(workspace, port, options) {
  if (readJson(ownerFile(canonical(workspace)))?.port === port) return null;
  const other = liveDashboardClaim(workspace, options)?.port ?? null;
  return other === port ? null : other;
}

/** Optional fallback evidence. Exactly one current claimant; startup never needs it. */
export function registerDashboardOwner(workspace, port, { snapshot = processSnapshot } = {}) {
  const skipped = (reason) => Object.assign(() => {}, { claimed: false, reason });
  try {
    const ws = canonical(workspace);
    const rows = snapshot();
    const owner = rows.get(process.pid);
    if (!sameProcess(owner, owner) || !Number.isFinite(owner.born)) return skipped('process identity unavailable');
    const record = { schema: 1, kind: 'stock-dashboard-launcher', workspace: ws, port, owner, nonce: crypto.randomUUID() };
    const file = ownerFile(ws);
    // Exclusive create, with serialized stale takeover. Missing metadata for an
    // existing live process is not permission to replace it. PID liveness can
    // prove absence only; ownership always needs the OS creation identity.
    const taken = takeLock(file, record, { isStale: (previous) => {
      if (!Number.isInteger(previous?.port) || previous.port < 1 || previous.port > 65535 || !ownerRecord(previous, ws, previous.port)) return true;
      return lockHolderGone(previous.owner, { snapshot });
    } });
    if (!taken.ok) return Object.assign(skipped('another launcher holds the ownership receipt'), { heldPort: taken.holder?.port });
    return Object.assign(() => {
      try {
        if (readJson(file)?.nonce === record.nonce) fs.rmSync(file, { force: true });
      } catch { /* cleanup of optional evidence must not fail shutdown */ }
    }, { claimed: true });
  } catch { return skipped('process identity or ownership storage unavailable'); }
}

/** Whether `pid` is `root` or its descendant in a process snapshot. */
export function chainTo(pid, root, rows) {
  const seen = new Set();
  for (let cur = rows.get(pid); cur && !seen.has(cur.pid); ) {
    if (cur.pid === root) return true;
    seen.add(cur.pid);
    const parent = rows.get(cur.ppid);
    if (!parent || !Number.isFinite(parent.born) || parent.born > cur.born) return false;
    cur = parent;
  }
  return false;
}

/** Pure proof, also used immediately before a stop action. */
export function proveDashboardOwner({ record, workspace, port, listeners, rows, callerPid = process.pid }) {
  if (!record || record.schema !== 1 || record.kind !== 'stock-dashboard-launcher' ||
      record.workspace !== workspace || record.port !== port || !sameProcess(record.owner, rows.get(record.owner?.pid)) || !listeners.length) return null;
  const root = record.owner.pid;
  // Never end the invoking script, its terminal, or any of its ancestors.
  if (chainTo(callerPid, root, rows) || !listeners.every((pid) => chainTo(pid, root, rows))) return null;
  const targets = [...rows.values()].filter((row) => chainTo(row.pid, root, rows));
  return { root, targets, listeners: listeners.map((pid) => rows.get(pid)) };
}

/** Snapshot acquisition is separate so each destructive action can revalidate. */
export function inspectDashboardOwner(workspace, port) {
  const ws = canonical(workspace);
  const record = readJson(ownerFile(ws));
  if (!ownerRecord(record, ws, port)) return null;
  const listeners = listenerPids(port);
  if (!listeners.length) return null;
  return proveDashboardOwner({ record, workspace: ws, port, listeners, rows: processSnapshot() });
}

const webFile = (workspace) => path.join(workspace, '.dodd', 'run', 'role-web.json');

/** What the supervisor adds to the record of the web server that it started, for proveLeftWeb. Windows has no process groups to prove it with. */
export function leftWebRecord(workspace, pid) {
  if (process.platform === 'win32') return {};
  try {
    const birth = processSnapshot().get(pid)?.birth;
    return birth ? { birth, at: place(), workspace: canonical(workspace) } : {};
  } catch { return {}; }
}

/**
 * Pure proof that a killed launcher left this web server of this workspace. Everything has to fit, or it is somebody else's:
 * the very process that the supervisor started (number and start, in the same place), for this workspace and port; no longer a
 * child of that supervisor; leader of its process group; and the port held by that group alone. Only the group is ended, as
 * by a normal stop, and never when this command runs inside it.
 */
export function proveLeftWeb({ record, workspace, port, at = place(), listeners, rows, callerPid = process.pid }) {
  if (record?.kind !== 'web' || record.workspace !== workspace || record.port !== port || at === null || record.at !== at) return null;
  const web = rows.get(record.pid);
  if (!sameProcess(record, web) || !validPid(record.supervisorPid) || web.ppid === record.supervisorPid || web.pgid !== web.pid) return null;
  const targets = [...rows.values()].filter((row) => row.pgid === web.pid);
  const inside = (pid) => targets.some((row) => row.pid === pid);
  if (!listeners.length || !listeners.every(inside) || inside(callerPid) || chainTo(callerPid, web.pid, rows)) return null;
  return { root: web.pid, targets, listeners: listeners.map((pid) => rows.get(pid)), left: true };
}

export function inspectLeftWeb(workspace, port) {
  const ws = canonical(workspace);
  const record = readJson(webFile(ws));
  if (record?.port !== port || typeof record.birth !== 'string') return null;
  return proveLeftWeb({ record, workspace: ws, port, listeners: listenerPids(port), rows: processSnapshot() });
}

/** Refuse a changed receipt, listener or root immediately at the action boundary. */
export function recheckDashboardOwner(proof, inspect) {
  const current = inspect();
  if (!current || current.root !== proof.root ||
      !sameProcess(current.targets.find((p) => p.pid === current.root), proof.targets.find((p) => p.pid === proof.root)) ||
      current.listeners.length !== proof.listeners.length ||
      !current.listeners.every((p) => proof.listeners.some((old) => sameProcess(p, old)))) return null;
  return current;
}

export function terminateOwnedDashboard(proof, inspect) {
  const current = recheckDashboardOwner(proof, inspect);
  if (!current) return false;
  if (process.platform === 'win32') {
    // The root was started by Dodd, and every listener is in its current tree.
    run('taskkill.exe', ['/PID', String(current.root), '/T', '/F']);
  } else {
    // Stop the launcher first so it cannot restart web. Signal only identities
    // in this snapshot; never walk upward by executable/command name.
    const ordered = [...current.targets].sort((a, b) => (a.pid === current.root ? -1 : b.pid === current.root ? 1 : 0));
    for (const row of ordered) {
      if (sameProcess(row, processSnapshot().get(row.pid))) {
        try { process.kill(row.pid, 'SIGTERM'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
      }
    }
  }
  return true;
}

/** Escalation never follows a replacement pid, listener or newly spawned tree. */
export function forceOwnedDashboard(proof) {
  for (const row of proof.targets) {
    if (sameProcess(row, processSnapshot().get(row.pid))) {
      try { process.kill(row.pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
    }
  }
}
