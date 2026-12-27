// The daemon: boot -> reconcile interrupted runs -> plan (seed/catchup) ->
// schedule node-cron per job. Thin glue over the engine seams. startScheduler is
// booted by the control-plane dashboard in-process (apps/control-plane/
// instrumentation.ts) — so running the dashboard runs the cron — and is also
// available standalone via the `jobs start` CLI command for a headless run. The
// ownership gate keeps both paths to only managedBy: jobs jobs.
//
// The ownership gate is LIVE: only managedBy: jobs jobs are scheduled, so this
// never double-fires jobs Cowork or another scheduler still runs. Both runner
// types dispatch — claude jobs spawn claude -p, node jobs spawn their `exec`
// command (executeJob picks by runner type).

import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import cron from "node-cron";
import {
  openJobsService,
  ownedJobs,
  isJobEnabled,
  jobDirsOf,
  renderContextOf,
  effectiveJobs,
  findJob,
  schedulerPaused,
  jobPackHeld,
  workspaceConfigError,
  liveRunJob,
  noteScheduledJobs,
  runOutcome,
  scheduleRefusal,
  type JobsService,
  type JobsServiceOptions,
} from "./service.ts";
import { planRuns, nextFireIso, refreshHandledNextDue, seedForward, validTimezone, passedDuring } from "./catchup.ts";
import { executeJob } from "./execute.ts";
import { clearStaleLock } from "@dodd/claude-runner";
import { toCron } from "./derive-cron.ts";
import { shouldSkipWeek } from "./week-rules.ts";

// Where the scheduler's own narration goes, in addition to stdout.
//
// It used to go ONLY to the dashboard process's console — the start.bat window.
// So when inbox-digest silently missed two daily fires, there was no record of
// what the scheduler decided at either moment, and no way to answer "why did
// this not fire" after the fact: run-state records runs that HAPPENED, and a
// fire that never reaches runOne leaves no row at all. The console is not a log
// if nothing reads it and nothing keeps it.
let logFile: string | null = null;

/** Cap before rotating to `.1`. One boot writes a couple of dozen lines and a
 *  steady day adds a few hundred, so this holds months and bounds the file. */
const LOG_MAX_BYTES = 2 * 1024 * 1024;

function rotateIfLarge(file: string): void {
  try {
    if (statSync(file).size < LOG_MAX_BYTES) return;
    renameSync(file, `${file}.1`); // single generation; .1 is overwritten
  } catch {
    /* missing file, or a rename racing another process — either way, append on */
  }
}

function log(line: string): void {
  const text = `[${new Date().toISOString()}] [jobs] ${line}`;
  console.log(text);
  if (!logFile) return;
  try {
    rotateIfLarge(logFile);
    appendFileSync(logFile, `${text}\n`);
  } catch {
    // Logging must never be able to take the scheduler down. A full disk or a
    // locked file costs the file copy, not the cron.
  }
}

/**
 * In-process serial queue. The per-job cron timers fire independently, and the
 * lockfile only gives mutual exclusion (the loser returns null = dropped). For
 * co-scheduled jobs (e.g. Mon 10:00 daily-briefing + dodd-improve-weekly) that
 * would silently drop one — a whole missed week for a weekly job, since a
 * long-running daemon has no "next boot" to catch up. Chaining fires here runs
 * them back-to-back instead. The lockfile remains the cross-process / manual-
 * trigger backstop.
 */
export function createSerialQueue(): { enqueue(task: () => Promise<void>): Promise<void> } {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    enqueue(task) {
      // Catch so one throwing task can't break the chain for everything queued
      // behind it — but LOG it. runOne never throws today; this guards future
      // callers (and a thrown error here would otherwise vanish silently).
      const run = tail.then(() => task()).catch((e) => log(`queued task threw: ${(e as Error).message}`));
      tail = run;
      return run;
    },
  };
}

/** How often the running daemon re-plans to recover fires it missed.
 *
 *  Bounds a missed fire to this interval instead of "until someone restarts". It sees a job's last time only, so it comes as
 *  often as a job can: node-cron loses nearly all fires of the day after clocks go forward, and all of them while the PC sleeps. */
export const SWEEP_INTERVAL_MS = 60 * 1000;

/** How often the scheduler compares each job's effective schedule (definition +
 *  dodd.config.yaml override) with what it registered, so a Pulse edit or a
 *  hand edit takes effect without a restart. The file is mtime-cached, so a
 *  check that finds nothing changed costs one stat. */
export const SCHEDULE_SYNC_MS = 30 * 1000;

/** job -> the fire that found the run lock busy. The sweep tries it each minute; the log says it once. */
const waiting = new Map<string, string>();

/**
 * Should a periodic sweep re-fire this job's missed period?
 *
 * A SWEEP IS STRICTLY NARROWER THAN BOOT CATCH-UP, and the difference is the
 * whole safety argument for running it on a timer.
 *
 * planRuns says "catchup" whenever the period is not HANDLED, and handled means
 * a `success` or `skipped` run, or two failed ones (see store.isHandledForPeriod), or that it passed
 * during the job's own successful scheduled run. That is right at
 * boot: an ordinary failed run should be retried once, on the next
 * start. It is badly wrong every minute — a job whose run failed would be
 * retried at once, forever, which for a runner: claude job is real
 * money on a loop.
 *
 * So the sweep asks a different question: was there ANY run for this period, in
 * any state? That rules out both hazards:
 *
 *   - a FAILED run this period  -> attempted; leave the retry to the next boot
 *   - a RUNNING run this period -> in flight; re-firing would duplicate it
 *
 * and lets through the only case a sweep exists for: no row at all, because the
 * fire never happened. One exception: it passed while the job's own scheduled run
 * went on. A job slower than its interval would else run without a pause; its next
 * time comes anyway. A start leaves it out only after a successful run. (A killed run ends in the history only at the next start.)
 */
export function sweepShouldFire(
  store: Pick<JobsService["store"], "isAttemptedForPeriod" | "getLastRun">,
  jobName: string,
  prevFireIso: string,
): boolean {
  const last = store.getLastRun(jobName);
  if (passedDuring(last, prevFireIso) && runOutcome(last!) !== "interrupted") return false;
  return !store.isAttemptedForPeriod(jobName, prevFireIso);
}

// Exported for the selftest (drives the enabled/skip gates without startScheduler,
// which would fire real jobs). The scheduler is its only production caller.
export async function runOne(
  svc: JobsService,
  name: string,
  trigger: "cron" | "manual" | "catchup",
  fireDate: Date,
  signal?: AbortSignal,
  onRunStarted?: (id: number) => void,
  interruptOnAbort = false,
): Promise<void> {
  const cfg = findJob(svc, name);
  if (!cfg) return;
  const scheduledAt = trigger === "manual" ? undefined : fireDate.toISOString();
  // Enabled gate: a job disabled in dodd.config.yaml (Pulse/CLI write there) or
  // by its definition default is not fired by the live cron. Mirrors the boot-plan gate
  // in catchup.ts (planRuns) so the dashboard's enable toggle controls the
  // RUNNING daemon too — not just what happens at the next boot. We still advance
  // next_due so the Pulse view shows the true upcoming fire while it's disabled.
  if (!isJobEnabled(svc, cfg)) {
    try {
      svc.store.setNextDue(name, nextFireIso(cfg));
    } catch {
      /* non-derivable schedule; leave next_due as-is */
    }
    // Whether an agent job is off isn't known while the file can't be used: it is held then in any case.
    log(`${name}: skipped (${cfg.runner !== "node" && workspaceConfigError(svc) ? "dodd.config.yaml can't be used, so no agent job starts (System > Jobs)" : "disabled"})`);
    return;
  }
  // A zone saved in the config after this fire was planned or queued. The job is off its schedule now, and the week
  // check below throws on such a zone, which would end the start. next_due stays, as for a job the planner leaves out.
  if (!validTimezone(cfg.timezone)) {
    log(`${name}: not run, unknown time zone '${cfg.timezone}'`);
    return;
  }
  // Pause-all (scheduler.paused, the Pulse switch): the fire is recorded as a
  // skip with the reason, so the history shows what the pause cost and a
  // resume does not mistake it for a missed fire to catch up.
  if (schedulerPaused(svc)) {
    try {
      svc.store.recordSkip({ jobName: name, trigger, at: fireDate.toISOString(), scheduledAt, reason: "paused (scheduled jobs are paused on the System page)" });
      svc.store.setNextDue(name, nextFireIso(cfg));
    } catch (e) {
      log(`${name}: skip-record error ${(e as Error).message}`);
    }
    log(`${name}: skipped (paused)`);
    return;
  }
  // Pack gate at fire time: a job whose pack was turned off or is held since this scheduler started is still in
  // its job list (fixed at boot); record the fire as skipped instead of running it (no tokens spent).
  const packHeld = jobPackHeld(svc, cfg);
  if (packHeld) {
    try {
      svc.store.recordSkip({ jobName: name, trigger, at: fireDate.toISOString(), scheduledAt, reason: packHeld });
      svc.store.setNextDue(name, nextFireIso(cfg));
    } catch (e) {
      log(`${name}: skip-record error ${(e as Error).message}`);
    }
    log(`${name}: skipped (${packHeld})`);
    return;
  }
  // Biweekly off-week: record a deliberate skip instead of running (no tokens).
  // Use the scheduled date so even a catch-up days later judges the right week.
  if (shouldSkipWeek(cfg, fireDate)) {
    try {
      svc.store.recordSkip({ jobName: name, trigger, at: fireDate.toISOString(), scheduledAt, reason: "biweekly off-week" });
      svc.store.setNextDue(name, nextFireIso(cfg));
    } catch (e) {
      log(`${name}: skip-record error ${(e as Error).message}`);
    }
    log(`${name}: skipped (biweekly off-week)`);
    return;
  }
  // A second scheduler on this workspace (`jobs start` beside the dashboard) had this fire too and was first.
  if (trigger === "cron" && scheduledAt && svc.store.isAttemptedForPeriod(name, scheduledAt)) {
    log(`${name}: not run, the fire at ${scheduledAt} was already taken`);
    return;
  }
  let res;
  try {
    res = await executeJob(cfg, trigger, {
      store: svc.store,
      repoRoot: svc.repoRoot,
      workspaceRoot: svc.workspaceRoot,
      jobDirs: jobDirsOf(svc),
      render: renderContextOf(svc),
      logDir: svc.logDir,
      lockPath: svc.lockPath,
      signal,
      scheduledAt,
      interruptOnAbort,
      onRunStarted,
    });
  } catch (e) {
    log(`${name}: ERROR ${(e as Error).message}`);
    return;
  }
  if (res === null) {
    // cross-process busy: do NOT advance next_due, so catch-up can retry.
    if (!scheduledAt || waiting.get(name) !== scheduledAt) log(`${name}: busy (lock held by another process), not run`);
    if (scheduledAt) waiting.set(name, scheduledAt);
    return;
  }
  const note = res.error ?? res.warning;
  log(`${name}: ${res.status}${res.degraded ? " DEGRADED" : ""}${note ? " — " + note : ""}`);
  try {
    svc.store.setNextDue(name, nextFireIso(cfg));
  } catch {
    /* non-derivable schedule; leave next_due as-is */
  }
}

export interface SchedulerHandle {
  svc: JobsService;
  /**
   * Stop dispatching. Cron fires, queued runs and sweeps are dropped at once; the
   * run already executing (if any) records its outcome before the store closes.
   */
  stop(): Promise<void>;
}

type CronSchedule = (expr: string, fn: (context: { date: Date }) => void, opts: { timezone?: string }) => { stop(): unknown };

export interface SchedulerOptions extends JobsServiceOptions {
  /**
   * Cancellation. Checked before every dispatch (boot catch-up, cron fire, queued
   * run, sweep). Aborted while startScheduler is still starting (boot catch-up),
   * it lets the run in progress finish, unregisters everything, closes the
   * run-state store and then rejects with an AbortError. Aborted later, it is the
   * same as handle.stop().
   */
  signal?: AbortSignal;
  /** Time to let an active job finish on shutdown before cancelling its runner.
   * Omit to use the job's own timeout. */
  drainMs?: number;
  /** Caller holds the scheduler lease, including while running exit listeners. */
  leaseOwned?: boolean;
  /** Says why a job or module is not loaded, for the log. The dashboard and the launcher's scheduler pass the words of System > Jobs
   *  (lib/format/invalid-file.ts); `jobs start` has the place only. */
  describe?: (problem: { job: string; message: string }) => { job: string; words: string };
  /** Test seam: replaces node-cron's schedule(). */
  cronSchedule?: CronSchedule;
}

/** Without those words: the place, and where the reason stands. The name of a page or service only if it is one. */
const placeOnly: NonNullable<SchedulerOptions["describe"]> = ({ job, message }) => ({
  job: job.replace(/ (page|service) '(?![\w.-]{1,64}'$)[\s\S]*$/, ": a $1"),
  words: `it is not loaded${/ at line \d+, column \d+/.exec(message)?.[0].replace(" at", ", see") ?? ""}. System > Jobs says why.`,
});

function cancelled(): Error {
  const e = new Error("scheduler start cancelled");
  e.name = "AbortError";
  return e;
}

export async function startScheduler(opts: SchedulerOptions = {}): Promise<SchedulerHandle> {
  const { signal, drainMs, cronSchedule, leaseOwned, describe = placeOnly, ...serviceOpts } = opts;
  const schedule: CronSchedule = cronSchedule ?? ((expr, fn, o) => cron.schedule(expr, fn, o));
  if (signal?.aborted) throw cancelled();
  const svc = openJobsService(serviceOpts);
  noteScheduledJobs(svc);

  // Dispatch gate. `accepting` drops to false on stop() or a failed start;
  // the signal covers a stop requested by the caller (the scheduler lease).
  let accepting = true;
  const canDispatch = () => accepting && !signal?.aborted;
  /** The run executing now, so stop() can wait for it to be recorded. */
  let active: { name: string; id?: number; abort: AbortController; done: Promise<void> } | null = null;
  /** name -> the expression registered with node-cron and its task. */
  const registered = new Map<string, { expr: string; timezone: string; task: { stop(): unknown } }>();
  let sync: ReturnType<typeof setInterval> | undefined;
  let sweep: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  /** Stop accepting work: no cron task, timer or queued run dispatches after this. */
  function halt(): void {
    accepting = false;
    clearInterval(sweep);
    clearInterval(sync);
    for (const r of registered.values()) {
      try {
        r.task.stop();
      } catch {
        /* best effort; accepting is already false, so a late tick dispatches nothing */
      }
    }
    registered.clear();
  }

  function closeStore(): void {
    if (closed) return;
    closed = true;
    noteScheduledJobs(null);
    process.removeListener("exit", onExit);
    try {
      svc.close();
    } catch (e) {
      log(`run-state close failed — ${(e as Error).message}`);
    }
  }

  /** Every dispatch goes through here: the gate first, then runOne as the active run. */
  async function dispatch(name: string, trigger: "cron" | "catchup", fireDate: Date): Promise<void> {
    if (!canDispatch()) {
      log(`${name}: not dispatched (${trigger}); the scheduler is stopping`);
      return;
    }
    const abort = new AbortController();
    let id: number | undefined;
    // Holding the lease, a run this scheduler cuts short while stopping is recorded
    // as interrupted (handled; never re-run automatically). See executeJob.
    const done = runOne(svc, name, trigger, fireDate, abort.signal, (runId) => { id = runId; }, leaseOwned === true);
    active = { name, id, abort, done };
    try {
      await done;
    } finally {
      active = null;
    }
  }

  function onExit(): void {
    // Next may call process.exit() before stop() finishes. This listener runs
    // while we still hold the lease's SQLite lock. Leave release to the OS so
    // a contender cannot enter while synchronous exit handlers are still running.
    accepting = false;
    active?.abort.abort();
    try {
      if (active?.id !== undefined) svc.store.interruptScheduledRun(active.id);
    } catch (e) {
      log(`could not record the interrupted run before exit — ${(e as Error).message}`);
    } finally {
      closeStore();
    }
  }

  let stopping: Promise<void> | null = null;
  function stop(): Promise<void> {
    if (stopping) return stopping;
    halt();
    signal?.removeEventListener("abort", onAbort);
    const run = active;
    if (drainMs === 0) run?.abort.abort();
    stopping = (async () => {
      const timer = run && drainMs !== undefined && drainMs > 0 ? setTimeout(() => run.abort.abort(), drainMs) : undefined;
      try {
        if (run) {
          log(`stopping: waiting for ${run.name}'s outcome`);
          await run.done;
        }
      } catch (e) {
        log(`run failed while stopping — ${(e as Error).message}`);
      } finally {
        clearTimeout(timer);
        closeStore();
      }
    })();
    return stopping;
  }

  const onAbort = () => void stop();
  signal?.addEventListener("abort", onAbort, { once: true });
  if (leaseOwned) process.once("exit", onExit);
  try {
    // svc.logDir is .dodd/jobs/logs (per-run output); the scheduler's own
    // narration sits beside it at .dodd/jobs/scheduler.log.
    try {
      const dir = dirname(svc.logDir);
      mkdirSync(dir, { recursive: true });
      logFile = join(dir, "scheduler.log");
    } catch {
      logFile = null; // stdout only; still better than refusing to boot
    }

    waiting.clear();
    log(`boot: pid ${process.pid}, ${svc.jobs.length} definition(s) discovered`);
    for (const e of svc.errors) {
      const { job, words } = describe(e);
      log(`config error [${job}]: ${e.configPath}: ${words}`.replace(/\s*\n\s*/g, " "));
    }

    const reclaimed = svc.store.reconcileInterruptedRuns(undefined, leaseOwned, { liveJob: liveRunJob(svc.lockPath) });
    if (reclaimed) log(`reconciled ${reclaimed} interrupted run(s) from a prior boot`);

    // A hard kill (Ctrl-C / window close / sleep) skips executeJob's releaseLock
    // finally, so a lock can outlive its process. A fresh boot owns no locks, so
    // clear any leftover that isn't actively held — otherwise the first catch-up
    // run waits out the acquireLock age backstop (or, on PID reuse, is mistaken for
    // held). A concurrent manual `jobs trigger` (genuinely held) is left alone.
    const staleLock = clearStaleLock(svc.lockPath, undefined, { verifyHolder: true });
    if (staleLock) log(`cleared stale lock from ${staleLock.label ?? "?"} (pid ${staleLock.pid}, since ${staleLock.startedAt})`);

    // OWNERSHIP GATE: the daemon only acts on managedBy: jobs. Everything still on
    // Cowork or owned by another scheduler is left alone (no double-fire).
    const owned = ownedJobs(effectiveJobs(svc));
    const runnable = (cfg: Parameters<typeof isJobEnabled>[1]) => isJobEnabled(svc, cfg) && !schedulerPaused(svc);
    if (schedulerPaused(svc)) log("the jobs this scheduler runs are paused (scheduler.paused in dodd.config.yaml)");
    for (const cfg of svc.jobs) {
      if (cfg.managedBy !== "jobs") log(`not managed here: ${cfg.name} (managedBy: ${cfg.managedBy})`);
    }
    if (owned.length === 0) log(`no jobs owned by services/jobs yet (flip a config's managedBy to 'jobs' to migrate it)`);

    // boot plan: seed never-seen jobs forward, catch up missed fires. A stop
    // requested meanwhile ends the loop after the run in progress is recorded.
    const plan = planRuns(owned, svc.store, new Date(), runnable);
    for (const p of plan) {
      if (!canDispatch()) break;
      if (p.reason === "seed") {
        seedForward(svc.store, p);
        log(`seed ${p.job} -> next ${p.nextFire}`);
      } else if (p.reason === "catchup" || p.reason === "skip") {
        // both go through runOne with the missed fire date; runOne records a skip
        // for an off-week and runs otherwise.
        log(`${p.reason} ${p.job} (fire ${p.prevFire})`);
        await dispatch(p.job, "catchup", new Date(p.prevFire!));
      } else {
        refreshHandledNextDue(svc.store, p);
        log(`${p.reason} ${p.job}${p.detail ? " — " + p.detail : ""}`);
      }
    }
    if (!canDispatch()) throw cancelled();

    // schedule — all fires go through one in-process queue so co-scheduled or
    // overlapping jobs run back-to-back instead of dropping each other.
    const queue = createSerialQueue();

    // Claimed at ENQUEUE, not at run start.
    //
    // A run row is not written until executeJob begins, so while the queue is
    // backed up behind another job the store still shows the previous period and a
    // sweep would happily enqueue a duplicate of a fire already waiting to run.
    // Both would then execute back-to-back. Claiming the name the moment either
    // path queues it closes that window; the lockfile stays the cross-process
    // backstop, but it cannot help here because the queue serializes rather than
    // overlapping.
    const inFlight = new Set<string>();

    function enqueueRun(name: string, trigger: "cron" | "catchup", fireDate: Date): void {
      if (!canDispatch()) return;
      if (inFlight.has(name)) {
        log(`${name}: already queued or running, not enqueued again (${trigger})`);
        return;
      }
      inFlight.add(name);
      void queue.enqueue(async () => {
        try {
          await dispatch(name, trigger, fireDate);
        } finally {
          inFlight.delete(name);
        }
      });
    }

    /** The cron expression to register for a job, or null (with the reason in the
     *  log unless quiet) when its schedule or timezone cannot be used. */
    function scheduleOf(cfg: (typeof owned)[number], quiet = false): string | null {
      const refusal = scheduleRefusal(cfg);
      if (refusal && !quiet) log(`cannot schedule ${cfg.name}: ${refusal}`);
      return refusal ? null : toCron(cfg);
    }

    /** Register (or re-register) one job's cron with an expression scheduleOf accepted. */
    function register(cfg: (typeof owned)[number], expr: string): void {
      const task = schedule(
        expr,
        ({ date }) => {
          enqueueRun(cfg.name, "cron", date);
        },
        { timezone: cfg.timezone },
      );
      registered.set(cfg.name, { expr, timezone: cfg.timezone, task });
      // Hand-edited schedules can have an already-handled weekly period but an
      // obsolete daily next_due. Registration must not itself settle missed fires.
      for (const item of planRuns([cfg], svc.store, new Date(), runnable)) {
        refreshHandledNextDue(svc.store, item);
      }
      log(`scheduled ${cfg.name}: '${expr}' (${cfg.timezone})`);
    }

    // Validate every schedule before registering any, so a bad definition is
    // skipped (logged) instead of failing startup after some tasks were live. Any
    // other failure below unwinds every registered task in the catch.
    const schedules = owned.map((cfg) => ({ cfg, expr: scheduleOf(cfg) }));
    for (const { cfg, expr } of schedules) if (expr !== null) register(cfg, expr);

    // SCHEDULE SYNC: a schedule edited in Pulse (or by hand) is an override in
    // dodd.config.yaml. Compare each job's effective expression and zone with the ones
    // registered and swap the cron task when they differ. A job whose override is
    // invalid is unregistered rather than left on its old time.
    sync = setInterval(() => {
      if (!canDispatch()) return;
      let jobs;
      try {
        jobs = ownedJobs(effectiveJobs(svc));
      } catch (e) {
        log(`schedule sync failed — ${(e as Error).message}`);
        return;
      }
      for (const cfg of jobs) {
        try {
          const expr = scheduleOf(cfg, true);
          const cur = registered.get(cfg.name);
          if (cur && cur.expr === expr && cur.timezone === cfg.timezone) continue;
          if (!cur && expr === null) continue;
          cur?.task.stop();
          registered.delete(cfg.name);
          log(`schedule changed for ${cfg.name}: '${cur ? `${cur.expr} (${cur.timezone})` : "none"}' -> '${expr ? `${expr} (${cfg.timezone})` : "none"}'`);
          if (expr !== null) register(cfg, expr);
          else scheduleOf(cfg); // log why it is now unscheduled
        } catch (e) {
          log(`schedule sync failed for ${cfg.name} — ${(e as Error).message}`);
        }
      }
    }, SCHEDULE_SYNC_MS);
    sync.unref?.();

    // PERIODIC RE-PLAN.
    //
    // planRuns was called exactly once, at boot, so the recovery path was
    // unreachable during precisely the conditions it exists for: a daemon that
    // stays up for days and misses a fire never recovers it. That is not
    // hypothetical — inbox-digest (daily) missed 2026-09-05 and 2026-09-07 while
    // this scheduler was demonstrably alive and firing ci-sync hourly on either
    // side of both windows, and next_due sat over a day in the past.
    //
    // Same planner as boot, deliberately: a second, sweep-shaped copy of "what
    // should have run" is how the two paths drift apart. The narrowing lives in
    // sweepShouldFire, not in a parallel planner.
    sweep = setInterval(() => {
      if (!canDispatch()) return;
      let plan;
      try {
        plan = planRuns(ownedJobs(effectiveJobs(svc)), svc.store, new Date(), runnable);
      } catch (e) {
        log(`sweep: plan failed — ${(e as Error).message}`);
        return;
      }
      for (const p of plan) {
        if (refreshHandledNextDue(svc.store, p)) continue;
        if (p.reason === "seed") {
          // A definition added since boot. Seed it forward; do not fire it.
          try {
            seedForward(svc.store, p);
            log(`sweep: seed ${p.job} -> next ${p.nextFire}`);
          } catch {
            /* non-derivable schedule; leave next_due as-is */
          }
          continue;
        }
        if (p.reason !== "catchup" && p.reason !== "skip") continue;
        if (!p.prevFire) continue;
        if (inFlight.has(p.job)) continue;
        if (!sweepShouldFire(svc.store, p.job, p.prevFire)) continue;
        // Quiet unless it actually recovers something — a sweep that logged every
        // minute would bury the one line that matters.
        if (waiting.get(p.job) !== p.prevFire) log(`sweep: recovering missed ${p.reason} ${p.job} (fire ${p.prevFire})`);
        enqueueRun(p.job, "catchup", new Date(p.prevFire));
      }
    }, SWEEP_INTERVAL_MS);
    // Never hold the process open on our own account: if the only thing left
    // running is this timer, the process should still be free to exit.
    sweep.unref?.();
  } catch (e) {
    // A failed or cancelled start leaves nothing behind: no cron task, no timer,
    // no open run-state handle. Only then does the caller learn of it (and, for
    // the embedded scheduler, release the lease).
    await stop();
    throw signal?.aborted ? cancelled() : e;
  }

  log(
    `scheduler running: ${registered.size} job(s), re-planning every ${SWEEP_INTERVAL_MS / 60000}m. Ctrl-C to stop.`,
  );
  return { svc, stop };
}
