// The lease-gated scheduler controller: the dashboard's embedded scheduler, and
// the supervised scheduler role (ops/scripts/lib/supervisor-roles/scheduler.mjs).
//
// instrumentation.ts calls startEmbeddedScheduler() with `start` bound to
// @dodd/jobs startScheduler; the supervised role does the same with
// mode "supervised". Both take the one per-workspace lease (scheduler-lease.mjs,
// <ws>/.dodd/run/scheduler.lease.json), so in any mix at most one dispatches.
//
//   DODD_SCHEDULER=0     state "disabled": never touches the lease.
//   no node:sqlite       state "refused" (reason sqlite-unavailable): no dispatch, no
//                        retry, the dashboard keeps serving.
//   lease held elsewhere state "standby": one log line per change of owner or reason,
//                        a retry every `retryMs`, takeover once the owner is gone.
//   lease taken          state "owner": `start(signal)` runs; the record is refreshed
//                        every `refreshMs`. LOST_AFTER_FAILURES consecutive
//                        refreshes that find another record, or none, count as a lost
//                        lease. One that can't be written (a full disk) doesn't.
//   lost lease / stop()  state "stopping": the signal aborts, so nothing new is
//                        dispatched; the run in progress finishes and is recorded,
//                        the run-state store closes, and only then is the lease
//                        released (the SQLite lock is still ours until then, so no
//                        successor can start meanwhile). Then "standby" (lost) or
//                        "stopped". The runner enforces the job's timeout and
//                        may cancel earlier to meet a shutdown deadline.
//   start() rejects      state "failed": startScheduler unwound everything before
//                        rejecting; the lease is released; no retry in this process
//                        (a restart retries), as before the lease existed.
//
// The live status is published on globalThis (Symbol.for("dodd.embeddedScheduler"))
// because Next compiles instrumentation and route handlers as separate bundles. It
// holds no paths, no instance id and no raw error text: messages are fixed strings
// keyed by reason code (schedulerMessage), raw errors go to the local log only.

import crypto from "node:crypto";
import {
  SQLITE_UNAVAILABLE_MESSAGE,
  acquireSchedulerLease,
  loadSqlite,
  refreshSchedulerLease,
  releaseSchedulerLease,
  schedulerLeaseFile,
} from "./scheduler-lease.mjs";

const STATUS_KEY = Symbol.for("dodd.embeddedScheduler");

export const DEFAULT_RETRY_MS = 30_000;
export const DEFAULT_REFRESH_MS = 10_000;
/** Consecutive heartbeats without our record before the lease counts as lost. */
export const LOST_AFTER_FAILURES = 3;

export const SCHEDULER_STATES = Object.freeze(["acquiring", "disabled", "refused", "standby", "owner", "stopping", "failed", "stopped"]);
export const SCHEDULER_REASONS = Object.freeze([
  "DODD_SCHEDULER=0",
  "sqlite-unavailable",
  "held",
  "unreadable",
  "lease-unavailable",
  "lease-lost",
  "stop",
  "start-failed",
  "dispatched-elsewhere",
  "supervised-not-dispatching",
]);
/** Supervisor role states a dashboard may name (service-supervisor.mjs). */
export const SUPERVISED_ROLE_STATES = Object.freeze(["idle", "starting", "ready", "backoff", "failed", "refused", "stopping", "stopped"]);

/**
 * The one public text for a scheduler state: fixed strings keyed by state and
 * reason code. Never carries an error message, a path or an id; the owner pid is
 * printed only when it is a positive integer.
 */
export function schedulerMessage(state, reason, ownerPid = null, roleState = null) {
  const pid = Number.isInteger(ownerPid) && ownerPid > 0 ? ownerPid : null;
  switch (state) {
    case "disabled":
      if (reason === "supervised-not-dispatching") {
        const role = SUPERVISED_ROLE_STATES.includes(roleState) ? roleState : "not running";
        return `this dashboard runs no scheduler (DODD_SCHEDULER=0), and the supervised scheduler is ${role} without a live lease, so scheduled jobs are not dispatched; the reason is in .dodd/logs/scheduler.log`;
      }
      if (reason === "dispatched-elsewhere") return `this dashboard runs no scheduler (DODD_SCHEDULER=0); another process (pid ${pid ?? "unknown"}), such as the supervised scheduler, owns dispatch for this workspace`;
      return "scheduler disabled (DODD_SCHEDULER=0): dashboard only";
    case "refused":
      return SQLITE_UNAVAILABLE_MESSAGE;
    case "owner":
      return "this process owns scheduled-job dispatch for the workspace";
    case "standby":
      if (reason === "held") return `another scheduler (pid ${pid ?? "unknown"}) owns dispatch for this workspace; this one waits and takes over when it stops`;
      if (reason === "unreadable") return "the scheduler lease record is unreadable; this scheduler does not dispatch and retries";
      if (reason === "lease-lost") return "the scheduler lease was lost; dispatch stopped and this scheduler retries";
      return "the scheduler lease could not be taken; this scheduler does not dispatch and retries";
    case "stopping":
      return "the scheduler is stopping; any active job's outcome is recorded before the lease is released";
    case "failed":
      return "the scheduler failed to start; the reason is in the local log, and a restart retries";
    case "stopped":
      return "scheduler stopped";
    case "acquiring":
      return "taking the scheduler lease";
    default:
      return null;
  }
}

const isoOrNull = (v) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) && new Date(v).toJSON() === v ? v : null);

/**
 * The scheduler status as it may leave the process (GET /api/health,
 * GET /api/jobs/pause): allowlisted state and reason codes, a fixed message, and
 * no free text from the status object itself.
 */
export function publicSchedulerState(status) {
  if (!status) return null;
  const state = SCHEDULER_STATES.includes(status.state) ? status.state : "unknown";
  const reason = status.reason == null ? null : SCHEDULER_REASONS.includes(status.reason) ? status.reason : "other";
  const ownerPid = Number.isInteger(status.ownerPid) && status.ownerPid > 0 ? status.ownerPid : null;
  return {
    state,
    reason,
    message: schedulerMessage(state, reason, ownerPid, status.roleState ?? null),
    ownerPid,
    nextRetryAt: isoOrNull(status.nextRetryAt),
    since: isoOrNull(status.since) ?? "",
  };
}

/** The embedded scheduler's published status in this process, or null if never started. */
export function embeddedSchedulerStatus() {
  const s = globalThis[STATUS_KEY];
  return s ? { ...s } : null;
}

/**
 * Whether scheduled jobs are dispatched for this workspace, as far as this process
 * knows: by this process ("owner"), or by a live owner elsewhere ("standby").
 */
export function schedulerDispatching(status = embeddedSchedulerStatus()) {
  if (!status) return false;
  if (status.state === "owner" || status.state === "acquiring") return true;
  return status.state === "standby" && status.reason === "held";
}

/**
 * How old a lease heartbeat may be and still count as a live dispatcher on a status
 * page: the embedded owner refreshes every DEFAULT_REFRESH_MS and gives up after
 * LOST_AFTER_FAILURES misses. Display only: lease takeover never reads it.
 */
export const LEASE_HEARTBEAT_FRESH_MS = LOST_AFTER_FAILURES * DEFAULT_REFRESH_MS + 5_000;

/**
 * The status of a dashboard started with DODD_SCHEDULER=0 (a supervised web role,
 * or a UI-only run). Pure.
 *   lease       describeSchedulerLease() for the workspace
 *   scheduler   the supervisor's scheduler role ({ state, refused }) from a fresh
 *               supervisor status document, or null when no supervisor runs
 * Jobs dispatch elsewhere only when a live process other than this one holds the
 * lease and its heartbeat is fresh (a reused pid with an old heartbeat does not
 * count). Otherwise a supervised scheduler's own state is reported, and only a
 * dashboard with no supervisor says DODD_SCHEDULER=0.
 */
export function disabledSchedulerStatus(lease, { now = Date.now(), scheduler = null } = {}) {
  const age = now - Date.parse(lease?.heartbeatAt ?? "");
  const fresh = age >= -5_000 && age <= LEASE_HEARTBEAT_FRESH_MS;
  if (lease?.state === "held" && lease.ownerLive === true && lease.self !== true && fresh) {
    return { state: "disabled", reason: "dispatched-elsewhere", ownerPid: lease.ownerPid, dispatching: true };
  }
  if (scheduler) {
    if (scheduler.state === "refused" && scheduler.refused?.code === "sqlite-unavailable") return { state: "refused", reason: "sqlite-unavailable", ownerPid: null, dispatching: false };
    if (scheduler.state === "failed") return { state: "failed", reason: "start-failed", ownerPid: null, dispatching: false };
    const roleState = SUPERVISED_ROLE_STATES.includes(scheduler.state) ? scheduler.state : null;
    return { state: "disabled", reason: "supervised-not-dispatching", roleState, ownerPid: null, dispatching: false };
  }
  return { state: "disabled", reason: "DODD_SCHEDULER=0", ownerPid: null, dispatching: false };
}

const errorCode = (err) => (err && typeof err.code === "string" ? err.code : err?.name ?? "error");

/**
 * Start the lease-gated scheduler. Never throws for runtime reasons; the returned
 * controller has status() and stop() (a promise that resolves once dispatch has
 * stopped and the lease is released; it never rejects).
 *
 * @param {object} opts
 * @param {string} opts.workspace       the workspace root (lease under .dodd/run/)
 * @param {(signal: AbortSignal) => Promise<{stop(): unknown}>} opts.start
 *        starts dispatch (startScheduler({ signal })). It must check the signal
 *        before every dispatch and, aborted while starting, reject only after its
 *        in-flight work has unwound; the handle's stop() may return a promise that
 *        settles once the running job is recorded and the store is closed.
 * @param {"embedded"|"supervised"} [opts.mode]
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {number} [opts.retryMs]       standby retry interval
 * @param {number} [opts.refreshMs]     lease refresh interval while owner
 * @param {(line: string) => void} [opts.log]
 * @param {(line: string) => void} [opts.logError]
 * @param {object|null} [opts.sqlite]   override node:sqlite (null simulates its absence)
 */
export function startEmbeddedScheduler(opts) {
  const {
    workspace,
    start,
    mode = "embedded",
    env = process.env,
    retryMs = DEFAULT_RETRY_MS,
    refreshMs = DEFAULT_REFRESH_MS,
    log = (line) => console.log(line),
    logError = (line) => console.error(line),
  } = opts;
  const where = mode === "supervised" ? "the supervised scheduler" : "the dashboard";
  const now = () => new Date().toISOString();
  const status = {
    mode,
    state: "acquiring",
    reason: null,
    message: schedulerMessage("acquiring", null),
    pid: process.pid,
    since: now(),
    ownerPid: null,
    ownerStartedAt: null,
    nextRetryAt: null,
    dispatchStartedAt: null,
    ready: false,
    heartbeatFailures: 0,
  };
  globalThis[STATUS_KEY] = status;
  const set = (patch) => {
    Object.assign(status, patch);
    if (patch.state) status.since = now();
    status.message = schedulerMessage(status.state, status.reason, status.ownerPid);
  };
  const done = { status: () => ({ ...status }), stop: () => Promise.resolve() };

  if (env.DODD_SCHEDULER === "0") {
    set({ state: "disabled", reason: "DODD_SCHEDULER=0" });
    log(`[dodd] ${status.message}`);
    return done;
  }

  const sqlite = opts.sqlite === undefined ? loadSqlite() : opts.sqlite;
  if (!sqlite) {
    set({ state: "refused", reason: "sqlite-unavailable" });
    logError(`[dodd] scheduler not dispatching: ${SQLITE_UNAVAILABLE_MESSAGE}. ${where === "the dashboard" ? "The dashboard still serves; Run now still works." : ""}`.trimEnd());
    return done;
  }

  const file = schedulerLeaseFile(workspace);
  const instanceId = `${mode}-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  let retryTimer = null;
  /** The ownership in progress: { ac, started, refreshTimer, relinquishing }. */
  let current = null;
  let stopped = false;
  let stopPromise = null;
  let lastStandbyKey = null;

  /** Release the lease; a failed unlink (EPERM on Windows) is logged, never thrown. */
  function releaseLease() {
    try {
      releaseSchedulerLease(file, instanceId);
    } catch (err) {
      // The lock is closed in release's finally; only the record may be left (stale).
      logError(`[dodd] scheduler lease released, but its record could not be removed (${errorCode(err)})`);
    }
  }

  function scheduleRetry() {
    if (stopped) return;
    clearTimeout(retryTimer);
    status.nextRetryAt = new Date(Date.now() + retryMs).toISOString();
    retryTimer = setTimeout(attempt, retryMs);
    retryTimer.unref?.();
  }

  function standby(reason, owner) {
    set({
      state: "standby",
      reason,
      ownerPid: owner?.pid ?? null,
      ownerStartedAt: owner?.startedAt ?? null,
      ready: false,
      dispatchStartedAt: null,
    });
    const key = `${reason}:${owner?.pid ?? ""}`;
    if (key !== lastStandbyKey) {
      lastStandbyKey = key;
      log(`[dodd] scheduler on standby: ${status.message} (retry every ${Math.round(retryMs / 1000)}s)`);
    }
    scheduleRetry();
  }

  /**
   * End the ownership `cur`: abort first (nothing new dispatches), wait until
   * startup or the running scheduler has unwound, then release the lease. Shared by
   * stop() and the lost-lease path; resolves once, never rejects.
   */
  function relinquish(cur, why) {
    if (cur.relinquishing) return cur.relinquishing;
    clearInterval(cur.refreshTimer);
    cur.ac.abort();
    set({ state: "stopping", reason: why, ready: false });
    cur.relinquishing = (async () => {
      try {
        let handle = null;
        try {
          handle = await cur.started;
        } catch {
          // An aborted or failed start already unwound (tasks off, store closed).
        }
        if (handle) {
          try {
            await handle.stop();
          } catch (err) {
            logError(`[dodd] scheduler stop error (${errorCode(err)})`);
          }
        }
      } finally {
        releaseLease();
        if (current === cur) current = null;
      }
    })();
    return cur.relinquishing;
  }

  function attempt() {
    if (stopped) return;
    retryTimer = null;
    let lease;
    try {
      lease = acquireSchedulerLease(file, { pid: process.pid, instanceId, sqlite });
    } catch (err) {
      lease = { ok: false, owner: null, reason: errorCode(err) };
    }
    if (!lease.ok) {
      if (lease.reason === "sqlite-unavailable") {
        set({ state: "refused", reason: "sqlite-unavailable", nextRetryAt: null });
        logError(`[dodd] scheduler not dispatching: ${SQLITE_UNAVAILABLE_MESSAGE}`);
        return;
      }
      const reason = lease.reason === "held" || lease.reason === "unreadable" ? lease.reason : "lease-unavailable";
      if (reason === "lease-unavailable") logError(`[dodd] scheduler lease unavailable (${lease.reason ?? "unknown"})`);
      standby(reason, lease.owner);
      return;
    }
    lastStandbyKey = null;
    const ac = new AbortController();
    const cur = { ac, started: null, refreshTimer: null, relinquishing: null };
    current = cur;
    set({
      state: "owner",
      reason: null,
      ownerPid: process.pid,
      ownerStartedAt: now(),
      nextRetryAt: null,
      dispatchStartedAt: now(),
      ready: false,
      heartbeatFailures: 0,
    });
    log(`[dodd] scheduler lease taken (pid ${process.pid}); starting the scheduler`);
    let refreshFailures = 0;
    cur.refreshTimer = setInterval(() => {
      // This process still holds the SQLite writer lock, so a single heartbeat
      // that doesn't find our record (a transient read error, common on Windows
      // with scanners or concurrent readers) is not proof of a lost lease. Give up
      // ownership only after LOST_AFTER_FAILURES in a row.
      let ok = false;
      try {
        ok = refreshSchedulerLease(file, instanceId);
      } catch (err) {
        // Our record is there and can't be written: the disk is full or refuses.
        // Nobody else can dispatch, and stopping would end the running job.
        refreshFailures = 0;
        if (++status.heartbeatFailures === LOST_AFTER_FAILURES) logError(`[dodd] the scheduler can't write its heartbeat (${errorCode(err)}); it goes on`);
        return;
      }
      if (ok) {
        refreshFailures = status.heartbeatFailures = 0;
        return;
      }
      status.heartbeatFailures = ++refreshFailures;
      if (refreshFailures < LOST_AFTER_FAILURES) return;
      // Lost: the record changed under us. Stop dispatching first; the lock is
      // still held, so the lease is released only once dispatch has unwound.
      status.heartbeatFailures = 0;
      logError("[dodd] scheduler lease lost; stopping dispatch (a running job is ended if it doesn't finish in time)");
      void relinquish(cur, "lease-lost").then(() => {
        if (stopped) return;
        logError("[dodd] scheduler dispatch stopped and the lease released; back to standby");
        standby("lease-lost", null);
      });
    }, refreshMs);
    cur.refreshTimer.unref?.();

    cur.started = Promise.resolve().then(() => start(ac.signal));
    cur.started.then(
      () => {
        if (current !== cur || cur.relinquishing) return; // relinquish() stops it
        status.ready = true;
      },
      (err) => {
        if (current !== cur || cur.relinquishing) return; // relinquish() releases
        // A genuine start failure. startScheduler unwound its tasks and closed the
        // store before rejecting, so the lease can go now.
        clearInterval(cur.refreshTimer);
        current = null;
        try {
          releaseLease();
        } finally {
          set({ state: "failed", reason: "start-failed", ready: false, ownerPid: null, ownerStartedAt: null, dispatchStartedAt: null });
          const msg = err instanceof Error ? err.message : String(err);
          logError(`[dodd] scheduler failed to start (${where} keeps running; lease released): ${msg}`);
        }
      },
    );
  }

  function stop() {
    if (stopPromise) return stopPromise;
    stopped = true;
    clearTimeout(retryTimer);
    retryTimer = null;
    const cur = current;
    stopPromise = (async () => {
      try {
        if (cur) await relinquish(cur, "stop");
      } finally {
        set({ state: "stopped", reason: null, nextRetryAt: null, ready: false, ownerPid: null, ownerStartedAt: null, dispatchStartedAt: null });
      }
    })();
    return stopPromise;
  }

  attempt();
  return { status: () => ({ ...status }), stop };
}
