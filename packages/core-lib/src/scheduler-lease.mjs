// The scheduler lease: one process per workspace owns scheduled-job dispatch.
//
// Shared by the dashboard's embedded scheduler (instrumentation.ts, through
// embedded-scheduler.mjs) and the supervised scheduler role
// (ops/scripts/lib/supervisor-roles/scheduler.mjs, re-exported by
// service-supervisor.mjs). One implementation, one path, one ownership scheme.
//
// Proof of ownership is a built-in SQLite writer lock (`BEGIN IMMEDIATE` on
// `<lease>.lock`) held for the owner's lifetime. The OS drops it when the
// process dies, including a hard kill, so only a dead owner can be replaced.
// The JSON record beside it (`scheduler.lease.json`: pid, instance id, start
// and heartbeat times) is published, refreshed and released only while the
// lock is held; readers use it for diagnostics, never as proof.
//
// Plain Node ESM with no dependencies, so the Next bundle and plain scripts
// load the same file. `node:sqlite` is reached through
// process.getBuiltinModule so no bundler resolves it at build time; a runtime
// without it refuses dispatch (reason "sqlite-unavailable") instead of throwing.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const SCHEDULER_LEASE_FILE = "scheduler.lease.json";

/** `<workspace>/.dodd/run/scheduler.lease.json`, the one lease path for every scheduler. */
export function schedulerLeaseFile(workspace) {
  return path.join(path.resolve(workspace), ".dodd", "run", SCHEDULER_LEASE_FILE);
}

// ---------------------------------------------------------------- files ----

/** Temp file, flush, rename (same discipline as @dodd/core-lib writeFileAtomic). */
export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  const fd = fs.openSync(tmp, "wx");
  let whole = false;
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
    fs.fsyncSync(fd);
    whole = true;
  } finally {
    fs.closeSync(fd);
    if (!whole) fs.rmSync(tmp, { force: true }); // a full disk: one file for each heartbeat would stay
  }
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      const retry = ["EPERM", "EBUSY", "EACCES"].includes(e?.code) && attempt < 8;
      if (!retry) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
    }
  }
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// -------------------------------------------------------------- sqlite ----

/** The built-in `node:sqlite` module, or null when this runtime lacks it. */
export function loadSqlite() {
  // Node 22 prints "ExperimentalWarning: SQLite is an experimental feature" to
  // stderr on first load. That line would corrupt machine-readable output (doctor
  // --json), so only this one warning is dropped while the module loads.
  const emitWarning = process.emitWarning;
  process.emitWarning = function (warning, ...rest) {
    const type = typeof rest[0] === "string" ? rest[0] : rest[0]?.type;
    if (type === "ExperimentalWarning" && /sqlite/i.test(String(warning?.message ?? warning))) return;
    return emitWarning.call(process, warning, ...rest);
  };
  try {
    const mod = typeof process.getBuiltinModule === "function" ? process.getBuiltinModule("node:sqlite") : undefined;
    return mod && typeof mod.DatabaseSync === "function" ? mod : null;
  } catch {
    return null;
  } finally {
    process.emitWarning = emitWarning;
  }
}

export const SQLITE_UNAVAILABLE_MESSAGE =
  "this Node runtime has no built-in node:sqlite (use Node 24 or newer), so the scheduler lease cannot be taken and scheduled jobs are not dispatched from this process";

// ------------------------------------------------- scheduler ownership ----

// The SQLite writer lock is held for the dispatcher's lifetime. Never unlink
// its backing file: future contenders must lock the same inode. The map lives
// on globalThis so that every bundle copy of this module in one process (Next
// compiles instrumentation and routes separately) sees the same holder.
const LOCKS_KEY = Symbol.for("dodd.schedulerLease.locks");
const schedulerLocks = (globalThis[LOCKS_KEY] ??= new Map());

// Only an absent directory entry permits a first acquire. A failed read, a
// dangling symlink and any other non-regular file all count as occupied.
function readSchedulerRecord(file) {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
  } catch (error) {
    return error.code === "ENOENT" ? undefined : null;
  }
  return readJson(file);
}

function validLease(owner) {
  return Number.isInteger(owner?.pid) && owner.pid > 0 && owner.pid <= 0x7fffffff &&
    typeof owner.instanceId === "string" && owner.instanceId.trim() !== "" &&
    [owner.startedAt, owner.heartbeatAt].every((at) => typeof at === "string" && new Date(at).toJSON() === at);
}

function refused(owner, reason) {
  return { ok: false, owner: validLease(owner) ? { pid: owner.pid, startedAt: owner.startedAt } : null, reason };
}

/**
 * Take dispatch ownership. `{ ok: true }`, or `{ ok: false, owner, reason }` where
 * reason is "held" (a live process holds the lock), "unreadable" (malformed or
 * unreadable record: fail closed), "sqlite-unavailable", or an error code.
 * `sqlite` overrides the built-in module (tests pass null to simulate its absence).
 */
export function acquireSchedulerLease(file, { pid = process.pid, instanceId, sqlite } = {}) {
  if (pid !== process.pid || typeof instanceId !== "string" || !instanceId.trim()) {
    throw new Error("scheduler lease requires the caller's pid and a nonempty instance id");
  }
  file = path.resolve(file);
  const mod = sqlite === undefined ? loadSqlite() : sqlite;
  if (!mod) return { ok: false, owner: null, reason: "sqlite-unavailable" };
  let lock;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    lock = new mod.DatabaseSync(`${file}.lock`);
    lock.exec("BEGIN IMMEDIATE");
    // Holding the writer lock proves no other live process owns dispatch, so a
    // well-formed record left here is stale even if its pid now names another
    // process (pid reuse after a crash). Only unreadable or malformed state,
    // which may hide a storage fault, refuses.
    const owner = readSchedulerRecord(file);
    if (owner !== undefined && !validLease(owner)) return refused(owner, "unreadable");
    const now = new Date().toISOString();
    writeJsonAtomic(file, { pid, instanceId, startedAt: now, heartbeatAt: now });
    schedulerLocks.set(file, { lock, instanceId });
    lock = null; // ownership of the open connection passed to schedulerLocks
    return { ok: true };
  } catch (error) {
    // A competing writer can be in the middle of publishing the first record.
    // Reading it here is diagnostic only.
    if (error.errcode === 5) return refused(readSchedulerRecord(file), "held"); // SQLITE_BUSY
    return { ok: false, owner: null, reason: error.code ?? "lease-unavailable" };
  } finally {
    lock?.close();
  }
}

function ownedRecord(file, instanceId) {
  const held = schedulerLocks.get(file);
  if (!held || held.instanceId !== instanceId) return null;
  const owner = readSchedulerRecord(file);
  return validLease(owner) && owner.pid === process.pid && owner.instanceId === instanceId ? owner : null;
}

export function refreshSchedulerLease(file, instanceId) {
  file = path.resolve(file);
  const owner = ownedRecord(file, instanceId);
  if (!owner) return false;
  writeJsonAtomic(file, { ...owner, heartbeatAt: new Date().toISOString() });
  return true;
}

export function releaseSchedulerLease(file, instanceId) {
  file = path.resolve(file);
  const held = schedulerLocks.get(file);
  if (!held || held.instanceId !== instanceId) return;
  try {
    if (ownedRecord(file, instanceId)) fs.unlinkSync(file);
  } finally {
    schedulerLocks.delete(file);
    held.lock.close();
  }
}

/** Whether a pid names a live process (EPERM counts as alive). */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
}

/**
 * Diagnostic view of the lease record for status pages. Never proof of ownership
 * and never the instance id (a supervised role's id embeds its launch token).
 *   state: "free" (no record) | "held" (record with a live pid) | "stale" (dead pid)
 *        | "unreadable"
 */
export function describeSchedulerLease(file, { selfPid = process.pid } = {}) {
  const owner = readSchedulerRecord(path.resolve(file));
  if (owner === undefined) return { state: "free", ownerPid: null, ownerLive: false, self: false, startedAt: null, heartbeatAt: null };
  if (!validLease(owner)) return { state: "unreadable", ownerPid: null, ownerLive: false, self: false, startedAt: null, heartbeatAt: null };
  const live = pidAlive(owner.pid);
  return {
    state: live ? "held" : "stale",
    ownerPid: owner.pid,
    ownerLive: live,
    self: owner.pid === selfPid && schedulerLocks.has(path.resolve(file)),
    startedAt: owner.startedAt,
    heartbeatAt: owner.heartbeatAt,
  };
}
