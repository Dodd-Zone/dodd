// services/jobs engine selftest. Exercises every seam WITHOUT firing a real
// claude job or touching the live run-state DB (temp DB + injected now + an
// injected fake runner). Scheduler startup uses a separate disposable code root
// containing only a pre-handled inert fixture, never the installed jobs.
//
//   pnpm --filter @dodd/jobs selftest

import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { mock } from "node:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { CronExpressionParser } from "cron-parser";
import { repoRootFrom, resolveWorkspace } from "@dodd/core-lib";
import { defaultJobGroup, discoverModules, listModules, loadWorkspaceConfig, moduleContributions, resolveModuleConfig, writeJobEnabled, type JobConfig } from "@dodd/job-config";
import { discoverJobDefinitions, jobSources } from "./discover.ts";
import { renderPrompt } from "./render.ts";
import { resolveCapabilities } from "./capabilities.ts";
import { openRunStore, RUN_LOCK_BUSY } from "@dodd/run-state";
import { acquireLock, releaseLock, clearStaleLock, processStartMs, type RunContext, type RunJobOptions, type RunResult } from "@dodd/claude-runner";
import { toCron } from "./derive-cron.ts";
import { planRuns, plannerCron, nextFireIso, refreshHandledNextDue, seedForward, isSeedRecord } from "./catchup.ts";
import { executeJob, localDateInTz, type JobRunner } from "./execute.ts";
import { buildNodeInvocation, interpretNodeResult, runNodeJob } from "./run-node.ts";
import {
  openJobsService,
  listedJobs,
  listJobsWithState,
  jobDetail,
  ownedJobs,
  triggerJob,
  SettingsUnusable,
  setJobEnabled,
  setJobNote,
  isJobEnabled,
  workspaceConfigError,
  isLate,
  cronError,
  setJobSchedule,
  setSchedulerPaused,
  schedulerPaused,
  findJob,
  failureStreak,
  lockBusy,
  runOutcome,
  liveRunJob,
  reconcileStaleManualRuns,
  cleanupNotVerified,
  restartReason,
  neverStarts,
  type JobsService,
} from "./service.ts";
import { createSerialQueue, runOne, sweepShouldFire, startScheduler, SCHEDULE_SYNC_MS, SWEEP_INTERVAL_MS } from "./scheduler.ts";
import { usageFromClaudeLog } from "./backfill.ts";
import { askDecision, answerDecision, answerPreconditionOf, claimAnswer, getDecision } from "@dodd/tasks";
import { shouldSkipWeek } from "./week-rules.ts";
import { diffSnapshots, type JobSnapshot, type Snapshot } from "./parity.ts";
import { handoverChecks } from "./handover.selftest.ts";

const repoRoot = repoRootFrom(import.meta.url);
// The jobs this checkout discovers (the core's own modules, plus any pack the
// workspace adds). Tests below only name core jobs from this set.
const { jobs } = discoverJobDefinitions(repoRoot);
// Shapes the core's modules do not have (hourly node, external owner, biweekly)
// come from fixtures, so the self-test passes in a core checkout with no pack.
const FIXTURES = join(repoRoot, "services", "jobs", "fixtures", "modules");
const fx = discoverModules({ moduleRoots: [FIXTURES], codeRoot: repoRoot });
const fxByName = (n: string): JobConfig => fx.jobs.find((j) => j.name === n)!;
const byName = (n: string): JobConfig => jobs.find((j) => j.name === n) ?? fxByName(n);

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail ? "  (" + detail + ")" : ""}`);
}

// --- 1. toCron derivation against the real configs (and fixtures) ---
check("fixtures discover cleanly", fx.errors.length === 0 && fx.jobs.length === 6, JSON.stringify(fx.errors));
check("daily -> 'M H * * *'", toCron(byName("daily-briefing")) === "0 10 * * *", toCron(byName("daily-briefing")));
check("hourly ':15' -> '15 * * * *'", toCron(fxByName("hourly-sync")) === "15 * * * *", toCron(fxByName("hourly-sync")));
check(
  "explicit cron wins over frequency+time",
  toCron({ ...fxByName("hourly-sync"), cron: "15 */4 * * *" }) === "15 */4 * * *",
);
check("weekly monday -> 'M H * * 1'", toCron(byName("dodd-improve-weekly")) === "0 10 * * 1", toCron(byName("dodd-improve-weekly")));
check("weekly 09:30 monday (external)", toCron(fxByName("ext-monitor")) === "30 9 * * 1", toCron(fxByName("ext-monitor")));
check("explicit cron wins (biweekly)", toCron(fxByName("biweekly-audit")) === "0 10 * * 5", toCron(fxByName("biweekly-audit")));

// --- 2. planRuns: first-boot seed vs catchup vs handled vs disabled ---
const dir = mkdtempSync(join(tmpdir(), "jobs-"));
const store = openRunStore(join(dir, "rs.db"));
const daily = byName("daily-briefing");
const now = new Date("2026-06-10T12:00:00.000Z");
const prevFire = CronExpressionParser.parse(toCron(daily), { currentDate: now, tz: daily.timezone }).prev().toDate().toISOString();

// planRuns takes the caller's effective-enabled check; these cases are about
// seed/catchup/handled, so the job is on.
const on = () => true;
let plan = planRuns([daily], store, now, on);
check("first boot (cold DB) -> seed (no stampede)", plan[0].reason === "seed");

{
  // Seeding records the passed slot, so the same moment is "handled" afterwards; a slot missed after the seed
  // is a different one and still catches up, once.
  const seedStore = openRunStore(join(dir, "seed.db"));
  const [seed] = planRuns([daily], seedStore, now, on);
  check("seed item carries the passed slot", seed.reason === "seed" && seed.prevFire === prevFire && !!seed.nextFire);
  // A failing recordSkip (SQLITE_BUSY in the sweep) must leave nothing behind: the next plan seeds again, instead of
  // finding the due time set and the passed slot unrecorded (which would catch it up).
  const busy = { setNextDue: seedStore.setNextDue, recordSkip: () => { throw new Error("SQLITE_BUSY"); } };
  let threw = false;
  try { seedForward(busy, seed); } catch { threw = true; }
  check("seed: a failing recordSkip throws and leaves the job unseen, so the next plan seeds again",
    threw && seedStore.getJobState("daily-briefing") == null && planRuns([daily], seedStore, now, on)[0].reason === "seed");
  seedForward(seedStore, seed);
  const seeded = seedStore.getLastRun("daily-briefing")!;
  check("seed: the record is its own outcome, not 'missed' (it ran nothing and lost nothing)",
    isSeedRecord(seeded) && runOutcome(seeded) === "skipped" && !/is not run$/.test(seeded.error ?? ""), JSON.stringify(seeded));
  check("seed: isSeedRecord is false for an ordinary skip and a paused fire",
    !isSeedRecord({ status: "skipped", error: "paused; the fire at X is not run" }) && !isSeedRecord({ status: "skipped", error: "off-week" }) && !isSeedRecord({ status: "failed", error: "seeded on first start" }));
  check("after seeding, the same moment plans no catch-up", planRuns([daily], seedStore, now, on)[0].reason === "handled");
  check("after seeding, a later start inside the same period still plans no catch-up",
    planRuns([daily], seedStore, new Date(now.getTime() + 3600_000), on)[0].reason === "handled");
  const missed = planRuns([daily], seedStore, new Date(new Date(seed.nextFire!).getTime() + 60_000), on)[0];
  check("a slot missed after the seed catches up once", missed.reason === "catchup" && missed.prevFire === seed.nextFire, JSON.stringify(missed));
  const rid2 = seedStore.startRun({ jobName: "daily-briefing", trigger: "catchup", scheduledAt: missed.prevFire });
  seedStore.finishRun(rid2, { status: "success" });
  check("...and is handled after it ran",
    planRuns([daily], seedStore, new Date(new Date(seed.nextFire!).getTime() + 60_000), on)[0].reason === "handled");
  seedStore.close();
}

store.setNextDue("daily-briefing", "seeded"); // create a jobs_state row -> now "seen"
plan = planRuns([daily], store, now, on);
check("seen but unhandled -> catchup", plan[0].reason === "catchup", `prevFire=${plan[0].prevFire}`);

const rid = store.startRun({ jobName: "daily-briefing", trigger: "catchup", startedAt: prevFire });
store.finishRun(rid, { status: "success" });
plan = planRuns([daily], store, now, on);
check("success at prevFire -> handled", plan[0].reason === "handled");

plan = planRuns([daily], store, now, () => false);
check("disabled (effective check false) -> disabled", plan[0].reason === "disabled");

// 02:30 on the two nights the clock changes in Berlin: the spring change skips it, the autumn change repeats it.
{
  const night = { ...daily, name: "clock-change", cron: "30 2 * * *", timezone: "Europe/Berlin" };
  const fires = (at: string) => { const [p] = planRuns([night], store, new Date(at), on); return `${p.prevFire} ${p.nextFire}`; };
  const spring = [fires("2026-03-28T12:00:00.000Z"), fires("2026-03-29T12:00:00.000Z")];
  check("spring clock change: the skipped 02:30 is planned an hour later on the clock, and the next night is back at 02:30",
    spring.join() === "2026-03-28T01:30:00.000Z 2026-03-29T01:30:00.000Z,2026-03-28T01:30:00.000Z 2026-03-30T00:30:00.000Z", spring.join());
  const autumn = [fires("2026-10-24T12:00:00.000Z"), fires("2026-10-25T01:45:00.000Z"), fires("2026-10-25T12:00:00.000Z")];
  check("autumn clock change: the repeated 02:30 is one fire, the first, both before and after it",
    autumn.join() === "2026-10-24T00:30:00.000Z 2026-10-25T00:30:00.000Z,2026-10-25T00:30:00.000Z 2026-10-26T01:30:00.000Z,2026-10-25T00:30:00.000Z 2026-10-26T01:30:00.000Z", autumn.join());
}

// A well-formed expression that can never fire (31 February) is an error with a reason; the job after it is still planned.
{
  const never = "0 9 31 2 *";
  const [bad, good] = planRuns([{ ...daily, name: "never-fires", cron: never }, { ...daily, name: "beside-it" }], store, now, on);
  check("an expression that can never fire is an error that says why, and the job beside it is still planned",
    bad.reason === "error" && /day of month/.test(bad.detail ?? "") && good.reason === "seed", JSON.stringify([bad, good]));
  check("cronError gives the same reason", /day of month/.test(cronError(never, "UTC") ?? ""), String(cronError(never, "UTC")));
}

// Saved schedules keep the fires cron-parser 4 gave them: a value listed twice, and a full range beside the other day field.
{
  const was: Record<string, [prev: string, next: string]> = {
    "0,0 9 * * *": ["2026-06-10T09:00", "2026-06-11T09:00"],
    "0 9 * * 0,7": ["2026-06-07T09:00", "2026-06-14T09:00"],
    "0 9 * * 1,MON": ["2026-06-08T09:00", "2026-06-15T09:00"],
    "*,5 * * * *": ["2026-06-10T11:59", "2026-06-10T12:01"],
    "0 9 */1 * 1": ["2026-06-08T09:00", "2026-06-15T09:00"],
    "0 9 1 * 1-7": ["2026-06-01T09:00", "2026-07-01T09:00"],
  };
  for (const [cron, [prev, next]] of Object.entries(was)) {
    const [p] = planRuns([{ ...daily, name: "as-before", cron, timezone: "UTC" }], store, now, on);
    check(`'${cron}' is accepted and planned as before`, cronError(cron, "UTC") === null && p.cron === cron && p.prevFire === `${prev}:00.000Z` && p.nextFire === `${next}:00.000Z`, JSON.stringify(p));
  }
  check("a step that passes over Sunday keeps it, as before", plannerCron("0 9 * * 2-7/2") === "0 9 * * 0,2,4,6", plannerCron("0 9 * * 2-7/2"));
  check("days listed twice don't become every day", plannerCron("0 9 * * 1-5,1,3,5") === "0 9 * * 1,2,3,4,5", plannerCron("0 9 * * 1-5,1,3,5"));
  // cron-parser 5 alone would plan H at a random time, a new one at every look.
  for (const cron of ["H 9 * * *", "0H 9 * * *", "0 H(8-10) * * *", "0 9 H * *", "0 9 * * H"]) {
    const [bad, good] = planRuns([{ ...daily, name: "random", cron }, { ...daily, name: "beside-it" }], store, now, on);
    check(`'${cron}' is refused and never planned`, cronError(cron, "UTC") !== null && bad.reason === "error" && good.reason === "seed", JSON.stringify([cronError(cron, "UTC"), bad]));
  }
  const asWritten = ["0 9 * * *", "*/15 * * * *", "15 9 * * MON-FRI", "0 9 1,15 JAN,jul *", "0 */6 * * 1-5", "0 9 1 * 0-6", "0 */10 * * * *",
    "61 9 * * *", "0 9 * * MON#1", "0 9 L * *", "0 9 * * FRI-MON", "*/00 9 * * *", "0 9 * *", "@daily"];
  check("an ordinary expression and a wrong one reach cron-parser as written", asWritten.every((e) => plannerCron(e) === e), asWritten.filter((e) => plannerCron(e) !== e).join(" | "));
}

// A run abandoned by a hard kill is still "running" in SQLite. The first job
// delayed b-minute's 09:00 slot until after 09:01, and never reached c-minute.
{
  const minute = { ...daily, name: "b-minute", cron: "* * * * *", timezone: "UTC" };
  const other = { ...minute, name: "c-minute" };
  const scheduledAt = "2026-06-10T09:00:00.000Z";
  const nextSlot = "2026-06-10T09:01:00.000Z";
  const startedAt = "2026-06-10T09:01:05.000Z";
  const abandoned = store.startRun({ jobName: minute.name, trigger: "catchup", startedAt, scheduledAt });
  store.setNextDue(other.name, scheduledAt);
  store.reconcileInterruptedRuns(undefined, true);
  const [sameJob, otherJob] = planRuns([minute, other], store, new Date(startedAt), on);
  check("handover: a delayed interrupted catch-up only handles its original slot",
    store.getRun(abandoned)?.status === "failed" && store.isHandledForPeriod(minute.name, scheduledAt) &&
      sameJob.reason === "catchup" && sameJob.prevFire === nextSlot);
  check("handover: another job still catches up its missed slot",
    otherJob.reason === "catchup" && otherJob.prevFire === nextSlot);
  check("sweep: the delayed attempt does not mask the next slot",
    !sweepShouldFire(store, minute.name, scheduledAt) && sweepShouldFire(store, minute.name, nextSlot));
}

// Moving a daily schedule to weekly must repair its old due date only when the
// new period is actually handled. Otherwise genuine recovery stays observable.
{
  const weekly = { ...daily, name: "weekly-due-repair", cron: "15 9 * * 1", timezone: "Asia/Yerevan" };
  const at = new Date("2026-11-20T06:00:00.000Z");
  const staleDue = "2026-11-18T03:30:00.000Z";
  store.setNextDue(weekly.name, staleDue);
  const done = store.startRun({ jobName: weekly.name, trigger: "manual", startedAt: "2026-11-17T03:30:00.000Z" });
  store.finishRun(done, { status: "success", endedAt: "2026-11-17T03:31:00.000Z" });
  const handled = planRuns([weekly], store, at, on)[0];
  check("weekly plan exposes the next fire without mutating due metadata", handled.reason === "handled" && handled.nextFire === "2026-11-23T05:15:00.000Z" && store.getJobState(weekly.name)?.nextDueAt === staleDue);
  const before = store.recentRuns(weekly.name, 100).length;
  check("handled weekly due metadata is repaired", refreshHandledNextDue(store, handled) && store.getJobState(weekly.name)?.nextDueAt === handled.nextFire);
  check("metadata repair is idempotent and creates no run", !refreshHandledNextDue(store, handled) && store.recentRuns(weekly.name, 100).length === before);
  const missed = { ...weekly, name: "weekly-due-missed" };
  store.setNextDue(missed.name, staleDue);
  const pending = planRuns([missed], store, at, on)[0];
  check("a genuinely missed weekly period keeps its due time and catch-up", pending.reason === "catchup" && !refreshHandledNextDue(store, pending) && store.getJobState(missed.name)?.nextDueAt === staleDue);
  const failed = store.startRun({ jobName: missed.name, trigger: "cron", startedAt: pending.prevFire });
  store.finishRun(failed, { status: "failed" });
  check("a failed period stays visible for restart recovery", !refreshHandledNextDue(store, planRuns([missed], store, at, on)[0]) && store.getJobState(missed.name)?.nextDueAt === staleDue);
}

// What the scheduler's log says about a job file that is not right: the job, the file and the place.
{
  const fixture = join(dir, "scheduler-config-error");
  const code = join(fixture, "code");
  const ws = join(fixture, "workspace");
  const at = join(code, "modules", "test", "jobs", "torn");
  mkdirSync(at, { recursive: true });
  mkdirSync(join(ws, "content"), { recursive: true });
  writeFileSync(join(ws, "dodd.config.yaml"), "{}\n");
  writeFileSync(join(code, "modules", "test", "dodd.module.yaml"), "name: test\n");
  writeFileSync(join(at, "config.yaml"), "name: torn\nnote: made-up: [\n");
  const oldHome = process.env.DODD_HOME;
  const logged = async (describe?: (p: { job: string; message: string }) => { job: string; words: string }) => {
    const file = join(ws, ".dodd", "jobs", "scheduler.log");
    rmSync(file, { force: true });
    process.env.DODD_HOME = ws;
    try {
      await (await startScheduler({ repoRoot: code, dbPath: join(ws, "run-state.db"), cronSchedule: () => ({ stop() {} }), describe })).stop();
    } finally {
      if (oldHome === undefined) delete process.env.DODD_HOME; else process.env.DODD_HOME = oldHome;
    }
    return readFileSync(file, "utf8").split("\n").filter((l) => l.includes("config error"));
  };
  const own = await logged();
  const line = own[0]?.split("config error ")[1] ?? "";
  check("the log has the job, its file and the place", own.length === 1 && line.replace(/column \d+/, "column N") === `[torn]: ${join(at, "config.yaml")}: it is not loaded, see line 2, column N. System > Jobs says why.`, JSON.stringify(own));
  const worded = await logged(({ job }) => ({ job, words: "It is not\n  valid." }));
  check("...in the words of the caller, on one line", worded.length === 1 && worded[0].endsWith(": It is not valid."), JSON.stringify(worded));
}

// The public startup path repairs persisted metadata without executing a job.
{
  const fixture = join(dir, "scheduler-startup");
  const code = join(fixture, "code");
  const ws = join(fixture, "workspace");
  const defDir = join(code, "modules", "test", "jobs", "handled-only");
  mkdirSync(defDir, { recursive: true });
  mkdirSync(join(ws, "content"), { recursive: true });
  writeFileSync(join(ws, "dodd.config.yaml"), "{}\n");
  writeFileSync(join(code, "modules", "test", "dodd.module.yaml"), "name: test\n");
  writeFileSync(join(code, "never-executed.mjs"), 'throw new Error("handled fixture must not execute");\n');
  // A date in another month avoids firing a live timer during this short test.
  const month = (new Date().getUTCMonth() + 1) % 12 + 1;
  const cfg = { name: "handled-only", frequency: "yearly", cron: `15 9 1 ${month} *`, timezone: "Asia/Yerevan", runner: "node", model: "none", exec: { command: "node", args: ["never-executed.mjs"] }, display: { name: "Handled fixture", label: "HF", color: "#111111" }, enabled: true, managedBy: "jobs" };
  writeFileSync(join(defDir, "config.yaml"), JSON.stringify({ ...cfg, type: "cache-writer", outputs: [".dodd/cache/handled-only.json"] }));
  const dbPath = join(ws, "run-state.db");
  const seeded = openRunStore(dbPath);
  seeded.setNextDue(cfg.name, "2020-01-01T00:00:00.000Z");
  const id = seeded.startRun({ jobName: cfg.name, trigger: "manual", startedAt: new Date().toISOString() });
  seeded.finishRun(id, { status: "success" });
  seeded.close();
  const oldHome = process.env.DODD_HOME;
  let handle: Awaited<ReturnType<typeof startScheduler>> | undefined;
  // A lock left by a hard-killed run whose pid now belongs to a process started later.
  const reusedLock = join(ws, ".dodd", "jobs", "jobs.lock");
  mkdirSync(join(ws, ".dodd", "jobs"), { recursive: true });
  const reuser = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 300));
  writeFileSync(reusedLock, JSON.stringify({ pid: reuser.pid, startedAt: new Date(Date.now() - 5 * 60_000).toISOString(), label: "handled-only" }));
  // Record the zone of each registration, and keep the 30 s schedule check to call it by hand.
  const zones: (string | undefined)[] = [];
  let syncSchedules: (() => void) | undefined;
  const realInterval = globalThis.setInterval;
  globalThis.setInterval = ((fn: () => void, ms?: number) => {
    if (ms === SCHEDULE_SYNC_MS) syncSchedules = fn;
    return realInterval(fn, ms);
  }) as typeof setInterval;
  try {
    process.env.DODD_HOME = ws;
    handle = await startScheduler({ repoRoot: code, dbPath, cronSchedule: (_expr, _fn, opts) => (zones.push(opts.timezone), { stop() {} }) });
    check("scheduler boot clears a run lock whose pid was reused by a later process", handle.svc.lockPath === reusedLock && !existsSync(reusedLock), `${handle.svc.lockPath === reusedLock} ${existsSync(reusedLock)}`);
    const actualCfg = handle.svc.jobs[0];
    check("actual scheduler startup refreshes a handled job's stale due metadata", handle.svc.errors.length === 0 && handle.svc.jobs.length === 1 && handle.svc.store.getJobState(cfg.name)?.nextDueAt === nextFireIso(actualCfg));
    check("actual startup creates no run when repairing due metadata", handle.svc.store.recentRuns(cfg.name, 100).length === 1);
    writeFileSync(join(ws, "dodd.config.yaml"), `jobs:\n  ${cfg.name}:\n    timezone: Europe/London\n`);
    syncSchedules?.();
    syncSchedules?.();
    check("a running scheduler registers a job again, once, when only its zone changed", JSON.stringify(zones) === '["Asia/Yerevan","Europe/London"]', JSON.stringify(zones));
    check("...and starts no run for it", handle.svc.store.recentRuns(cfg.name, 100).filter((r) => r.status !== "skipped").length === 1);

    // A page opens its own service later than the scheduler, after an edit: it has read the new definition, the scheduler hasn't.
    const define = (extra: object) => writeFileSync(join(defDir, "config.yaml"), JSON.stringify({ ...cfg, type: "cache-writer", outputs: [".dodd/cache/handled-only.json"], ...extra }));
    const page = () => ({ workspaceRoot: ws, jobs: discoverJobDefinitions(code, ws).jobs });
    const why = (svc: ReturnType<typeof page>) => restartReason(svc, page().jobs[0]);
    check("a definition that is as it was at the start needs no restart, also after a new zone in the settings", why(page()) === null, String(why(page())));
    define({ timeoutMin: 7 });
    check("a definition edited since the scheduler started needs one, also when the page read it afterwards", why(page()) === "changed", String(why(page())));
    check("...the scheduler of another workspace doesn't count", restartReason({ ...page(), workspaceRoot: `${ws}-other` }, page().jobs[0]) === null);
    check("a definition that wasn't there at the start is an added one", restartReason({ workspaceRoot: `${ws}-other`, jobs: [] }, page().jobs[0]) === "added");
    const early = page();
    define({});
    check("an edit that was taken back needs none, also when the page read it in between", why(early) === null, String(why(early)));
    define({ timeoutMin: 7 });
    await handle.stop();
    check("a scheduler that stopped isn't asked any more", why(page()) === null, String(why(page())));
  } finally {
    globalThis.setInterval = realInterval;
    reuser.kill("SIGKILL");
    await handle?.stop();
    if (oldHome === undefined) delete process.env.DODD_HOME; else process.env.DODD_HOME = oldHome;
  }
}

// An update from a core that listed the jobs for maintainers everywhere: the workspace that runs them goes on, the one that never did no longer
// sees them. The real definitions, in a code folder with scripts that only write down what they were given.
{
  const fixture = join(dir, "maintainer-jobs");
  const code = join(fixture, "code");
  const jobsDir = join(code, "modules", "updates", "jobs");
  const names = ["council-queue-reporter", "scratch-sweep"];
  mkdirSync(join(code, "ops", "scripts"), { recursive: true });
  cpSync(join(repoRoot, "modules", "updates"), join(code, "modules", "updates"), { recursive: true });
  for (const name of names) writeFileSync(join(code, "ops", "scripts", `${name}.mjs`),
    'import fs from "node:fs";\nfs.appendFileSync(process.env.DODD_WORKSPACE_ROOT + "/ran.jsonl", JSON.stringify({ job: process.env.DODD_JOB_NAME, args: process.argv.slice(2), config: JSON.parse(process.env.DODD_MODULE_CONFIG) }) + "\\n");\n');
  // The council's settings as the module listed them before.
  const councilList = `config:
  councilRepo: {description: "Made up"}
  councilAppId: {description: "Made up"}
  councilAppBotId: {description: "Made up"}
  councilAuthorAppId: {description: "Made up"}
  councilAppBot: {description: "Made up"}
  councilSmallChanges: {description: "Made up", default: false}
  councilAppTokenCommand: {description: "Made up", default: []}
`;
  /** The definitions of the core after the update, or those before it: without `audience`, and with the council's settings in the module's file. */
  const useCore = (updated: boolean) => {
    const manifest = readFileSync(join(repoRoot, "modules", "updates", "dodd.module.yaml"), "utf8");
    writeFileSync(join(code, "modules", "updates", "dodd.module.yaml"), updated ? manifest : `${manifest.trimEnd()}\n${councilList}`);
    for (const name of names) {
      const text = readFileSync(join(repoRoot, "modules", "updates", "jobs", name, "config.yaml"), "utf8");
      writeFileSync(join(jobsDir, name, "config.yaml"), updated ? text : text.replace(/^audience:.*$/m, ""));
    }
  };
  const council = { councilRepo: "example/repo", councilAppId: "11", councilAppBotId: "22", councilAppBot: "example[bot]", councilAppTokenCommand: ["node", "token.mjs"], councilSmallChanges: true };
  const oldHome = process.env.DODD_HOME;
  const inWorkspace = async <T>(ws: string, fn: () => Promise<T>): Promise<T> => {
    process.env.DODD_HOME = ws;
    try {
      return await fn();
    } finally {
      if (oldHome === undefined) delete process.env.DODD_HOME; else process.env.DODD_HOME = oldHome;
    }
  };
  /** Starts the scheduler, lets each registered job of `names` fire once at `at`, and says what was registered and what stands in the history. */
  const session = (ws: string, at: Date) => inWorkspace(ws, async () => {
    const registered: { expr: string; timezone?: string; fire: (c: { date: Date }) => void }[] = [];
    const handle = await startScheduler({ repoRoot: code, dbPath: join(ws, "run-state.db"), cronSchedule: (expr, fire, opts) => (registered.push({ expr, timezone: opts.timezone, fire }), { stop() {} }) });
    try {
      const { svc } = handle;
      const every = (expr: string) => registered.filter((r) => r.expr === expr);
      for (const r of [...every("*/1 * * * *"), ...every("40 4 * * *")]) r.fire({ date: at });
      const on = names.filter((n) => isJobEnabled(svc, svc.jobs.find((j) => j.name === n)!));
      const until = Date.now() + 30_000;
      const runs = (n: string) => svc.store.recentRuns(n, 50).filter((r) => r.scheduledAt === at.toISOString() && r.status !== "running");
      while (on.some((n) => !runs(n).length) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
      return {
        schedules: [every("*/1 * * * *").map((r) => r.timezone).join(), every("40 4 * * *").map((r) => r.timezone).join()],
        fired: names.map((n) => runs(n).map((r) => r.status).join()),
        history: names.map((n) => svc.store.recentRuns(n, 50).filter((r) => r.status === "success").length),
        listed: listJobsWithState(listedJobs(svc)).filter((j) => names.includes(j.name)).map((j) => `${j.name}:${j.enabled}:${j.recent.filter((r) => r.status === "success").length > 0}`),
        declared: Object.keys(svc.modules.find((m) => m.name === "updates")?.manifest?.config ?? {}).length,
        known: svc.jobs.filter((j) => names.includes(j.name)).length,
      };
    } finally {
      await handle.stop();
    }
  });
  const workspace = (name: string, config: object) => {
    const ws = join(fixture, name);
    mkdirSync(join(ws, "content"), { recursive: true });
    writeFileSync(join(ws, "dodd.config.yaml"), JSON.stringify(config));
    return ws;
  };
  const ran = (ws: string) => (existsSync(join(ws, "ran.jsonl")) ? readFileSync(join(ws, "ran.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);

  const keeps = workspace("maintainer", { jobs: { "council-queue-reporter": { enabled: true }, "scratch-sweep": { enabled: true } }, modules: { updates: { config: council } } });
  const settings = readFileSync(join(keeps, "dodd.config.yaml"), "utf8");
  // Fires in the future, so that no boot plan of this test has already handled them.
  const [first, second] = [60_000, 120_000].map((ms) => new Date(Math.ceil(Date.now() / 60_000) * 60_000 + ms));
  useCore(false);
  const before = await session(keeps, first);
  const ranBefore = ran(keeps).length;
  useCore(true);
  const after = await session(keeps, second);
  check("the module's file lists the council's settings before the update and none after it", before.declared === 7 && after.declared === 0, `${before.declared} ${after.declared}`);
  check("before the update a maintainer's workspace runs both jobs", before.schedules.join() === "UTC,UTC" && before.fired.join() === "success,success", JSON.stringify(before));
  check("after it, with nothing else done, the scheduler registers both on the same schedule and runs them", after.schedules.join() === "UTC,UTC" && after.fired.join() === "success,success", JSON.stringify(after));
  check("...under the same names, so the history goes on", after.history.every((n, i) => n > before.history[i]), JSON.stringify([before.history, after.history]));
  check("...and both are listed, on, with their runs", after.listed.join() === "council-queue-reporter:true:true,scratch-sweep:true:true", after.listed.join());
  const given = (all: { job: string; args: string[]; config: Record<string, unknown> }[], job: string) => all.filter((r) => r.job === job);
  const [earlier, later] = [ran(keeps).slice(0, ranBefore), ran(keeps).slice(ranBefore)];
  const settled = (all: typeof later) => [...new Set(given(all, names[0]).map((r) => JSON.stringify(Object.entries(r.config).sort())))].join();
  check("...with the same settings as before it", settled(earlier) !== "" && settled(earlier) === settled(later), `${settled(earlier)} / ${settled(later)}`);
  check("...the council's job still gets its settings from modules.updates.config", given(later, names[0]).length > 0 && given(later, names[0]).every((r) => Object.entries(council).every(([k, v]) => JSON.stringify(r.config[k]) === JSON.stringify(v))), JSON.stringify(later));
  check("...and the sweep its --apply", given(later, names[1]).length > 0 && given(later, names[1]).every((r) => r.args.join() === "--apply"));
  check("the update writes nothing into dodd.config.yaml", readFileSync(join(keeps, "dodd.config.yaml"), "utf8") === settings);

  const fresh = workspace("new", {});
  const normal = await session(fresh, second);
  check("a new workspace lists neither job and runs neither", normal.listed.length === 0 && normal.history.join() === "0,0" && ran(fresh).length === 0, JSON.stringify(normal));
  check("...but the scheduler knows and schedules them, so switching one on needs no restart", normal.known === 2 && normal.schedules.join() === "UTC,UTC", JSON.stringify(normal));
  const cli = (...args: string[]) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", join(import.meta.dirname, "cli.ts"), ...args], { cwd: join(import.meta.dirname, ".."), env: { ...process.env, DODD_HOME: fresh }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
    return `${r.stdout}${r.stderr}`;
  };
  const shown = () => ["list", "plan"].map((c) => names.filter((n) => cli(c).includes(n)).join()).join(" / ");
  check("jobs list and jobs plan leave them out", shown() === " / ", shown());
  cli("enable", names[1]);
  check("...until one is switched on by its name", shown() === "scratch-sweep / scratch-sweep", shown());
  cli("disable", names[1]);
  check("...and it stays there when it is switched off again", shown() === "scratch-sweep / scratch-sweep", shown());
}

// The validator's answer is the scheduler's: a job gets the warning when it is on, Dodd's to start, and not registered.
{
  const fixture = join(dir, "never-starts");
  const code = join(fixture, "code"); // no jobs of its own
  const ws = join(fixture, "workspace");
  mkdirSync(join(ws, "content"), { recursive: true });
  const define = (name: string, extra: Record<string, unknown>) => {
    const at = join(ws, "mods", "test", "jobs", name);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "config.yaml"), JSON.stringify({ name, display: daily.display, frequency: "daily", time: "10:00", timezone: "Europe/London", runner: "node", model: "none", exec: { command: "node", args: ["job.mjs"], base: "job" }, managedBy: "jobs", type: "cache-writer", outputs: [`.dodd/cache/${name}.json`], ...extra }));
    writeFileSync(join(at, "job.mjs"), "\n");
  };
  const good: Record<string, Record<string, unknown>> = {
    hourly: { frequency: "hourly", time: ":15" }, weekly: { frequency: "weekly", day_of_week: "Friday" }, "monthly-cron": { frequency: "monthly", time: undefined, cron: "30 9 1 * *" },
    names: { cron: "0 9 * jan,JUL mon-fri" }, steps: { cron: "0-30/10 8-18/2 * * 1-5" }, twice: { cron: "0 9,9 * * *" }, "six-fields": { cron: "30 0 9 * * *" },
    "old-zone": { timezone: "Asia/Calcutta" }, "lower-zone": { timezone: "europe/london" }, "lord-howe": { timezone: "Australia/Lord_Howe" }, chatham: { timezone: "Pacific/Chatham" },
    "repaired-cron": { frequency: "monthly" }, "repaired-zone": { timezone: "Europe/Londn" },
  };
  const bad: Record<string, [Record<string, unknown>, RegExp]> = {
    "wrong-zone": [{ timezone: "Europe/Londn" }, /unknown time zone 'Europe\/Londn'/],
    "no-cron": [{ frequency: "monthly", time: undefined }, /cannot derive cron .*set an explicit cron:/],
    "no-day": [{ frequency: "weekly" }, /needs a valid day_of_week/],
    "wrong-cron": [{ cron: "0 24 * * *" }, /not a valid cron expression: '0 24 \* \* \*'/],
    "broken-here": [{}, /not a valid cron expression/],
    "switched-on": [{ timezone: "Mars/Base", enabled: false }, /unknown time zone 'Mars\/Base'/],
  };
  for (const [name, extra] of [...Object.entries(good), ...Object.entries(bad).map(([n, [e]]) => [n, e] as const)]) define(name, extra);
  define("off", { timezone: "Europe/Londn", enabled: false });
  define("elsewhere", { frequency: "whenever", managedBy: "external" });
  define("refused", { timezone: undefined });
  writeFileSync(join(ws, "mods", "test", "dodd.module.yaml"), "name: test\n");
  writeFileSync(join(ws, "dodd.config.yaml"), `moduleRoots: [mods]\njobs:\n  repaired-cron: { cron: "0 9 1 * *" }\n  repaired-zone: { timezone: Europe/London }\n  broken-here: { cron: "0 25 * * *" }\n  switched-on: { enabled: true }\n`);
  const oldHome = process.env.DODD_HOME;
  const registered: string[] = [];
  let handle: Awaited<ReturnType<typeof startScheduler>> | undefined;
  try {
    process.env.DODD_HOME = ws;
    handle = await startScheduler({ repoRoot: code, dbPath: join(ws, "never.db"), cronSchedule: (expr, _fn, opts) => (registered.push(`${expr} ${opts.timezone}`), { stop() {} }) });
    const said = Object.fromEntries(handle.svc.jobs.map((cfg) => [cfg.name, neverStarts({ workspaceRoot: ws }, cfg)]));
    const narration = readFileSync(join(ws, ".dodd", "jobs", "scheduler.log"), "utf8");
    for (const name of Object.keys(good)) check(`schedule ${name}: the scheduler registers it, so there is no warning`, narration.includes(`scheduled ${name}: `) && said[name] === null, String(said[name]));
    for (const [name, [, reason]] of Object.entries(bad)) check(`schedule ${name}: the scheduler leaves it out, and the warning names it and says why`, !narration.includes(`scheduled ${name}: `) && Boolean(said[name]?.startsWith(`[${name}] does not start by itself: `)) && reason.test(said[name]!), String(said[name]));
    check("a job that is off, or that another scheduler starts, gets no warning", said.off === null && said.elsewhere === null, JSON.stringify([said.off, said.elsewhere]));
    check("...and only the good ones were registered", registered.length === Object.keys(good).length, registered.join(" | "));

    // cron-parser finds no next time in Lord Howe for some hours before its clocks go back. The job still runs.
    const howe = handle.svc.jobs.find((cfg) => cfg.name === "lord-howe")!;
    let planner = "";
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-04-03T00:00:00Z") });
    try {
      try { nextFireIso(howe); } catch (e) { planner = (e as Error).message; }
      check("the hours in which the planner finds no next time are no reason for a warning", planner !== "" && neverStarts({ workspaceRoot: ws }, howe) === null, planner);
    } finally {
      mock.timers.reset();
    }
  } finally {
    await handle?.stop();
    if (oldHome === undefined) delete process.env.DODD_HOME; else process.env.DODD_HOME = oldHome;
  }

  const cli = (...args: string[]) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", join(import.meta.dirname, "cli.ts"), ...args], { cwd: join(import.meta.dirname, ".."), env: { ...process.env, DODD_HOME: ws, DODD_CLAUDE_BIN: join(ws, "no-claude") }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
    return { status: r.status, out: r.stdout, err: r.stderr };
  };
  for (const cmd of ["trigger", "enable"]) {
    const refused = cli(cmd, "refused");
    check(`jobs ${cmd} on a refused definition says why`, refused.status === 2 && refused.err.includes("[refused] Invalid job config") && refused.err.includes("timezone: ") && !refused.err.includes("unknown job"), refused.err);
  }
  check("jobs trigger still says when no job has the name", cli("trigger", "nobody").err.trim() === "unknown job: nobody");
  const lost = join(ws, "mods", "newer");
  mkdirSync(join(lost, "jobs", "lost"), { recursive: true });
  writeFileSync(join(lost, "jobs", "lost", "config.yaml"), "name: lost\n");
  writeFileSync(join(lost, "dodd.module.yaml"), "name: newer\nrequires: { core: '>=99.0.0' }\n");
  const inModule = cli("trigger", "lost");
  check("jobs trigger on a job of a refused module says why the module is refused", inModule.status === 2 && inModule.err.includes("[module:newer] module 'newer' needs core >=99.0.0"), inModule.err);
  const zone = cli("trigger", "wrong-zone");
  check("jobs trigger names a wrong zone in one line and runs nothing", zone.status === 2 && zone.err.trim() === "wrong-zone: not run, unknown time zone 'Europe/Londn'" && zone.out === "", zone.err);
  const byHand = cli("trigger", "no-cron");
  check("a job without a usable schedule still runs by hand", byHand.status === 0 && /no-cron: success/.test(byHand.out), byHand.out + byHand.err);
  const on = cli("enable", "off");
  check("jobs enable switches the job on and warns that it does not start by itself", on.status === 0 && /off: enabled=true/.test(on.out) && /^warning: \[off\] does not start by itself: unknown time zone 'Europe\/Londn'/m.test(on.err), on.out + on.err);
  const feed = join(ws, "packs", "acme-feed");
  mkdirSync(join(feed, "modules", "acme-feed", "jobs", "acme-sync"), { recursive: true });
  writeFileSync(join(feed, "dodd.pack.yaml"), "schema: dodd.pack/1\nid: acme-feed\nversion: 1.0.0\npackApi: 1\nhost: { core: '>=99.0.0 <100.0.0' }\ncontributions:\n  - { id: acme-sync, type: job, entry: modules/acme-feed/jobs/acme-sync/config.yaml }\n");
  writeFileSync(join(feed, "package.json"), '{"name":"acme-feed","version":"1.0.0"}\n');
  writeFileSync(join(feed, "modules", "acme-feed", "dodd.module.yaml"), "name: acme-feed\n");
  writeFileSync(join(feed, "modules", "acme-feed", "jobs", "acme-sync", "config.yaml"), "name: acme-sync\n");
  writeFileSync(join(ws, "dodd.config.yaml"), "moduleRoots: [mods, packs/acme-feed/modules]\n");
  const inPack = cli("trigger", "acme-sync");
  check("jobs trigger names the pack that is not loaded", inPack.status === 2 && inPack.err.startsWith("unknown job: acme-sync. Packs that are not loaded: ") && inPack.err.includes("acme-feed"), inPack.err);
  writeFileSync(join(ws, "dodd.config.yaml"), "moduleRoots: [mods]\njob: {}\n");
  for (const [name, why] of [["dodd-improve-weekly", "no agent job starts"], ["acme-sync", "the jobs of the packs are not known"]]) {
    const held = cli("trigger", name);
    check(`with settings that can't be used, jobs trigger ${name} names the file and the key in one line, and runs nothing`, held.status === 2 && held.out === "" && held.err.trim() === `${name}: not run. dodd.config.yaml can't be used, so ${why}: "job" is no setting that this core knows.`, held.out + held.err);
  }
  rmSync(join(ws, "dodd.config.yaml"));
  mkdirSync(join(ws, "dodd.config.yaml")); // a file that can't be opened, on every system
  const shut = cli("trigger", "dodd-improve-weekly");
  check("with settings that can't be opened, jobs trigger names no path", shut.status === 2 && shut.err.trim() === "dodd-improve-weekly: not run. dodd.config.yaml can't be used, so no agent job starts: the system says EISDIR", shut.err);
  rmSync(join(ws, "dodd.config.yaml"), { recursive: true });
  writeFileSync(join(ws, "dodd.config.yaml"), "moduleRoots: [mods]\njob: {}\n");
  const unread = cli("enable", "off");
  check("with settings that can't be used, jobs enable names them, since they name the folders of packs", unread.status === 2 && unread.err.startsWith("unknown job: off. The jobs of packs are missing") && unread.err.includes("dodd.config.yaml") && unread.err.includes("job"), unread.err);
}

// A zone Dodd doesn't know takes only its own job off the schedule. cron-parser accepts UTC+4, so the planner has to ask.
{
  const fixture = join(dir, "unknown-zone");
  const code = join(fixture, "code");
  const ws = join(fixture, "workspace");
  mkdirSync(join(ws, "content"), { recursive: true });
  const define = (name: string, extra: Record<string, unknown>) => {
    const at = join(code, "modules", "test", "jobs", name);
    mkdirSync(at, { recursive: true });
    const cfg = { ...daily, name, timezone: "UTC", runner: "node", model: "none", exec: { command: "node", args: ["job.mjs"] }, enabled: true, managedBy: "jobs", type: "cache-writer", outputs: [`.dodd/cache/${name}.json`], ...extra };
    writeFileSync(join(at, "config.yaml"), JSON.stringify(cfg));
    return cfg as unknown as JobConfig;
  };
  const jobs = [define("zone-daily", { cron: "0 9 * * *" }), define("zone-biweekly", { cron: "0 9 * * 1", runIsoWeeks: "even" }), define("zone-fine", { cron: "0 9 * * *" })];
  writeFileSync(join(code, "modules", "test", "dodd.module.yaml"), "name: test\n");
  writeFileSync(join(code, "job.mjs"), "\n");
  const oldHome = process.env.DODD_HOME;
  for (const zone of ["UTC+4", "local"]) {
    const dbPath = join(ws, `${zone}.db`);
    const st = openRunStore(dbPath);
    for (const cfg of jobs) st.setNextDue(cfg.name, "2026-01-01T09:00:00.000Z"); // seen before, so a passed fire is a catch-up
    const moved = jobs.map((cfg) => (cfg.name === "zone-fine" ? cfg : { ...cfg, timezone: zone }));
    let planned: ReturnType<typeof planRuns> | string;
    try { planned = planRuns(moved, st, new Date(), on); } catch (e) { planned = (e as Error).message; }
    check(`zone ${zone}: a daily and a biweekly job are errors that name it, and the job beside them is still planned`, typeof planned !== "string" && planned.map((p) => p.reason).join() === "error,error,catchup" && planned.slice(0, 2).every((p) => p.detail?.includes(zone) && !p.prevFire), JSON.stringify(planned));
    st.recordSkip({ jobName: "zone-fine", trigger: "manual", reason: "test" });
    st.close();
    writeFileSync(join(ws, "dodd.config.yaml"), `jobs:\n  zone-daily:\n    timezone: ${zone}\n  zone-biweekly:\n    timezone: ${zone}\n`);
    let registered = 0;
    let runs = -1;
    let failure = "";
    let handle: Awaited<ReturnType<typeof startScheduler>> | undefined;
    try {
      process.env.DODD_HOME = ws;
      handle = await startScheduler({ repoRoot: code, dbPath, cronSchedule: () => (registered++, { stop() {} }) });
      runs = jobs.reduce((n, cfg) => n + handle!.svc.store.recentRuns(cfg.name, 10).filter((r) => r.status !== "skipped").length, 0);
      const row = listJobsWithState(handle.svc).find((r) => r.name === "zone-biweekly");
      check(`zone ${zone}: the job's row says why`, Boolean(row?.scheduleError?.includes(zone)), String(row?.scheduleError));
    } catch (e) {
      failure = (e as Error).message;
    } finally {
      await handle?.stop();
      if (oldHome === undefined) delete process.env.DODD_HOME; else process.env.DODD_HOME = oldHome;
    }
    check(`zone ${zone}: the scheduler starts, registers only the other job and runs nothing`, !failure && registered === 1 && runs === 0, JSON.stringify({ failure, registered, runs }));
  }

  // The zone is saved while the start catches up another job: that job's script writes it, so the plan is already made.
  const config = join(ws, "dodd.config.yaml");
  writeFileSync(join(code, "job.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(config)}, "jobs:\\n  zone-biweekly:\\n    timezone: UTC+4\\n  zone-daily:\\n    timezone: UTC+4\\n");\n`);
  define("a-first", { cron: "0 9 * * *" });
  writeFileSync(config, "jobs: {}\n");
  const dbPath = join(ws, "during.db");
  const st = openRunStore(dbPath);
  for (const name of ["a-first", ...jobs.map((cfg) => cfg.name)]) st.setNextDue(name, "2026-01-01T09:00:00.000Z");
  st.close();
  let handle: Awaited<ReturnType<typeof startScheduler>> | undefined;
  let failure = "";
  const ran = (name: string) => handle?.svc.store.recentRuns(name, 10).filter((r) => r.status !== "skipped").length;
  try {
    process.env.DODD_HOME = ws;
    handle = await startScheduler({ repoRoot: code, dbPath, cronSchedule: () => ({ stop() {} }) });
    // The definition's own schedule or zone is wrong here, not one the workspace set.
    const svc = handle.svc;
    const withOwn = (extra: Partial<JobConfig>) => ({ ...svc, jobs: svc.jobs.map((cfg) => (cfg.name === "zone-fine" ? { ...cfg, ...extra } : cfg)) });
    const rowOf = (from: typeof svc) => listJobsWithState(from).find((r) => r.name === "zone-fine");
    const own = withOwn({ timezone: "local" });
    const row = () => rowOf(own);
    check("a wrong zone in the job's own definition is reported on its row", Boolean(row()?.scheduleError?.includes("local")), String(row()?.scheduleError));
    own.store.setNextDue("zone-fine", new Date(Date.now() + 3_600_000).toISOString());
    check("a job off its schedule promises no next run", row()?.nextDueAt === null, String(row()?.nextDueAt));
    const later = new Date(Date.now() + 3_600_000).toISOString();
    svc.store.setNextDue("zone-fine", later);
    const six = rowOf(withOwn({ cron: "0 */10 * * * *" }));
    check("a definition's schedule that the scheduler accepts, such as six fields, gets no reason and keeps its next run", six?.scheduleError === null && six.nextDueAt === later, JSON.stringify([six?.scheduleError, six?.nextDueAt]));
    const none = rowOf(withOwn({ cron: undefined, frequency: "sometimes" }));
    check("a definition with no usable schedule says why", Boolean(none?.scheduleError?.includes("cannot derive cron")), String(none?.scheduleError));
    own.store.setNextDue("zone-fine", "2026-01-01T09:00:00.000Z");
    check("...but a due time that has passed stays on the row", row()?.nextDueAt === "2026-01-01T09:00:00.000Z", String(row()?.nextDueAt));
  } catch (e) {
    failure = (e as Error).message;
  }
  check("a zone saved while the start catches up another job doesn't stop the start, and the later jobs still run",
    !failure && ran("a-first") === 1 && ran("zone-biweekly") === 0 && ran("zone-daily") === 0 && ran("zone-fine") === 1,
    JSON.stringify({ failure, runs: ["a-first", "zone-biweekly", "zone-daily", "zone-fine"].map(ran) }));
  await handle?.stop();

  // The run lock is held elsewhere: the job is tried at each sweep, and the log says once that it waits.
  define("waits", { cron: "0 0 1 1 *" });
  writeFileSync(join(code, "job.mjs"), "\n");
  const waits = openRunStore(join(ws, "waits.db"));
  waits.setNextDue("waits", "2026-01-01T00:00:00.000Z");
  waits.close();
  let sweep = () => {};
  const realInterval = globalThis.setInterval;
  globalThis.setInterval = ((fn: () => void, ms?: number) => {
    if (ms === SWEEP_INTERVAL_MS) sweep = fn;
    return realInterval(fn, ms);
  }) as typeof setInterval;
  const lock = join(ws, ".dodd", "jobs", "jobs.lock"), narration = join(ws, ".dodd", "jobs", "scheduler.log");
  acquireLock(lock, "held-by-test");
  try {
    handle = await startScheduler({ repoRoot: code, dbPath: join(ws, "waits.db"), cronSchedule: () => ({ stop() {} }) });
    const lines = () => readFileSync(narration, "utf8").split("\n").filter((l) => /\bwaits\b/.test(l) && !l.includes("scheduled waits"));
    const next = async () => { sweep(); await new Promise((r) => setTimeout(r, 50)); };
    for (let i = 0; i < 3; i++) await next();
    const said = lines();
    check("a job that waits for the run lock is logged once, not at each try", said.length === 2 && said[1].includes("waits: busy"), said.join(" | "));
    releaseLock(lock);
    await next();
    for (let i = 0; i < 100 && !lines().some((l) => l.includes("waits: success")); i++) await new Promise((r) => setTimeout(r, 50));
    check("...and runs once the lock is free", ran("waits") === 2 && lines().some((l) => l.includes("waits: success")), lines().join(" | "));
  } finally {
    globalThis.setInterval = realInterval;
    releaseLock(lock);
    await handle?.stop();
  }
  if (oldHome === undefined) delete process.env.DODD_HOME; else process.env.DODD_HOME = oldHome;
}

// --- 2a. backfill: cost and denials are read back out of a claude run log ---
{
  const env = JSON.stringify({ is_error: false, total_cost_usd: 1.5, usage: { input_tokens: 1, output_tokens: 2 }, permission_denials: [{ tool_name: "Bash" }], session_id: "sess-1" });
  const log = `$ claude -p x\n\n--- stdout ---\n${env}\n--- stderr ---\nsome warning\n`;
  const u = usageFromClaudeLog(log);
  check("backfill reads cost from a run log", u?.costUsd === 1.5, JSON.stringify(u));
  check("backfill reads denied tools from a run log", JSON.stringify(u?.deniedTools) === '["Bash"]');
  check("backfill reads the claude session id from a run log", u?.sessionId === "sess-1");
  check("backfill leaves a log with no envelope alone", usageFromClaudeLog("$ claude\n\n--- stdout ---\nkilled\n--- stderr ---\n") === null);
}

// --- 2a'. late: past next fire + grace with no run started for it ---
{
  const due = "2026-10-01T10:00:00.000Z";
  const at = (min: number) => new Date(Date.parse(due) + min * 60_000);
  const job = { managedBy: "jobs", enabled: true, nextDueAt: due, graceMin: 30, lastRun: { startedAt: "2026-09-30T10:00:00.000Z" } };
  check("not late inside the grace window", isLate(job, at(29)) === false);
  check("late past the grace with no run for this fire", isLate(job, at(31)) === true);
  check("not late when a run for this fire has started", isLate({ ...job, lastRun: { startedAt: "2026-10-01T10:02:00.000Z" } }, at(90)) === false);
  check("a switched-off job is never late", isLate({ ...job, enabled: false }, at(600)) === false);
  check("a job another scheduler owns is never late", isLate({ ...job, managedBy: "other" }, at(600)) === false);
  check("a never-run job past its first fire is late", isLate({ ...job, lastRun: null }, at(31)) === true);
}

// --- 2b. the periodic sweep is strictly narrower than boot catch-up ---
//
// planRuns says "catchup" for a period that is not HANDLED, and handled means a
// success or a skip. At boot that correctly retries a failed run. On a one-minute
// timer it would retry it every minute forever, which on a runner: claude
// job is money in a loop. So the sweep asks "was there ANY run for this period",
// and these three cases are the whole difference.
//
// A separate store per case: the states are mutually exclusive and sharing one
// would just encode ordering.
{
  const sdir = mkdtempSync(join(tmpdir(), "dodd-sweep-"));
  const sstore = openRunStore(join(sdir, "rs.db"));

  // (a) NO run at all for the period -> fire. This is the inbox-digest case:
  //     the fire never happened and nothing will recover it but a sweep.
  check("sweep fires when the period has no run at all", sweepShouldFire(sstore, "daily-briefing", prevFire) === true);

  // (b) a FAILED run this period -> do NOT fire. planRuns still calls this
  //     "catchup" (failed is not handled); the sweep must disagree, or a broken
  //     job retries on every tick.
  const failed = sstore.startRun({ jobName: "daily-briefing", trigger: "cron", startedAt: prevFire });
  sstore.finishRun(failed, { status: "failed", exitCode: 1 });
  check("sweep does NOT fire when this period already failed (no retry storm)", sweepShouldFire(sstore, "daily-briefing", prevFire) === false);

  // (c) a RUNNING run this period -> do NOT fire. Re-firing would duplicate a
  //     run that is still in progress.
  sstore.startRun({ jobName: "other-job", trigger: "cron", startedAt: prevFire });
  check("sweep does NOT fire while a run for this period is still running", sweepShouldFire(sstore, "other-job", prevFire) === false);

  // (d) the last run predates this period -> fire. Guards against a stale row
  //     from an earlier period being mistaken for an attempt at this one.
  sstore.startRun({ jobName: "old-job", trigger: "cron", startedAt: "2026-06-01T09:00:00.000Z" });
  check("sweep fires when the only run predates this period", sweepShouldFire(sstore, "old-job", prevFire) === true);

  // (e) this job's own scheduled run went on over the time -> do NOT fire: a job slower than its interval would run without a pause.
  const slot = Date.parse(prevFire), min = (n: number) => new Date(slot + n * 60_000).toISOString();
  const over = (jobName: string, from: number, to: number, trigger: "cron" | "manual" = "cron", error?: string) => {
    const id = sstore.startRun({ jobName, trigger, startedAt: min(from), ...(trigger === "cron" ? { scheduledAt: min(-5) } : {}) });
    sstore.finishRun(id, { status: error ? "failed" : "success", endedAt: min(to), error });
    return sweepShouldFire(sstore, jobName, prevFire);
  };
  check("sweep does NOT make up a time that passed while the job's own scheduled run went on", over("slow", -5, 2) === false && over("slow-fails", -5, 2, "cron", "exit 1") === false);
  check("...but the next time, and one that no run of it covers", sweepShouldFire(sstore, "slow", min(5)) && over("quick", -5, -4));
  check("...and one that passed during a Run now, or after its run was killed", over("by-hand", -5, 2, "manual") && over("killed", -5, 2, "cron", "interrupted: no finishRun (likely crash/reboot)"));
  sstore.recordBusyRefusal({ jobName: "waits-for-another", trigger: "cron", scheduledAt: prevFire, at: min(0) });
  check("a daily job that waited for another job is still made up", over("waits-for-another", -24 * 60, -24 * 60 + 5));

  // The start of Dodd keeps the same promise. A failed run still gets its one more try there.
  const start = (jobName: string, at: number) =>
    planRuns([{ ...byName("daily-briefing"), name: jobName, cron: "*/5 * * * *", timezone: "UTC" }], sstore, new Date(at), () => true)[0].reason;
  check("a start after a slow run does not make up a time that passed during it", start("slow", slot + 3 * 60_000) === "handled", start("slow", slot + 3 * 60_000));
  check("...but makes up the next one, and tries a slow run that failed once more",
    start("slow", slot + 6 * 60_000) === "catchup" && start("slow-fails", slot + 3 * 60_000) === "catchup");
  check("...and makes up a time that passed during a Run now, or after a killed run",
    start("by-hand", slot + 3 * 60_000) === "catchup" && start("killed", slot + 3 * 60_000) === "catchup");

  over("slow-then-by-hand", -5, 2);
  over("slow-then-by-hand", 2, 2.5, "manual", "exit 1");
  check("...and leaves it out too when a Run now failed after the slow run", start("slow-then-by-hand", slot + 3 * 60_000) === "handled");
  over("waited", 1, 2);
  check("...but makes up one that passed before the run began", start("waited", slot + 3 * 60_000) === "catchup");

  sstore.close();
  rmSync(sdir, { recursive: true, force: true });
}

// --- 3. executeJob with an injected fake runner (no tokens) ---
const logDir = join(dir, "logs");
const lockPath = join(dir, "jobs.lock");
const fakeOk: JobRunner = async () => ({
  status: "success", exitCode: 0, durationMs: 5, logPath: join(logDir, "fake.log"),
  timedOut: false, isError: false, tokensEstimate: 10, costUsd: 0.01, permissionDenials: [], degraded: false,
} satisfies RunResult);
const fakeDegraded: JobRunner = async () => ({
  status: "success", exitCode: 0, durationMs: 7, logPath: join(logDir, "fake.log"),
  timedOut: false, isError: false, tokensEstimate: 15, costUsd: 0.02, permissionDenials: ["Edit"], degraded: true,
  warning: "1 permission denial: Edit",
} satisfies RunResult);

const okRes = await executeJob(daily, "manual", { store, repoRoot, logDir, lockPath, runner: fakeOk });
const codexJob = {
  ...daily,
  name: "dodd-improve-weekly",
  agentHarness: "codex",
  output: "content/ops-runs/dodd-improve-weekly/YYYY-MM/YYYY-MM-DD-dodd-improve-weekly.md",
};
const reportPath = join(dir, "content", "ops-runs", "dodd-improve-weekly", "2026-06", "2026-06-10-dodd-improve-weekly.md");
const report = "---\njob: dodd-improve-weekly\ndate: 2026-06-10\n---\n# Report\n";
const reportRunner: JobRunner = async (...args) => ({ ...(await fakeOk(...args)), outputText: report });
const reportRes = await executeJob(codexJob, "manual", { store, repoRoot, workspaceRoot: dir, logDir, lockPath, date: "2026-06-10", runner: reportRunner });
check("Codex report is saved to its dated path", reportRes?.status === "success" && existsSync(reportPath) && readFileSync(reportPath, "utf8") === report);
const invalidRunner: JobRunner = async (...args) => ({ ...(await fakeOk(...args)), outputText: "invalid" });
const invalidReport = await executeJob(codexJob, "manual", { store, repoRoot, workspaceRoot: dir, logDir, lockPath, date: "2026-06-10", runner: invalidRunner });
check("invalid Codex report fails without overwriting the previous report", invalidReport?.status === "failed" && readFileSync(reportPath, "utf8") === report);
const emptyReport = await executeJob(codexJob, "manual", { store, repoRoot, workspaceRoot: dir, logDir, lockPath, date: "2026-06-10", runner: fakeOk });
check("missing Codex report fails", emptyReport?.status === "failed");
check("executeJob records a clean success", okRes?.status === "success" && store.getLastRun("daily-briefing")?.status === "success");
check("clean run not degraded in run-state", store.getLastRun("daily-briefing")?.degraded === false);

const degRes = await executeJob(daily, "manual", { store, repoRoot, logDir, lockPath, runner: fakeDegraded });
check("executeJob persists degraded (not silent clean success)", degRes?.degraded === true && store.getLastRun("daily-briefing")?.degraded === true);
check("degraded run still status success", store.getLastRun("daily-briefing")?.status === "success");
check(
  "executeJob persists cost and the denied tools",
  store.getLastRun("daily-briefing")?.costUsd === 0.02 && JSON.stringify(store.getLastRun("daily-briefing")?.deniedTools) === '["Edit"]',
);

// a run that cannot be recorded never starts, and must not leave the lock behind: it would refuse every other job
const brokenStore = Object.assign(Object.create(store), { startRun: () => { throw new Error("database is locked"); } }) as typeof store;
let started = false;
const unrecorded = await executeJob(daily, "manual", { store: brokenStore, repoRoot, logDir, lockPath, runner: async (...args) => { started = true; return fakeOk(...args); } }).then(() => null, (e: Error) => e.message);
check("a run whose start cannot be recorded fails with the reason and starts nothing", unrecorded === "database is locked" && !started, String(unrecorded));
const lockFree = acquireLock(lockPath, "held-by-test");
releaseLock(lockPath);
check("...and the run lock is free again", lockFree === true);

// a job that may run longer than the lock's usual hour says so in the lock, so no second job starts beside it
let beside: boolean | null = null;
await executeJob({ ...daily, timeoutMin: 90 }, "manual", { store, repoRoot, logDir, lockPath, runner: async (...args) => {
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  writeFileSync(lockPath, JSON.stringify({ ...lock, startedAt: new Date(Date.now() - 61 * 60_000).toISOString() }));
  beside = (await executeJob(daily, "manual", { store, repoRoot, logDir, lockPath, runner: fakeOk })) !== null;
  return fakeOk(...args);
} });
check("61 minutes into a job with a limit of 90, a second job is refused", beside === false, String(beside));

// lock busy -> executeJob returns null and nothing runs; the refusal leaves one distinct record
const runsBefore = store.recentRuns("daily-briefing", 100).length;
const lastBefore = store.getLastRun("daily-briefing")?.id;
acquireLock(lockPath, "held-by-test");
const busy = await executeJob(daily, "manual", { store, repoRoot, logDir, lockPath, runner: fakeOk });
releaseLock(lockPath);
check("executeJob returns null when lock is busy", busy === null);
const busyRows = store.recentRuns("daily-briefing", 100).slice(0, store.recentRuns("daily-briefing", 100).length - runsBefore);
check("a busy manual trigger records exactly one run: failed, refused, run lock busy", busyRows.length === 1 && busyRows[0].status === "failed" && busyRows[0].error === RUN_LOCK_BUSY && runOutcome(busyRows[0]) === "refused" && lockBusy(busyRows[0]) && busyRows[0].trigger === "manual");
check("the refusal does not become the job's last run", store.getLastRun("daily-briefing")?.id === lastBefore);

// A scheduled slot refused again (boot catch-up, sweep) keeps its one record, stays open for a retry,
// and a failure streak ignores the refusals.
const slot = "2099-06-10T07:00:00.000Z"; // after every run so far: the legacy start-time rules cannot answer for it
const slotRows = () => store.recentRuns("daily-briefing", 100).filter((r) => r.scheduledAt === slot);
acquireLock(lockPath, "held-by-test");
const refusedCron = await executeJob(daily, "cron", { store, repoRoot, logDir, lockPath, runner: fakeOk, scheduledAt: slot });
const refusedCatchup = await executeJob(daily, "catchup", { store, repoRoot, logDir, lockPath, runner: fakeOk, scheduledAt: slot });
releaseLock(lockPath);
check("a scheduled slot refused twice records one run", refusedCron === null && refusedCatchup === null && slotRows().length === 1 && slotRows()[0].error === RUN_LOCK_BUSY && slotRows()[0].trigger === "cron", JSON.stringify(slotRows()));
check("the refusal neither handles nor attempts its slot: catch-up and the sweep still retry it", !store.isHandledForPeriod("daily-briefing", slot) && sweepShouldFire(store, "daily-briefing", slot));
const retried = await executeJob(daily, "catchup", { store, repoRoot, logDir, lockPath, runner: fakeOk, scheduledAt: slot });
check("the retry runs once the lock is free: slot handled, still one refusal record", retried?.status === "success" && store.isHandledForPeriod("daily-briefing", slot) && slotRows().filter((r) => r.error === RUN_LOCK_BUSY).length === 1 && slotRows().length === 2);
const streakJob = "busy-streak-job";
const failed = store.startRun({ jobName: streakJob, trigger: "cron" });
store.finishRun(failed, { status: "failed", error: "boom" });
store.recordBusyRefusal({ jobName: streakJob, trigger: "cron", scheduledAt: slot });
store.recordBusyRefusal({ jobName: streakJob, trigger: "manual" });
const asBriefs = store.recentRuns(streakJob, 10).reverse().map((r) => ({ status: r.status, lockBusy: lockBusy(r) }));
check("busy refusals stay out of the failure streak: one real failure counts 1, not 3", asBriefs.length === 3 && failureStreak(asBriefs) === 1);

// --- node-runner dispatch: pure builders + a REAL spawn (no tokens, no MCP) ---
const pulse = fxByName("ext-pulse");
const ninv = buildNodeInvocation(pulse, { repoRoot });
check("buildNodeInvocation uses exec.command/args", ninv.bin === "node" && ninv.args.includes("--pulse"));
check("buildNodeInvocation resolves cwd under repoRoot", ninv.cwd === join(repoRoot, "services", "jobs"));
let noExec = "";
try { buildNodeInvocation(daily, { repoRoot }); } catch (e) { noExec = String(e); }
check("buildNodeInvocation rejects a claude job", /has no exec block/.test(noExec), noExec);
check(
  "interpretNodeResult: exit 0 -> success, 0 tokens, not degraded",
  (() => {
    const r = interpretNodeResult({ exitCode: 0, stdout: "", stderr: "", durationMs: 5, timedOut: false, logPath: "x" });
    return r.status === "success" && r.tokensEstimate === 0 && r.degraded === false;
  })(),
);
check("interpretNodeResult: exit 2 -> failed 'exit 2'", interpretNodeResult({ exitCode: 2, stdout: "", stderr: "", durationMs: 5, timedOut: false, logPath: "x" }).error === "exit 2");
check("interpretNodeResult: timeout after exit 0 still fails", interpretNodeResult({ exitCode: 0, stdout: "", stderr: "", durationMs: 5, timedOut: true, logPath: "x" }).error === "timed out");
check("interpretNodeResult: cancellation after exit 0 still fails", interpretNodeResult({ exitCode: 0, stdout: "", stderr: "", durationMs: 5, timedOut: false, cancelled: true, logPath: "x" }).error === "cancelled during scheduler shutdown");

// Spawn a REAL node process (process.execPath always exists; -e exits at once,
// cwd = repoRoot, touches nothing) — proves the live runNodeJob path token-free.
const nodeOk = { ...pulse, name: "node-ok-test", exec: { command: process.execPath, args: ["-e", "process.exit(0)"] } } as JobConfig;
const okN = await executeJob(nodeOk, "manual", { store, repoRoot, logDir, lockPath });
check("executeJob runs a REAL node command and records success", okN?.status === "success" && store.getLastRun("node-ok-test")?.status === "success");

// A job can call pnpm: what its script starts finds its programs as without Dodd, so Dodd's own setting for Windows stays out.
{
  const only = "NoDefaultCurrentDirectoryInExePath";
  const bin = mkdtempSync(join(tmpdir(), "dodd-job-pnpm-"));
  const before = process.env[only];
  try {
    const pnpm = join(bin, process.platform === "win32" ? "pnpm.exe" : "pnpm");
    if (process.platform === "win32") cpSync(process.execPath, pnpm);
    else symlinkSync(process.execPath, pnpm);
    const ends = async (value: string) => {
      process.env[only] = value;
      const job = { ...pulse, name: "node-pnpm-test", exec: { command: pnpm, args: ["-e", `process.exit({ dodd: 4, 1: 5 }[process.env.${only}] ?? 0)`] } } as JobConfig;
      return (await runNodeJob(job, { repoRoot } as RunContext, {} as RunJobOptions)).exitCode;
    };
    const codes = [await ends("dodd"), await ends("1")];
    check("a job that calls pnpm doesn't get Dodd's setting for Windows, but the person's own", codes.join() === "0,5", codes.join());
  } finally {
    if (before === undefined) delete process.env[only];
    else process.env[only] = before;
    rmSync(bin, { recursive: true, force: true });
  }
}

// A log that can't be written (here a file is in the place of the job's folder) says nothing about the work of the job:
// recorded as failed, the job would do it all once more at the next start.
{
  const noLog = { ...nodeOk, name: "node-no-log-test" } as JobConfig;
  writeFileSync(join(logDir, noLog.name), "");
  const ended = await executeJob(noLog, "cron", { store, repoRoot, logDir, lockPath, scheduledAt: "2026-06-10T07:00:00.000Z" }).catch((e: Error) => e.message);
  const row = store.getLastRun(noLog.name);
  check("a run whose log can't be written keeps its outcome, and says that the log is missing",
    typeof ended === "object" && ended?.status === "success" && row?.status === "success" && /log could not be written/.test(row.error ?? ""), JSON.stringify([ended, row?.status, row?.error]));
}

check("real node success has 0 tokens (no model)", store.getLastRun("node-ok-test")?.tokensEstimate === 0);
const nodeFail = { ...pulse, name: "node-fail-test", exec: { command: process.execPath, args: ["-e", "process.exit(3)"] } } as JobConfig;
const failN = await executeJob(nodeFail, "manual", { store, repoRoot, logDir, lockPath });
check("executeJob records a failed node run (exit 3)", failN?.status === "failed" && store.getLastRun("node-fail-test")?.status === "failed");
// Node jobs are told the workspace root (exits 0 only if the env var matches).
const wsProbe = join(repoRoot, "ws-probe");
const nodeWs = { ...pulse, name: "node-ws-test", exec: { command: process.execPath, args: ["-e",
  "process.exit(process.env.DODD_WORKSPACE_ROOT === process.argv[1] && process.env.DODD_CORE_ROOT === process.argv[2] ? 0 : 4)", wsProbe, repoRoot] } } as JobConfig;
const wsN = await executeJob(nodeWs, "manual", { store, repoRoot, workspaceRoot: wsProbe, logDir, lockPath });
check("node job gets the workspace and core roots", wsN?.status === "success", `exit ${wsN?.exitCode}`);

// Use both prefixes and mixed case. The child checks keys only and can still
// see Dodd job metadata without generated aliases.
{
  const keys = ["DODD_MCP_BRIDGE_TOKEN", "DODD_MCP_BRIDGE_HEADERS", "JARVIS_MCP_BRIDGE_TOKEN", "jarvis_mcp_bridge_headers"];
  const previous = keys.map((key) => process.env[key]);
  const previousName = process.env.JARVIS_JOB_NAME;
  const script = `
    const leaked = Object.keys(process.env).some((key) => /^(DODD|JARVIS)_MCP_BRIDGE_(TOKEN|HEADERS)$/i.test(key));
    process.exit(leaked || !process.env.DODD_JOB_NAME || process.env.JARVIS_JOB_NAME !== undefined ? 1 : 0);
  `;
  try {
    delete process.env.JARVIS_JOB_NAME;
    for (const key of keys) process.env[key] = "fixture";
    const job: JobConfig = { ...nodeOk, name: "node-env-test", exec: { base: "code", command: process.execPath, args: ["-e", script] } };
    const result = await executeJob(job, "cron", { store, repoRoot, logDir, lockPath });
    check("scheduled node child receives Dodd metadata without aliases or bridge credentials", result?.status === "success");
    check("running the job preserves the parent bridge credential keys", keys.every((key) => Object.hasOwn(process.env, key)));
  } finally {
    if (previousName !== undefined) process.env.JARVIS_JOB_NAME = previousName;
    keys.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
  }
}

// --- biweekly skip: pip runs even ISO weeks, records a skip on odd weeks ---
check("shouldSkipWeek false for a job without runIsoWeeks", shouldSkipWeek(daily, new Date("2026-06-19T12:00:00+04:00")) === false);
const pip = fxByName("biweekly-audit");
const evenFriday = new Date("2026-06-12T12:00:00+04:00"); // ISO week 24
const oddFriday = new Date("2026-06-19T12:00:00+04:00");
check("shouldSkipWeek: pip runs on an even ISO week", shouldSkipWeek(pip, evenFriday) === false);
check("shouldSkipWeek: pip skips on an odd ISO week", shouldSkipWeek(pip, oddFriday) === true);
{
  // 2026 and 2032 have 53 weeks: by the calendar's number an odd job ran twice in a row at the New Year after them.
  const fridays = Array.from({ length: 700 }, (_, i) => new Date(Date.UTC(2023, 0, 6 + 7 * i, 10)));
  const off = (runIsoWeeks: "even" | "odd") => fridays.map((d) => shouldSkipWeek({ ...pip, timezone: "UTC", runIsoWeeks }, d));
  const [even, odd] = [off("even"), off("odd")];
  check("every other week stays every other week, for even and odd, over each New Year from 2023 to 2036",
    even.every((skip, i) => skip !== odd[i] && (i === 0 || skip !== even[i - 1])), fridays.filter((_, i) => i > 0 && even[i] === even[i - 1]).map((d) => d.toISOString().slice(0, 10)).join());
  check("this winter's rhythm stays: an even job runs on December 25 and January 8", !shouldSkipWeek(pip, new Date("2026-12-25T10:00:00Z")) && shouldSkipWeek(pip, new Date("2027-01-01T10:00:00Z")) && !shouldSkipWeek(pip, new Date("2027-01-08T10:00:00Z")));
}
{
  // node-cron 4.2.1 loses nearly all fires of the day after clocks go forward. The sweep looks at the last time only, so it has to come
  // as often as a job can. No fire is live here.
  const often: JobConfig = { ...nodeOk, name: "often", cron: "*/5 * * * *", timezone: "Europe/Berlin" };
  const seen = new Map<string, number>();
  const from = Date.parse("2026-03-28T23:00:07Z"), to = from + 26 * 3_600_000;
  for (let now = from; now < to; now += SWEEP_INTERVAL_MS) {
    const slot = planRuns([often], store, new Date(now), on)[0].prevFire!;
    if (!seen.has(slot)) seen.set(slot, now - Date.parse(slot));
  }
  check("missed times are looked for every minute: a job every 5 minutes gets each of its 312 times in 26 hours without a live fire", seen.size === 312 && Math.max(...seen.values()) <= 60_000, `${seen.size} times, up to ${Math.max(...seen.values()) / 1000} s late`);
}

const wdir = mkdtempSync(join(tmpdir(), "jobs-wk-"));
const wstore = openRunStore(join(wdir, "rs.db"));
wstore.setNextDue("biweekly-audit", "seeded"); // mark "seen" so planRuns catches up
check("planRuns: off-week unhandled pip -> skip (not catchup)", planRuns([pip], wstore, oddFriday, on)[0].reason === "skip");
check("planRuns: on-week unhandled pip -> catchup", planRuns([pip], wstore, evenFriday, on)[0].reason === "catchup");
const offPrev = planRuns([pip], wstore, oddFriday, on)[0].prevFire!;
wstore.recordSkip({ jobName: "biweekly-audit", trigger: "catchup", at: offPrev, reason: "off-week" });
check("planRuns: after recording the off-week skip -> handled (no re-fire)", planRuns([pip], wstore, oddFriday, on)[0].reason === "handled");
wstore.close();
rmSync(wdir, { recursive: true, force: true });

// --- ownership gate: daemon owns EXACTLY the managedBy: jobs configs ---
check("jobs owned by an external scheduler keep their managedBy and are not owned here", fx.jobs.filter((j) => j.managedBy === "external").map((j) => j.name).sort().join() === "ext-monitor,ext-pulse" && !ownedJobs(fx.jobs).some((j) => j.managedBy === "external"));
check("a cowork job is not owned here, the same job managed by jobs is", ownedJobs([{ ...jobs[0], managedBy: "cowork" }, { ...jobs[0], managedBy: "jobs" }]).map((j) => j.managedBy).join() === "jobs");

store.close();
rmSync(dir, { recursive: true, force: true });

// --- 4. read-functions boot against real configs (temp DB, no live touch) ---
const svcDir = mkdtempSync(join(tmpdir(), "jobs-svc-"));
// Hermetic: both the run-state DB and dodd.config.yaml point into the temp dir,
// so setJobEnabled below never edits the real workspace config.
const wsConfigPath = join(svcDir, "dodd.config.yaml");
// Carry the real workspace's extra module roots (as absolute paths) plus the
// fixtures, so the service under test discovers the same jobs as the real one
// and the fixture shapes. Module values and the capability map are generated
// from the manifests (placeholders, fake tool IDs), so a triggered Claude job's
// prompt renders without this machine's real dodd.config.yaml.
// Written as JSON, which is valid YAML.
const realRoots = jobSources(repoRoot).moduleRoots.slice(1);
const allModules = listModules([...jobSources(repoRoot).moduleRoots, FIXTURES]).modules;
const placeholderModules = Object.fromEntries(
  allModules.map((m) => [m.name, { config: Object.fromEntries(Object.keys(m.manifest.config).map((k) => [k, `selftest-${k}`])) }]),
);
const fakeCapabilities = Object.fromEntries(
  [...new Set([...jobs, ...fx.jobs].flatMap((j) => j.capabilities))].map((c) => [c, `mcp__selftest__${c.replace(/[^A-Za-z0-9]/g, "_")}`]),
);
const baseWsConfig = JSON.stringify({ moduleRoots: [...realRoots, FIXTURES], modules: placeholderModules, capabilities: fakeCapabilities }, null, 2);
writeFileSync(wsConfigPath, baseWsConfig);
const svc = openJobsService({ dbPath: join(svcDir, "rs.db"), workspaceConfigPath: wsConfigPath, stateDir: svcDir });
const rows = listJobsWithState(svc);
check("listJobsWithState returns every discovered job with a cron", rows.length === jobs.length + fx.jobs.length && rows.every((r) => r.cron));
check("jobDetail returns config + recent for a known job", jobDetail(svc, "daily-briefing")?.config.name === "daily-briefing");
check("jobDetail null for unknown job", jobDetail(svc, "nope") === null);
{
  // The seed's record of a passed fire stays out of the 30-day outcome counts (Pulse: "missed", "skipped").
  const seededAt = new Date(Date.now() - 3600_000).toISOString();
  seedForward(svc.store, { job: "ext-monitor", reason: "seed", prevFire: seededAt, nextFire: new Date(Date.now() + 3600_000).toISOString() });
  const w = listJobsWithState(svc).find((r) => r.name === "ext-monitor")!.last30d;
  check("listJobsWithState: a seed record counts as no missed, skipped or other outcome", Object.values(w.outcomes).every((n) => n === 0) && w.runs === 0, JSON.stringify(w));
}
check("listJobsWithState surfaces managedBy", listJobsWithState(svc).find((r) => r.name === "ext-monitor")?.managedBy === "external");

// --- control wrappers: setJobEnabled + triggerJob (hermetic: temp paths) ---
svc.logDir = join(svcDir, "logs");
svc.lockPath = join(svcDir, "jobs.lock");
check("setJobEnabled disables (effective false)", setJobEnabled(svc, "daily-briefing", false).enabled === false);
// A job left switched off keeps a next_due weeks in the past; switching it on
// must re-seed the next fire, or every page reports it as a missed run.
svc.store.setNextDue("daily-briefing", "2026-01-01T10:00:00.000Z");
check("setJobEnabled re-enables (effective true)", setJobEnabled(svc, "daily-briefing", true).enabled === true);
{
  const due = svc.store.getJobState("daily-briefing")?.nextDueAt ?? "";
  check("switching a job on re-seeds a future next_due", Date.parse(due) > Date.now(), due);
}
check(
  "setJobEnabled(null) clears to the definition default",
  setJobEnabled(svc, "daily-briefing", null).enabled === byName("daily-briefing").enabled,
);

// dodd.config.yaml is the source: a hand edit is picked up (mtime cache), the
// write keeps comments, and a broken file fails closed for Claude jobs only.
writeFileSync(wsConfigPath, "# my workspace\njobs:\n  daily-briefing:\n    enabled: true # opted in\n");
check("hand-edited dodd.config.yaml is read", isJobEnabled(svc, byName("daily-briefing")) === true);
setJobEnabled(svc, "daily-briefing", false);
const written = readFileSync(wsConfigPath, "utf8");
check("setJobEnabled keeps comments in dodd.config.yaml", written.includes("# my workspace") && /enabled: false/.test(written), written);
writeFileSync(wsConfigPath, "job:\n  daily-briefing:\n    enabled: true\n"); // typo'd top-level key
check("broken/unknown-key config -> Claude job off (fail closed)", isJobEnabled(svc, byName("daily-briefing")) === false);
check("broken config -> node job keeps its default", isJobEnabled(svc, byName("inbox-digest")) === byName("inbox-digest").enabled);
check("broken config error is reported", (workspaceConfigError(svc) ?? "").includes("job"));
// Nor does it start by hand: the switch, the model and the agent that the owner set for it aren't known.
{
  let started = 0;
  const counts: JobRunner = async (...args) => (started++, fakeOk(...args));
  const byHand = (name: string) => triggerJob(svc, name, { runner: counts }).then((r) => r.ran, (e: Error) => e);
  const refused = async (label: string, name: string, says: RegExp) => {
    const was = started;
    const e = await byHand(name);
    check(`${label}: ${name} is refused by hand and nothing starts`, e instanceof SettingsUnusable && says.test(e.message) && e.problem === workspaceConfigError(svc) && started === was, String(e));
  };
  const put: Record<string, () => void> = {
    "an unknown key": () => writeFileSync(wsConfigPath, "job:\n  daily-briefing:\n    enabled: true\n"),
    "a YAML error": () => writeFileSync(wsConfigPath, "jobs: [\n"),
    "a wrong type": () => writeFileSync(wsConfigPath, "jobs: 7\n"),
    "a file that can't be opened": () => mkdirSync(wsConfigPath), // a folder in its place, on every system
  };
  for (const [label, breakIt] of Object.entries(put)) {
    rmSync(wsConfigPath, { recursive: true, force: true });
    breakIt();
    await refused(label, "daily-briefing", /^dodd\.config\.yaml can't be used, so no agent job starts$/);
    await refused(label, "a-job-of-a-pack", /^dodd\.config\.yaml can't be used, so the jobs of the packs are not known$/);
    const was = started;
    check(`${label}: a node job still runs by hand`, (await byHand("inbox-digest")) === true && started === was + 1);
  }
  for (const [label, text] of [["repaired", baseWsConfig], ["empty", ""], ["missing", null]] as const) {
    rmSync(wsConfigPath, { recursive: true, force: true });
    if (text !== null) writeFileSync(wsConfigPath, text);
    check(`with the file ${label} the agent job runs by hand`, (await byHand("daily-briefing")) === true);
  }
}
writeFileSync(wsConfigPath, "job:\n  daily-briefing:\n    enabled: true\n");
let refused = false;
try {
  setJobEnabled(svc, "daily-briefing", true);
} catch {
  refused = true;
}
check("setJobEnabled refuses to write a broken config", refused || readFileSync(wsConfigPath, "utf8").startsWith("job:"));
// The retired org: block is an error that says where its values went.
writeFileSync(wsConfigPath, "org:\n  github:\n    owner: acme\n");
check("retired org: key is rejected with a pointer to module config", (workspaceConfigError(svc) ?? "").includes("modules.github.config.owner"), workspaceConfigError(svc) ?? "");
writeFileSync(wsConfigPath, "org:\n  teamcity:\n    base: https://ci.example\n");
check("retired org.teamcity is rejected with the mapping and a removed note", /modules\.teamcity-ci\.config\.base\/project/.test(workspaceConfigError(svc) ?? "") && /no longer ships TeamCity/.test(workspaceConfigError(svc) ?? ""), workspaceConfigError(svc) ?? "");
// Module config = manifest defaults overlaid by modules.<name>.config. An old
// modules.teamcity-ci block still loads even though the core ships no such module.
writeFileSync(wsConfigPath, "modules:\n  teamcity-ci:\n    config:\n      base: https://ci.example\n");
const mcfg = resolveModuleConfig("teamcity-ci", { config: { base: {}, project: { default: "Default_Proj" } } }, loadWorkspaceConfig(svcDir, wsConfigPath));
check("resolveModuleConfig: workspace value plus manifest default", mcfg.base === "https://ci.example" && mcfg.project === "Default_Proj", JSON.stringify(mcfg));
writeFileSync(wsConfigPath, baseWsConfig); // back to the real roots + module config for the trigger tests
let seThrew = false;
try {
  setJobEnabled(svc, "nope", true);
} catch {
  seThrew = true;
}
check("setJobEnabled throws on unknown job", seThrew);
let tjThrew = false;
try {
  await triggerJob(svc, "nope");
} catch {
  tjThrew = true;
}
check("triggerJob throws on unknown job", tjThrew);
const tj = await triggerJob(svc, "daily-briefing", { runner: fakeOk });
check("triggerJob runs (injected fake) and records success", tj.ran === true && tj.result?.status === "success" && svc.store.getLastRun("daily-briefing")?.status === "success");
const before30 = listJobsWithState(svc).find((j) => j.name === "daily-briefing")!;
acquireLock(svc.lockPath, "held-by-test");
const tjBusy = await triggerJob(svc, "daily-briefing", { runner: fakeOk });
releaseLock(svc.lockPath);
check("triggerJob returns ran:false when the lock is busy", tjBusy.ran === false && tjBusy.result === null);
const after30 = listJobsWithState(svc).find((j) => j.name === "daily-briefing")!;
check("a busy trigger shows as one refused run, not a failure: outcomes, failed count, streak and last run", after30.last30d.outcomes.refused === before30.last30d.outcomes.refused + 1 && after30.last30d.failed === before30.last30d.failed && after30.last30d.runs === before30.last30d.runs && after30.consecutiveFailures === before30.consecutiveFailures && after30.lastRun?.id === before30.lastRun?.id && after30.recent.some((r) => r.lockBusy));

// --- enabled gate on the LIVE cron path (runOne mirrors the boot-plan gate) ---
// A job disabled via the run-state override must NOT be fired by the live cron —
// runOne has to return BEFORE executeJob (no run recorded) yet still advance
// next_due so Pulse shows the true upcoming fire. We hold the lock so a FUTURE
// regression of the gate hits busy->null instead of spawning a real claude job;
// next_due advancing (only the disabled branch does that under a held lock, since
// the busy branch deliberately leaves next_due alone) distinguishes the two.
setJobEnabled(svc, "daily-briefing", false);
// Park next_due on a known-stale sentinel first, so "did the disabled branch
// advance it?" stays a real question.
//
// This used to rely on next_due being implicitly NULL at this point, which held
// only because a manual trigger did not set it. triggerJob now advances next_due
// like the cron path does, so by the time this runs the value is already the
// correct next fire and the disabled branch rewrites the SAME string — leaving
// the old "after !== before" assertion unable to fail for the right reason.
// An explicit sentinel restores the discriminator instead of weakening it.
svc.store.setNextDue("daily-briefing", "2000-01-01T00:00:00.000Z");
const nextDueBeforeDisabled = svc.store.getJobState("daily-briefing")?.nextDueAt ?? null;
const runsBeforeDisabled = svc.store.recentRuns("daily-briefing", 1000).length;
acquireLock(svc.lockPath, "held-by-test");
await runOne(svc, "daily-briefing", "cron", new Date("2026-06-12T10:00:00Z"));
releaseLock(svc.lockPath);
const nextDueAfterDisabled = svc.store.getJobState("daily-briefing")?.nextDueAt ?? null;
check(
  "runOne skips a disabled job (no run recorded) but advances next_due",
  svc.store.recentRuns("daily-briefing", 1000).length === runsBeforeDisabled &&
    nextDueAfterDisabled !== null &&
    nextDueAfterDisabled !== nextDueBeforeDisabled,
);
setJobEnabled(svc, "daily-briefing", null);

// Two schedulers on one workspace (`jobs start` beside the dashboard) both get the fire of one slot. The held lock makes a
// second try visible: it would leave its refusal in the history.
{
  setJobEnabled(svc, "daily-briefing", true);
  const slot = "2026-06-12T07:00:00.000Z";
  svc.store.finishRun(svc.store.startRun({ jobName: "daily-briefing", trigger: "cron", scheduledAt: slot }), { status: "success" });
  const before = svc.store.recentRuns("daily-briefing", 1000).length;
  acquireLock(svc.lockPath, "held-by-test");
  await runOne(svc, "daily-briefing", "cron", new Date(slot));
  check("a fire whose slot another scheduler already ran is not run again", svc.store.recentRuns("daily-briefing", 1000).length === before);
  await runOne(svc, "daily-briefing", "cron", new Date("2026-06-13T07:00:00.000Z"));
  check("...and the fire of the next slot is tried", svc.store.recentRuns("daily-briefing", 1000).length === before + 1);
  releaseLock(svc.lockPath);
  setJobEnabled(svc, "daily-briefing", null);
}

// --- decisions queue: an answer reaches the asking job's next successful run ---
{
  const savedLogDir = svc.logDir;
  svc.logDir = join(svcDir, "jobs", "logs"); // jobsDir = svcDir/jobs, so the state dir is svcDir
  const q = askDecision(svcDir, { question: "Include weekend tickets?", options: ["yes", "no"], asked_by: { kind: "job", ref: "daily-briefing" } });
  answerDecision(svcDir, q.id, "no", "only weekdays");
  let seen = "";
  const reads = (status: "success" | "failed"): JobRunner => async (_cfg, ctx) => {
    seen = ctx.promptPath ? readFileSync(ctx.promptPath.match(/^[A-Za-z]:|^\//) ? ctx.promptPath : join(svc.workspaceRoot, ctx.promptPath), "utf8") : "";
    return { status, exitCode: status === "success" ? 0 : 1, durationMs: 1, logPath: join(svcDir, "fake.log"), timedOut: false, isError: status !== "success", tokensEstimate: 1, costUsd: 0, permissionDenials: [], degraded: false, ...(status === "failed" ? { error: "boom" } : {}) } satisfies RunResult;
  };
  await triggerJob(svc, "daily-briefing", { runner: reads("failed") });
  check("an answered question is appended to the asking job's prompt", seen.includes("Answers to your earlier questions") && seen.includes("Include weekend tickets?") && seen.includes("A: no (only weekdays)"), seen.slice(-300));
  check("a failed run does not mark the answer delivered", !getDecision(svcDir, q.id)?.delivered_at);
  await triggerJob(svc, "daily-briefing", { runner: reads("success") });
  check("a successful run marks it delivered", !!getDecision(svcDir, q.id)?.delivered_at);
  seen = "";
  await triggerJob(svc, "daily-briefing", { runner: reads("success") });
  check("a delivered answer is not repeated", !seen.includes("Include weekend tickets?"));

  answerDecision(svcDir, q.id, "no", "only weekdays");
  await triggerJob(svc, "daily-briefing", { runner: async (...args) => {
    const result = await reads("success")(...args);
    answerDecision(svcDir, q.id, "yes", "include Saturdays");
    return result;
  } });
  const replacement = getDecision(svcDir, q.id);
  check("a successful run only acknowledges the answer in its prompt",
    seen.includes("A: no (only weekdays)") && !seen.includes("include Saturdays") &&
    replacement?.answer?.note === "include Saturdays" && !replacement.delivered_at);
  await triggerJob(svc, "daily-briefing", { runner: reads("success") });
  check("the replacement reaches the next prompt before it is acknowledged",
    seen.includes("A: yes (include Saturdays)") && !!getDecision(svcDir, q.id)?.delivered_at);
  // A captured unnumbered snapshot must never alias a newly claimed revision.
  answerDecision(svcDir, q.id, "no", "legacy before r1");
  await triggerJob(svc, "daily-briefing", { runner: async (...args) => {
    const result = await reads("success")(...args);
    claimAnswer(svcDir, q.id, { expected: answerPreconditionOf(getDecision(svcDir, q.id)!), requestId: "job-r1-request", choice: "yes", note: "numbered replacement" });
    return result;
  } });
  check("legacy -> r1 through executeJob cannot acknowledge an unseen numbered answer", seen.includes("legacy before r1") && !seen.includes("numbered replacement") && !getDecision(svcDir, q.id)?.delivered_at);
  await triggerJob(svc, "daily-briefing", { runner: reads("failed") });
  check("a failed numbered job run leaves r1 pending", seen.includes("numbered replacement") && !getDecision(svcDir, q.id)?.delivered_at);
  await triggerJob(svc, "daily-briefing", { runner: reads("success") });
  check("numbered r1 is acknowledged only after its successful prompt", seen.includes("numbered replacement") && !!getDecision(svcDir, q.id)?.delivered_at);
  svc.logDir = savedLogDir;
}

// --- schedule overrides and pause-all (dodd.config.yaml, hermetic) ---
// The rule under test: editing a schedule or resuming must never start a run.
// The lock is held around every call that could fire, so a regression shows as
// "busy" instead of spawning anything.
{
  writeFileSync(wsConfigPath, baseWsConfig);
  const tgt = ownedJobs(svc.jobs).find((j) => j.name !== "daily-briefing") ?? ownedJobs(svc.jobs)[0];
  check("cronError accepts a valid expression", cronError("0 9 * * 1-5", tgt.timezone) === null);
  check("cronError rejects a wrong field count and a bad value", !!cronError("0 9 * *", tgt.timezone) && !!cronError("61 * * * *", tgt.timezone));
  const before = readFileSync(wsConfigPath, "utf8");
  let badThrew = false;
  try {
    setJobSchedule(svc, tgt.name, "every day");
  } catch {
    badThrew = true;
  }
  check("an invalid schedule is refused and nothing is written", badThrew && readFileSync(wsConfigPath, "utf8") === before);

  // Switched on in the file directly: setJobEnabled would settle the passed fire
  // itself (tested below), and this block is about what the schedule change does.
  writeJobEnabled(svc.workspaceRoot, tgt.name, true, wsConfigPath);
  // Last good run three hours ago; a new every-minute schedule makes "this
  // minute" look missed, which catch-up would run at once.
  svc.store.setNextDue(tgt.name, new Date().toISOString());
  svc.store.recordSkip({ jobName: tgt.name, trigger: "manual", at: new Date(Date.now() - 3 * 3600_000).toISOString(), reason: "selftest baseline" });
  const runsBefore = svc.store.recentRuns(tgt.name, 1000).filter((r) => r.status !== "skipped").length;
  acquireLock(svc.lockPath, "held-by-test");
  const sr = setJobSchedule(svc, tgt.name, "* * * * *");
  releaseLock(svc.lockPath);
  check("a schedule change that would trigger a catch-up records a skip instead", sr.skippedCatchup === true && sr.cron === "* * * * *", JSON.stringify(sr));
  check("no run happened on the schedule change", svc.store.recentRuns(tgt.name, 1000).filter((r) => r.status !== "skipped").length === runsBefore);
  const [after] = planRuns([findJob(svc, tgt.name)!], svc.store, new Date(), () => true);
  check("after the change the planner sees nothing to catch up", after.reason === "handled", after.reason);
  const row = listJobsWithState(svc).find((r) => r.name === tgt.name)!;
  check("Pulse rows carry the override, the definition's schedule and no error", row.cron === "* * * * *" && row.scheduleOverride === "* * * * *" && row.definedCron !== "* * * * *" && row.scheduleError === null, JSON.stringify(row));
  check("the override is written as jobs.<name>.cron", /cron: "?\* \* \* \* \*"?/.test(readFileSync(wsConfigPath, "utf8")));

  // A hand-edited override that does not parse is reported, not silently used.
  const asJson = JSON.parse(baseWsConfig);
  writeFileSync(wsConfigPath, JSON.stringify({ ...asJson, jobs: { [tgt.name]: { enabled: true, cron: "99 99 * * *" } } }, null, 2));
  check("a broken override is reported on the row", !!listJobsWithState(svc).find((r) => r.name === tgt.name)?.scheduleError);
  setJobSchedule(svc, tgt.name, null);
  check("clearing the override returns to the definition", !/cron:/.test(readFileSync(wsConfigPath, "utf8")) && listJobsWithState(svc).find((r) => r.name === tgt.name)?.scheduleOverride === null);

  // The zone a schedule is read in: jobs.<name>.timezone, else the definition's.
  {
    const own = tgt.timezone;
    const put = (job: Record<string, unknown>) => writeFileSync(wsConfigPath, JSON.stringify({ ...asJson, jobs: { [tgt.name]: { enabled: true, ...job } } }, null, 2));
    const rowNow = () => listJobsWithState(svc).find((r) => r.name === tgt.name)!;
    const nextAt = (now: string) => nextFireIso(findJob(svc, tgt.name)!, new Date(now));

    put({ cron: "0 9 * * *" });
    check("a schedule written without a zone keeps the definition's zone", rowNow().timezone === own && rowNow().definedTimezone === own);
    put({ cron: "0 9 * * *", timezone: "Asia/Yerevan" });
    check("09:00 in a zone without clock changes is the same moment all year", nextAt("2026-01-10T00:00:00Z") === "2026-01-10T05:00:00.000Z" && nextAt("2026-07-10T00:00:00Z") === "2026-07-10T05:00:00.000Z");
    put({ cron: "0 9 * * *", timezone: "Europe/London" });
    check("09:00 in London stays 09:00 through both clock changes",
      nextAt("2026-03-28T00:00:00Z") === "2026-03-28T09:00:00.000Z" && nextAt("2026-03-29T00:00:00Z") === "2026-03-29T08:00:00.000Z" &&
      nextAt("2026-10-24T00:00:00Z") === "2026-10-24T08:00:00.000Z" && nextAt("2026-10-25T00:00:00Z") === "2026-10-25T09:00:00.000Z");
    put({ timezone: "Asia/Tokyo" });
    check("a zone alone moves the definition's own schedule, and the row says the zone is set here", rowNow().timezoneOverride === "Asia/Tokyo" && rowNow().timezone === "Asia/Tokyo" && rowNow().cron === rowNow().definedCron && rowNow().scheduleOverride === null && rowNow().scheduleError === null);
    put({ timezone: "Mars/Olympus" });
    check("an unknown zone is reported on the row", /unknown time zone 'Mars\/Olympus'/.test(rowNow().scheduleError ?? ""), String(rowNow().scheduleError));

    acquireLock(svc.lockPath, "held-by-test");
    const repaired = setJobSchedule(svc, tgt.name, "0 8 * * *");
    check("...and a new schedule repairs it with the definition's zone", repaired.timezone === own && rowNow().scheduleError === null && rowNow().timezoneOverride === own, JSON.stringify(repaired));
    put({ cron: "0 9 * * *", timezone: "Asia/Tokyo" });
    const kept = setJobSchedule(svc, tgt.name, "0 10 * * *");
    const moved = setJobSchedule(svc, tgt.name, "0 10 * * *", "Europe/London");
    releaseLock(svc.lockPath);
    check("a new schedule keeps the zone in effect unless one is given", kept.timezone === "Asia/Tokyo" && moved.timezone === "Europe/London");
    check("the zone is written beside the schedule", loadWorkspaceConfig(svc.workspaceRoot, wsConfigPath).config.jobs?.[tgt.name]?.timezone === "Europe/London");
    const text = readFileSync(wsConfigPath, "utf8");
    let refused = "";
    try { setJobSchedule(svc, tgt.name, "0 11 * * *", "Mars/Olympus"); } catch (e) { refused = (e as Error).message; }
    check("an unknown zone is refused and nothing is written", /unknown time zone/.test(refused) && readFileSync(wsConfigPath, "utf8") === text, refused);
    setJobSchedule(svc, tgt.name, null);
    check("clearing the override brings back the definition's schedule and zone", rowNow().timezone === own && !/timezone/.test(readFileSync(wsConfigPath, "utf8")));
  }

  // Category: the definition's display.category, unless jobs.<name>.category overrides it.
  const savedWs = readFileSync(wsConfigPath, "utf8");
  const defCategory = findJob(svc, tgt.name)!.display.category;
  writeFileSync(wsConfigPath, JSON.stringify({ ...JSON.parse(savedWs), jobs: { ...(JSON.parse(savedWs).jobs ?? {}), [tgt.name]: { ...(JSON.parse(savedWs).jobs?.[tgt.name] ?? {}), category: "Selftest group" } } }, null, 2));
  check("jobs.<name>.category overrides the definition's category on the row", listJobsWithState(svc).find((r) => r.name === tgt.name)?.display.category === "Selftest group");
  writeFileSync(wsConfigPath, savedWs);
  check("without an override the row has the definition's category", listJobsWithState(svc).find((r) => r.name === tgt.name)?.display.category === defCategory);

  // Group: jobs.<name>.group, else display.group, else the module as words.
  const tgtCfg = findJob(svc, tgt.name)!;
  const defGroup = tgtCfg.display.group ?? defaultJobGroup(tgtCfg.module) ?? undefined;
  check("without an override the row's group is display.group or the module", listJobsWithState(svc).find((r) => r.name === tgt.name)?.display.group === defGroup);
  writeFileSync(wsConfigPath, JSON.stringify({ ...JSON.parse(savedWs), jobs: { ...(JSON.parse(savedWs).jobs ?? {}), [tgt.name]: { ...(JSON.parse(savedWs).jobs?.[tgt.name] ?? {}), group: "  Selftest context  " } } }, null, 2));
  check("jobs.<name>.group overrides the row's group (trimmed)", listJobsWithState(svc).find((r) => r.name === tgt.name)?.display.group === "Selftest context");
  writeFileSync(wsConfigPath, savedWs);
  check("defaultJobGroup turns a module folder into words", defaultJobGroup("teamcity-ci") === "Teamcity CI" && defaultJobGroup("github") === "GitHub" && defaultJobGroup("dodd-improve") === "Dodd improve" && defaultJobGroup("legacy") === null);

  // Note: why a job is set as it is (jobs.<name>.note), shown on its row.
  setJobNote(svc, tgt.name, "  costs ~$3 a run; inbound-fetch replaces it  ");
  check("a job's note is written to dodd.config.yaml and shown on the row", /note: .*inbound-fetch replaces it/.test(readFileSync(wsConfigPath, "utf8")) && listJobsWithState(svc).find((r) => r.name === tgt.name)?.note === "costs ~$3 a run; inbound-fetch replaces it");
  setJobNote(svc, tgt.name, "");
  check("an empty note removes it", !/note:/.test(readFileSync(wsConfigPath, "utf8")) && listJobsWithState(svc).find((r) => r.name === tgt.name)?.note === null);

  // Pause: a cron fire is recorded as skipped (lock held: a broken gate would only show busy).
  setJobSchedule(svc, tgt.name, "* * * * *");
  setSchedulerPaused(svc, true);
  check("pause is written and read back", schedulerPaused(svc) && /paused: true/.test(readFileSync(wsConfigPath, "utf8")));
  const pausedAt = new Date(Date.now() - 2 * 3600_000);
  acquireLock(svc.lockPath, "held-by-test");
  await runOne(svc, tgt.name, "cron", pausedAt);
  releaseLock(svc.lockPath);
  const last = svc.store.getLastRun(tgt.name);
  check("a fire while paused is recorded as skipped with the reason", last?.status === "skipped" && (last?.error ?? "").includes("paused"), JSON.stringify(last));
  // A second job whose last good run is old, as after a long pause with the
  // dashboard down: resuming must settle its missed fire, not run it. The
  // schedule is set while the job is off (nothing to settle yet), then it is
  // switched on by a hand edit (setJobEnabled would settle the fire itself),
  // then the old baseline is recorded.
  const tgt2 = ownedJobs(svc.jobs).find((j) => j.name !== tgt.name && j.name !== "daily-briefing");
  if (tgt2) {
    setJobEnabled(svc, tgt2.name, false);
    setJobSchedule(svc, tgt2.name, "* * * * *");
    writeJobEnabled(svc.workspaceRoot, tgt2.name, true, wsConfigPath);
    svc.store.recordSkip({ jobName: tgt2.name, trigger: "manual", at: new Date(Date.now() - 5 * 3600_000).toISOString(), reason: "selftest baseline" });
  }
  const nonSkipped = tgt2 ? svc.store.recentRuns(tgt2.name, 1000).filter((r) => r.status !== "skipped").length : 0;
  acquireLock(svc.lockPath, "held-by-test");
  const resumed = setSchedulerPaused(svc, false);
  releaseLock(svc.lockPath);
  check("resume removes the key", !schedulerPaused(svc) && !/paused/.test(readFileSync(wsConfigPath, "utf8")));
  check(
    "resume settles a missed fire as skipped without running it",
    !tgt2 || (resumed.skipped.includes(tgt2.name) && svc.store.recentRuns(tgt2.name, 1000).filter((r) => r.status !== "skipped").length === nonSkipped),
    JSON.stringify({ resumed, tgt2: tgt2?.name }),
  );
  check("resume leaves a job whose fire was already handled alone", !resumed.skipped.includes(tgt.name));
  if (tgt2) {
    setJobSchedule(svc, tgt2.name, null);
    setJobEnabled(svc, tgt2.name, null);
  }
  setJobSchedule(svc, tgt.name, null);
  setJobEnabled(svc, tgt.name, null);
  check("clearing every override leaves no empty job entry", !new RegExp(`${tgt.name}:`).test(readFileSync(wsConfigPath, "utf8")));

  check("failure streak counts failures back to the last success, passing over skips", failureStreak([{ status: "success" }, { status: "failed" }, { status: "skipped" }, { status: "failed" }]) === 2);
  check("failure streak is 0 after a success", failureStreak([{ status: "failed" }, { status: "success" }]) === 0);
}

svc.close();
rmSync(svcDir, { recursive: true, force: true });

// --- switching a job on never runs the fire that just passed ---
// A fire while a job is off leaves no run row, so without settling, the first
// sweep after switching on sees the last scheduled time as missed and runs it
// (a paid run for a Claude job). Own service and DB, so earlier blocks' run
// rows cannot make the period look handled. The lock is held around every call
// that could fire.
{
  const onDir = mkdtempSync(join(tmpdir(), "jobs-on-"));
  const onConfig = join(onDir, "dodd.config.yaml");
  writeFileSync(onConfig, baseWsConfig);
  const on = openJobsService({ dbPath: join(onDir, "rs.db"), workspaceConfigPath: onConfig, stateDir: onDir });
  on.logDir = join(onDir, "logs");
  on.lockPath = join(onDir, "jobs.lock");
  const name = "daily-briefing";
  const nonSkipped = () => on.store.recentRuns(name, 1000).filter((r) => r.status !== "skipped").length;

  check("switching off settles nothing", setJobEnabled(on, name, false).skippedCatchup === false);
  check("a job that is off has no on-since", on.store.onSince(name) === null);
  // It last ran long ago, then sat switched off through its recent fires.
  on.store.recordSkip({ jobName: name, trigger: "manual", at: "2000-01-01T00:00:00.000Z", reason: "selftest baseline" });
  const [pending] = planRuns([findJob(on, name)!], on.store, new Date(), () => true);
  check("precondition: a job that sat off has a fire that looks missed", pending.reason === "catchup", pending.reason);

  acquireLock(on.lockPath, "held-by-test");
  const switched = setJobEnabled(on, name, true);
  releaseLock(on.lockPath);
  check("switching on records the passed fire as skipped", switched.enabled === true && switched.skippedCatchup === true, JSON.stringify(switched));
  check("switching on runs nothing", nonSkipped() === 0);
  check("the skip says why", (on.store.getLastRun(name)?.error ?? "").includes("switched on"), on.store.getLastRun(name)?.error ?? "");
  check("switching on leaves no missed run", on.store.recentRuns(name, 1000).every((r) => runOutcome(r) !== "missed"), runOutcome(on.store.getLastRun(name)!));
  // Switching a whole pack on records the same, with the pack in front (app/api/packs/[id]/enabled).
  const why = on.store.getLastRun(name)!.error!.replace(/^switched on/, "pack sample switched on");
  check("switching a pack on leaves no missed run", why.startsWith("pack sample switched on;") && runOutcome({ status: "skipped", error: why }) === "skipped", why);
  const [settled] = planRuns([findJob(on, name)!], on.store, new Date(), () => true);
  check("after switching on, boot catch-up sees nothing to run", settled.reason === "handled", settled.reason);
  check("after switching on, the sweep does not fire", !sweepShouldFire(on.store, name, pending.prevFire!));
  const since = on.store.onSince(name);
  check("switching on records on-since", !!since && Date.now() - Date.parse(since) < 60_000, String(since));
  on.store.setOnSince(name, "2001-01-01T00:00:00.000Z");
  check("re-saving a job that is already on settles nothing", setJobEnabled(on, name, true).skippedCatchup === false);
  check("a second 'on' keeps the date", on.store.onSince(name) === "2001-01-01T00:00:00.000Z");
  setJobEnabled(on, name, false);
  check("switching off forgets on-since", on.store.onSince(name) === null);
  setJobEnabled(on, name, true);
  check("off and on again: on-since is the last switch", (on.store.onSince(name) ?? "") > "2001-01-01T00:00:00.000Z");

  // A job never seen before: switching it on creates its state row, so it
  // must be settled too, or the planner seeds now and catches up later.
  const fresh = ownedJobs(on.jobs).find((j) => j.name !== name && on.store.getJobState(j.name) == null && !isJobEnabled(on, j));
  if (fresh) {
    acquireLock(on.lockPath, "held-by-test");
    setJobEnabled(on, fresh.name, true);
    releaseLock(on.lockPath);
    const [p] = planRuns([findJob(on, fresh.name)!], on.store, new Date(), () => true);
    check("switching on a never-seen job leaves nothing to catch up", p.reason === "handled" || p.reason === "seed", `${fresh.name}: ${p.reason}`);
    check("switching on a never-seen job runs nothing", on.store.recentRuns(fresh.name, 1000).every((r) => r.status === "skipped"));
  } else {
    check("a job that is off and never seen exists to test with", false, "none found");
  }
  on.close();
  rmSync(onDir, { recursive: true, force: true });
}

// --- 5. in-process serial queue: co-fired jobs run back-to-back, none dropped ---
const q = createSerialQueue();
const order: number[] = [];
const slow = q.enqueue(async () => {
  await new Promise((r) => setTimeout(r, 25));
  order.push(1);
});
const fast = q.enqueue(async () => {
  order.push(2);
});
await Promise.all([slow, fast]);
check("serial queue runs co-fired tasks back-to-back in order (none dropped)", order.join(",") === "1,2");

// --- 6. localDateInTz: job-local day, not UTC, near midnight ---
check("localDateInTz uses the job tz (21:00Z + Yerevan -> next day)", localDateInTz("Asia/Yerevan", new Date("2026-06-10T21:00:00Z")) === "2026-06-11");
check("localDateInTz UTC baseline", localDateInTz("UTC", new Date("2026-06-10T21:00:00Z")) === "2026-06-10");

// --- 7. module discovery: manifests, placement checks, duplicate names (hermetic) ---
{
  const root = mkdtempSync(join(tmpdir(), "dodd-modules-"));
  const job = (mod: string, folder: string, cfg: string, files: Record<string, string> = {}) => {
    const dir = join(root, mod, "jobs", folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "config.yaml"), cfg);
    for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, f), body);
  };
  const nodeCfg = (name: string, script: string) =>
    `name: ${name}\ndisplay: {name: X, label: X, color: "#000"}\nfrequency: daily\ntime: "09:00"\ntimezone: UTC\n` +
    `runner: node\nmodel: none\nexec: {command: node, args: ["${script}"], base: job}\noutputs: [x]\nmanagedBy: jobs\n`;
  const claudeCfg = (name: string) =>
    `name: ${name}\ndisplay: {name: X, label: X, color: "#000"}\nfrequency: daily\ntime: "09:00"\ntimezone: UTC\n` +
    `runner: claude\nmodel: default\nallowedTools: [Read]\noutput: x\nmanagedBy: jobs\n`;
  mkdirSync(join(root, "alpha"), { recursive: true });
  writeFileSync(join(root, "alpha", "dodd.module.yaml"), "name: alpha\nconfig:\n  channel: {required: true}\n");
  job("alpha", "ok-node", nodeCfg("ok-node", "run.mjs"), { "run.mjs": "" });
  job("alpha", "ok-claude", claudeCfg("ok-claude"), { "prompt.md": "hi" });
  job("alpha", "wrong-folder", nodeCfg("other-name", "run.mjs"), { "run.mjs": "" });
  job("alpha", "no-prompt", claudeCfg("no-prompt"));
  job("alpha", "no-script", nodeCfg("no-script", "missing.mjs"));
  mkdirSync(join(root, "beta"), { recursive: true });
  writeFileSync(join(root, "beta", "dodd.module.yaml"), "name: beta\n");
  job("beta", "ok-node", nodeCfg("ok-node", "run.mjs"), { "run.mjs": "" }); // duplicate job name
  mkdirSync(join(root, "gamma"), { recursive: true });
  writeFileSync(join(root, "gamma", "dodd.module.yaml"), "name: not-gamma\n"); // folder/manifest mismatch

  const d = discoverModules({ moduleRoots: [root], codeRoot: root });
  const names = d.jobs.map((j) => `${j.module}/${j.name}`).sort().join(",");
  const errorFor = (s: string) => d.errors.some((e) => e.message.includes(s));
  check("discoverModules loads manifests in order (alpha, beta)", d.modules.map((m) => m.name).join(",") === "alpha,beta");
  check("discoverModules keeps only well-placed jobs, first module wins", names === "alpha/ok-claude,alpha/ok-node", names);
  check("job folder must match its name", errorFor("does not match the job name"));
  check("claude job needs prompt.md", errorFor("needs") && errorFor("prompt.md"));
  check("node job's script must exist (base: job)", errorFor("exec script does not exist"));
  check("duplicate job name across modules is an error", errorFor("is also defined at"));
  check("module folder must match its manifest name", errorFor("does not match its manifest name"));
  check("discovered job records its module and folder", d.jobs.find((j) => j.name === "ok-node")?.defDir === join(root, "alpha", "jobs", "ok-node"));
  const okNode = d.jobs.find((j) => j.name === "ok-node")!;
  check("exec base: job resolves cwd to the definition folder", buildNodeInvocation(okNode, { repoRoot: "/elsewhere" }).cwd === okNode.defDir);

  // --- 7a. pre-rename names (core 0.2.0): old manifests, config file, state folder, env ---
  {
    const legacyRoot = mkdtempSync(join(tmpdir(), "dodd-legacy-"));
    mkdirSync(join(legacyRoot, "old", "jobs", "old-job"), { recursive: true });
    writeFileSync(join(legacyRoot, "old", "jarvis.module.yaml"), "name: old\n");
    writeFileSync(join(legacyRoot, "old", "jobs", "old-job", "config.yaml"), nodeCfg("old-job", "run.mjs"));
    writeFileSync(join(legacyRoot, "old", "jobs", "old-job", "run.mjs"), "");
    mkdirSync(join(legacyRoot, "twice"), { recursive: true });
    writeFileSync(join(legacyRoot, "twice", "jarvis.module.yaml"), "name: twice\n");
    writeFileSync(join(legacyRoot, "twice", "dodd.module.yaml"), "name: twice\n");
    const ld = discoverModules({ moduleRoots: [legacyRoot], codeRoot: legacyRoot });
    check("an old manifest alone contributes no module or job", !ld.modules.some((m) => m.name === "old") && !ld.jobs.some((j) => j.name === "old-job"));
    check("a Dodd manifest loads even alongside an old one", ld.modules.some((m) => m.name === "twice") && ld.errors.length === 0, JSON.stringify(ld.errors));

    const oldWs = mkdtempSync(join(tmpdir(), "dodd-oldws-"));
    mkdirSync(join(oldWs, ".jarvis"), { recursive: true });
    writeFileSync(join(oldWs, "jarvis.config.yaml"), "jobs:\n  old-job:\n    enabled: false\n");
    check("JARVIS_HOME alone leaves the code root selected", resolveWorkspace(legacyRoot, { JARVIS_HOME: oldWs }).root === legacyRoot);
    const oldPaths = resolveWorkspace(legacyRoot, { DODD_HOME: oldWs, JARVIS_HOME: legacyRoot });
    check("DODD_HOME selects the workspace even with JARVIS_HOME present", oldPaths.root === oldWs);
    check("only .dodd is selected for state", oldPaths.stateDir === join(oldWs, ".dodd"));
    check("the old config is ignored", !loadWorkspaceConfig(oldWs).exists);
    writeJobEnabled(oldWs, "old-job", true);
    check("writes use the Dodd config", loadWorkspaceConfig(oldWs).config.jobs?.["old-job"]?.enabled === true);
    check("old files are left alone", readFileSync(join(oldWs, "jarvis.config.yaml"), "utf8") === "jobs:\n  old-job:\n    enabled: false\n");
    rmSync(legacyRoot, { recursive: true, force: true });
    rmSync(oldWs, { recursive: true, force: true });
  }

  // --- 7a'. requires.core: a module outside its core range is skipped and reported ---
  {
    const vRoot = mkdtempSync(join(tmpdir(), "dodd-coreversion-"));
    const vmod = (name: string, range: string) => {
      mkdirSync(join(vRoot, name, "jobs", `${name}-job`), { recursive: true });
      writeFileSync(join(vRoot, name, "dodd.module.yaml"), `name: ${name}\nrequires:\n  core: "${range}"\n`);
      writeFileSync(join(vRoot, name, "jobs", `${name}-job`, "config.yaml"), nodeCfg(`${name}-job`, "run.mjs"));
      writeFileSync(join(vRoot, name, "jobs", `${name}-job`, "run.mjs"), "");
    };
    vmod("fits", ">=0.3.0 <0.5.0");
    vmod("newer", ">=0.4.0");
    vmod("garbled", "about 0.3");
    writeFileSync(join(vRoot, "package.json"), JSON.stringify({ version: "0.3.1" }));
    const vd = discoverModules({ moduleRoots: [vRoot], codeRoot: vRoot });
    check("a module whose requires.core fits this core is discovered", vd.jobs.some((j) => j.name === "fits-job"));
    check("a module needing a newer core is skipped with a reason", !vd.jobs.some((j) => j.name === "newer-job") && vd.errors.some((e) => e.message.includes("needs core >=0.4.0, this core is 0.3.1")));
    check("a malformed requires.core range is an error, not a crash", vd.errors.some((e) => e.message.includes("requires.core: not a version comparator")));
    const unversioned = listModules([vRoot]);
    check("without a known core version requires.core is not checked", unversioned.modules.length === 3);
    rmSync(vRoot, { recursive: true, force: true });
  }

  // --- 7b. dashboard contributions: parsed apart from jobs, a bad one never drops jobs ---
  const contribRoot = mkdtempSync(join(tmpdir(), "dodd-contrib-"));
  const mod = (name: string, manifestRest: string) => {
    mkdirSync(join(contribRoot, name, "jobs", `${name}-job`), { recursive: true });
    writeFileSync(join(contribRoot, name, "dodd.module.yaml"), `name: ${name}\n${manifestRest}`);
    writeFileSync(join(contribRoot, name, "jobs", `${name}-job`, "config.yaml"), nodeCfg(`${name}-job`, "run.mjs"));
    writeFileSync(join(contribRoot, name, "jobs", `${name}-job`, "run.mjs"), "");
  };
  mod(
    "good",
    "contributes:\n  inbound:\n    - {id: alpha, label: Alpha, reader: rows-file, cache: a/b.json, renderer: jira}\n    - {id: Bad Id, label: X, reader: r, renderer: r}\n" +
      "  overview:\n    - {id: alpha-tile, title: Alpha, tile: tickets, source: alpha, action: {label: Go, href: /x}}\n" +
      "  attention:\n    - {id: alpha-rule, rule: review-requests, source: alpha}\n    - {id: bad-rule, rule: x, severity: loud}\n" +
      "  pages:\n    - {id: builds, label: Builds, order: 10, sources: [alpha]}\n    - {id: empty, label: Empty, sources: []}\n",
  );
  mod("broken", "contributes: [not, a, mapping]\n");
  mod("future", "contributes:\n  widgets: []\n");
  const cd = discoverModules({ moduleRoots: [contribRoot], codeRoot: contribRoot });
  const jobsOf = cd.jobs.map((j) => j.name).sort().join(",");
  check("a module with broken contributes still has its jobs discovered", jobsOf === "broken-job,future-job,good-job", jobsOf);
  check("contributes problems are not job discovery errors", cd.errors.length === 0, JSON.stringify(cd.errors));
  const listed = listModules([contribRoot]);
  const byMod = (n: string) => moduleContributions(listed.modules.find((m) => m.name === n)!);
  const good = byMod("good");
  const probs = (c: ReturnType<typeof byMod>, kind: string) => c.problems.filter((p) => p.kind === kind).map((p) => p.message);
  check("valid inbound declaration parsed, invalid one reported", good.inbound.map((s) => s.id).join(",") === "alpha" && probs(good, "inbound").length === 1 && probs(good, "inbound")[0].includes("contributes.inbound[1]"), JSON.stringify(good));
  check("overview tile parsed", good.overview.length === 1 && good.overview[0].action?.href === "/x" && probs(good, "overview").length === 0);
  check("attention: valid rule parsed, invalid one reported under its own kind", good.attention.map((a) => a.id).join(",") === "alpha-rule" && probs(good, "attention").length === 1 && probs(good, "attention")[0].includes("contributes.attention[1]"), JSON.stringify(good.problems));
  check("pages: a page with sources parsed, one with none reported", good.pages.map((p) => `${p.id}:${p.sources.join("+")}`).join(",") === "builds:alpha" && probs(good, "pages").length === 1 && probs(good, "pages")[0].includes("contributes.pages[1]"), JSON.stringify(good.pages));
  check("non-mapping contributes is one problem, no sources", byMod("broken").inbound.length === 0 && byMod("broken").problems[0]?.message.includes("must be a mapping"));
  check("unknown contribution kind is reported, not fatal", byMod("future").problems[0]?.message.includes("unknown contribution 'widgets'"));
  check("listModules reads manifests without job configs", listed.modules.map((m) => m.name).join(",") === "broken,future,good");
  rmSync(contribRoot, { recursive: true, force: true });

  // --- 8. prompt templating (hermetic: temp workspace config and jobs dir) ---
  const okClaude = d.jobs.find((j) => j.name === "ok-claude")!;
  const wsDir = mkdtempSync(join(tmpdir(), "dodd-render-ws-"));
  const rctx = (extra = "") => {
    writeFileSync(join(wsDir, "dodd.config.yaml"), `identity: {name: Pat}\nmodules:\n  alpha:\n    config:\n      channel: general\n${extra}`);
    return { workspaceRoot: wsDir, jobsDir: join(wsDir, ".dodd", "jobs"), modules: d.modules, date: "2026-10-21" };
  };
  const promptFile = join(okClaude.defDir, "prompt.md");
  writeFileSync(promptFile, "Hi {{workspace.identity.name}}, read #{{ config.channel }} on {{date}}. Keep {literal} and {{other}}.\r\nend");
  const r1 = renderPrompt(okClaude, rctx());
  check("render fills config, workspace and date; leaves other braces", r1.text.startsWith("Hi Pat, read #general on 2026-10-21. Keep {literal} and {{other}}."), r1.text);
  check("rendered prompt is written under .dodd/jobs/prompts, path relative to the workspace", r1.promptPath === ".dodd/jobs/prompts/ok-claude.md" && readFileSync(join(wsDir, r1.promptPath), "utf8") === r1.text);
  writeFileSync(promptFile, "list:\r\n{{config.multi}}\r\nend");
  const r2 = renderPrompt(okClaude, rctx("      multi: |-\n        - a\n        - b\n"));
  check("multi-line values take the template's CRLF endings", r2.text === "list:\r\n- a\r\n- b\r\nend", JSON.stringify(r2.text));
  writeFileSync(promptFile, "needs {{config.nope}} and {{workspace.identity.email}}");
  let missingMsg = "";
  try {
    renderPrompt(okClaude, rctx());
  } catch (e) {
    missingMsg = (e as Error).message;
  }
  check("missing values fail with every one listed", missingMsg.includes("config.nope") && missingMsg.includes("workspace.identity.email"), missingMsg);
  writeFileSync(promptFile, "plain prompt");
  const r3 = renderPrompt(okClaude, rctx());
  check("a prompt with no placeholders is used as-is (no copy)", r3.promptPath === null && r3.text === "plain prompt");
  writeFileSync(join(wsDir, "dodd.config.yaml"), "identity: {name: Pat}\n"); // required alpha.channel now unset
  let requiredMsg = "";
  try {
    renderPrompt(okClaude, { workspaceRoot: wsDir, jobsDir: join(wsDir, "j"), modules: d.modules, date: "2026-10-21" });
  } catch (e) {
    requiredMsg = (e as Error).message;
  }
  check("a required module field that is unset fails even if the prompt does not use it", requiredMsg.includes("config.channel"), requiredMsg);

  // executeJob records a render failure as a failed run without spawning anything.
  writeFileSync(promptFile, "needs {{config.nope}}");
  const rstore = openRunStore(join(wsDir, "rs.db"));
  let storeN = 0;
  const extraStores: ReturnType<typeof openRunStore>[] = [];
  const rstore2 = () => {
    const s = openRunStore(join(wsDir, `rs-${++storeN}.db`));
    extraStores.push(s);
    return s;
  };
  let spawned = false;
  const res = await executeJob(okClaude, "manual", {
    store: rstore,
    repoRoot: root,
    logDir: join(wsDir, "logs"),
    lockPath: join(wsDir, "jobs.lock"),
    runner: async () => {
      spawned = true;
      throw new Error("should not run");
    },
    render: { workspaceRoot: wsDir, jobsDir: join(wsDir, "j"), modules: d.modules },
  });
  check(
    "executeJob: unresolved prompt -> failed run, nothing spawned, reason recorded",
    !spawned && res?.status === "failed" && (rstore.getLastRun("ok-claude")?.error ?? "").includes("config.nope"),
  );
  check("executeJob: a run whose preparation refuses is the outcome 'refused', not 'failed'", runOutcome(rstore.getLastRun("ok-claude")!) === "refused");
  // Outcomes kept apart (plan 2.5): every recorded reason the store and scheduler write.
  const outcomeCases: [Parameters<typeof runOutcome>[0], string][] = [
    [{ status: "success", error: null }, "completed"],
    [{ status: "running", error: null }, "running"],
    [{ status: "failed", error: "exit 1" }, "failed"],
    [{ status: "failed", error: "timed out" }, "failed"],
    [{ status: "failed", error: "interrupted: scheduler exited before recording the outcome" }, "interrupted"],
    [{ status: "failed", error: "interrupted: no finishRun (likely crash/reboot)" }, "interrupted"],
    [{ status: "failed", error: "cancelled during scheduler shutdown" }, "interrupted"],
    [{ status: "failed", error: "refused: capability chat.read is not mapped" }, "refused"],
    [{ status: "skipped", error: "paused (scheduled jobs are paused on the System page)" }, "missed"],
    [{ status: "skipped", error: "resumed after a pause; the fire at 2026-12-01T09:00:00.000Z is not run" }, "missed"],
    [{ status: "skipped", error: "biweekly off-week (ISO week parity)" }, "skipped"],
  ];
  for (const [run, want] of outcomeCases) check(`runOutcome: ${run.status} '${run.error ?? ""}' -> ${want}`, runOutcome(run) === want, runOutcome(run));
  // A scheduled run the stopping scheduler cuts short (owner decision, plan 2.5):
  // holding the lease it is recorded once as interrupted and counts as handled, so it
  // is never re-run automatically; without the lease the cancellation is retried.
  {
    const slot = "2026-12-01T09:00:00.000Z";
    const cutShort = async (interruptOnAbort: boolean, { scheduledAt = slot as string | null, error = "cancelled during scheduler shutdown", cancelled = true, cleanupError = undefined as string | undefined, aborted = true } = {}) => {
      const store = rstore2();
      const stop = new AbortController();
      const running = executeJob(okClaude, scheduledAt ? "cron" : "manual", {
        store,
        repoRoot: root,
        logDir: join(wsDir, "logs"),
        lockPath: join(wsDir, `cut-${interruptOnAbort}.lock`),
        scheduledAt: scheduledAt ?? undefined,
        signal: stop.signal,
        interruptOnAbort,
        runner: async (_cfg, _ctx, opts) => {
          if (aborted) await new Promise<void>((done) => (opts.signal?.aborted ? done() : opts.signal?.addEventListener("abort", () => done(), { once: true })));
          return { status: "failed", exitCode: null, durationMs: 1, logPath: "", timedOut: false, isError: null, tokensEstimate: 0, costUsd: 0, permissionDenials: [], degraded: false, error, cancelled, cleanupError } as RunResult;
        },
      });
      if (aborted) setTimeout(() => stop.abort(), 20);
      await running;
      const runs = store.recentRuns("ok-claude");
      return { runs, handled: store.isHandledForPeriod("ok-claude", slot) };
    };
    const owned = await cutShort(true);
    check(
      "a lease-owned scheduled run cut short by a stop: one row, interrupted, handled (never re-run)",
      owned.runs.length === 1 && runOutcome(owned.runs[0]) === "interrupted" && (owned.runs[0].error ?? "").startsWith("interrupted:") && owned.handled,
      JSON.stringify(owned.runs.map((r) => [r.status, r.error])),
    );
    const plain = await cutShort(false);
    check(
      "not lease-owned (standalone `jobs start`): the cancellation keeps its reason and is retried",
      plain.runs.length === 1 && plain.runs[0].error === "cancelled during scheduler shutdown" && !plain.handled,
    );
    // Owner decision (2026-12-09): a stop that cancels the run and then cannot verify the
    // process tree ended records it interrupted and handled (never re-run: a re-run could
    // overlap leftover processes), with a visible "cleanup not verified" warning.
    const unverified = "could not verify Windows job process tree cleanup";
    const unclean = await cutShort(true, { error: unverified, cleanupError: unverified });
    check(
      "a lease-owned run a stop cancelled with its cleanup not verified: interrupted, handled, flagged",
      unclean.runs.length === 1 && runOutcome(unclean.runs[0]) === "interrupted" && unclean.handled && cleanupNotVerified(unclean.runs[0]) && /cleanup not verified/.test(unclean.runs[0].error ?? ""),
      JSON.stringify(unclean.runs.map((r) => r.error)),
    );
    // Outside a stop, the same cleanup error is a failure (retried once at the next boot).
    const own = await cutShort(true, { error: unverified, cleanupError: unverified, cancelled: false, aborted: false });
    check("a cleanup error outside a stop stays failed with its reason", own.runs[0]?.error === unverified && runOutcome(own.runs[0]) === "failed" && !own.handled && !cleanupNotVerified(own.runs[0]));
    // During a stop, a run that failed on its own (not cancelled) and a spawn error stay failed.
    const selfFail = await cutShort(true, { error: "exit 1", cancelled: false });
    check("a run that failed on its own during a stop stays failed", selfFail.runs[0]?.error === "exit 1" && !selfFail.handled);
    const spawnFail = await cutShort(true, { error: "spawn ENOENT", cancelled: true });
    check("a spawn error during a stop stays failed", spawnFail.runs[0]?.error === "spawn ENOENT" && !spawnFail.handled);
    // A manual run has no slot to hand over: even under the lease it keeps the cancellation.
    const manual = await cutShort(true, { scheduledAt: null });
    check(
      "a manual run cancelled by a lease-owning scheduler's stop keeps `cancelled during scheduler shutdown`",
      manual.runs.length === 1 && manual.runs[0].trigger === "manual" && manual.runs[0].error === "cancelled during scheduler shutdown",
      JSON.stringify(manual.runs.map((r) => [r.trigger, r.error])),
    );
  }
  // Who settles an unfinished run (plan 2.5): "Run now" runs in the dashboard, the
  // scheduler in its own process. A row whose job holds the run lock in a live
  // process is in flight and is never settled; the dashboard settles stale manual
  // rows when it starts and leaves scheduled rows to the scheduler.
  {
    const store = rstore2();
    const lockPath = join(wsDir, "owner.lock");
    const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { stdio: "ignore" });
    writeFileSync(lockPath, JSON.stringify({ pid: holder.pid, startedAt: new Date().toISOString(), label: "live-job" }));
    const live = store.startRun({ jobName: "live-job", trigger: "manual" });
    const staleManual = store.startRun({ jobName: "dead-job", trigger: "manual" });
    const staleScheduled = store.startRun({ jobName: "dead-job", trigger: "cron", scheduledAt: "2026-12-01T08:00:00.000Z" });
    const status = (id: number) => store.getRun(id)?.status;
    const web = reconcileStaleManualRuns({ store, lockPath } as unknown as JobsService);
    check(
      "dashboard boot: settles a stale manual run, leaves the live one and every scheduled run",
      web === 1 && status(live) === "running" && status(staleManual) === "failed" && status(staleScheduled) === "running" && runOutcome(store.getRun(staleManual)!) === "interrupted",
      JSON.stringify({ web, live: status(live), staleManual: status(staleManual), staleScheduled: status(staleScheduled) }),
    );
    store.reconcileInterruptedRuns(undefined, true, { liveJob: liveRunJob(lockPath) });
    check(
      "scheduler boot: a manual run whose owner is alive (it holds the run lock) is left running",
      status(live) === "running" && status(staleScheduled) === "failed",
      JSON.stringify({ live: status(live), staleScheduled: status(staleScheduled) }),
    );
    holder.kill("SIGKILL");
    for (let i = 0; i < 100 && liveRunJob(lockPath) !== null; i++) await new Promise((r) => setTimeout(r, 50));
    store.reconcileInterruptedRuns(undefined, true, { liveJob: liveRunJob(lockPath) });
    check("once its owner is gone, the next boot settles that run", status(live) === "failed", String(status(live)));
  }
  // The reviewer's repro: a lock left by a hard-killed scheduler whose pid now belongs
  // to an unrelated live process. The process started after the lock was taken, so it
  // is not the holder: the run is settled and a boot clears the lock.
  {
    const store = rstore2();
    const lockPath = join(wsDir, "reused.lock");
    const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 300));
    writeFileSync(lockPath, JSON.stringify({ pid: other.pid, startedAt: new Date(Date.now() - 5 * 60_000).toISOString(), label: "alpha" }));
    const row = store.startRun({ jobName: "alpha", trigger: "cron", scheduledAt: "2026-12-01T07:00:00.000Z" });
    const liveJob = liveRunJob(lockPath);
    const settled = store.reconcileInterruptedRuns(undefined, true, { liveJob });
    const cleared = clearStaleLock(lockPath, undefined, { verifyHolder: true });
    check(
      "a lock whose pid was reused by a later process: the run is settled and a boot clears the lock",
      liveJob === null && settled === 1 && store.getRun(row)?.status === "failed" && !!cleared,
      JSON.stringify({ liveJob, settled, cleared: !!cleared, otherStart: processStartMs(other.pid ?? 0) }),
    );
    other.kill("SIGKILL");
    // The reviewer's in-process case: the dashboard runs Run now in its own process and its
    // embedded scheduler starts (standby -> owner) while that run holds the lock.
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), label: "beta" }));
    const inFlight = store.startRun({ jobName: "beta", trigger: "manual" });
    const own = liveRunJob(lockPath);
    const ownSettled = store.reconcileInterruptedRuns(undefined, true, { liveJob: own });
    const ownCleared = clearStaleLock(lockPath, undefined, { verifyHolder: true });
    check(
      "a lock held by this process (an in-process Run now) stays held at a scheduler start: run kept, lock kept",
      own === "beta" && ownSettled === 0 && store.getRun(inFlight)?.status === "running" && ownCleared === null && existsSync(lockPath),
      JSON.stringify({ own, ownSettled, status: store.getRun(inFlight)?.status, cleared: !!ownCleared }),
    );
  }
  // --- 9. capabilities: mapped -> appended tool IDs; unmapped -> failed before spawn ---
  const capJob = { ...okClaude, capabilities: ["chat.read"] } as JobConfig;
  writeFileSync(promptFile, "plain prompt");
  writeFileSync(join(wsDir, "dodd.config.yaml"), "modules: {alpha: {config: {channel: x}}}\ncapabilities:\n  chat.read: mcp__test__read\n");
  check("resolveCapabilities maps logical names to tool IDs", resolveCapabilities(capJob, wsDir).join(",") === "mcp__test__read");
  let seenTools = "";
  await executeJob(capJob, "manual", {
    store: rstore2(),
    repoRoot: root,
    logDir: join(wsDir, "logs2"),
    lockPath: join(wsDir, "jobs2.lock"),
    runner: async (_cfg, ctx) => {
      seenTools = (ctx.extraAllowedTools ?? []).join(",");
      return { status: "success", exitCode: 0, durationMs: 1, logPath: "", timedOut: false, isError: null, tokensEstimate: 0, costUsd: 0, permissionDenials: [], degraded: false };
    },
    render: { workspaceRoot: wsDir, jobsDir: join(wsDir, "j"), modules: d.modules },
  });
  check("executeJob hands the mapped tool IDs to the runner", seenTools === "mcp__test__read", seenTools);
  writeFileSync(join(wsDir, "dodd.config.yaml"), "modules: {alpha: {config: {channel: x}}}\n");
  let capSpawned = false;
  const s3 = rstore2();
  const capRes = await executeJob(capJob, "manual", {
    store: s3,
    repoRoot: root,
    logDir: join(wsDir, "logs3"),
    lockPath: join(wsDir, "jobs3.lock"),
    runner: async () => {
      capSpawned = true;
      throw new Error("should not run");
    },
    render: { workspaceRoot: wsDir, jobsDir: join(wsDir, "j"), modules: d.modules },
  });
  check(
    "executeJob: unmapped capability -> failed run, nothing spawned, capability named",
    !capSpawned && capRes?.status === "failed" && (s3.getLastRun("ok-claude")?.error ?? "").includes("chat.read"),
  );
  rstore.close();
  for (const s of extraStores) s.close();
  rmSync(wsDir, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
}

// A job may only use capabilities its module declares.
{
  const root = mkdtempSync(join(tmpdir(), "dodd-caps-"));
  mkdirSync(join(root, "m", "jobs", "j"), { recursive: true });
  writeFileSync(join(root, "m", "dodd.module.yaml"), "name: m\nrequires: {capabilities: [chat.read]}\n");
  writeFileSync(
    join(root, "m", "jobs", "j", "config.yaml"),
    `name: j\ndisplay: {name: X, label: X, color: "#000"}\nfrequency: daily\ntime: "09:00"\ntimezone: UTC\n` +
      `runner: claude\nmodel: default\nallowedTools: [Read]\ncapabilities: [chat.read, chat.write]\noutput: x\nmanagedBy: jobs\n`,
  );
  writeFileSync(join(root, "m", "jobs", "j", "prompt.md"), "hi");
  const dd = discoverModules({ moduleRoots: [root], codeRoot: root });
  check(
    "a job using a capability its module does not declare is an error",
    dd.jobs.length === 0 && dd.errors.some((e) => e.message.includes("chat.write")),
  );
  rmSync(root, { recursive: true, force: true });
}

// --- parity: diffing two snapshots ---
{
  const job = (over: Partial<JobSnapshot> = {}): JobSnapshot => ({ runner: "claude", managedBy: "jobs", enabled: true, cron: "0 9 * * *", bin: "claude", args: ["-p", "x"], allowedTools: ["Read"], prompt: "abc", ...over });
  const a: Snapshot = { version: 1, takenAt: "t1", jobs: { one: job(), two: job({ runner: "node", prompt: null }) } };
  check("parity: identical snapshots have no differences", diffSnapshots(a, { ...a, takenAt: "t2" }).length === 0);
  const b: Snapshot = { version: 1, takenAt: "t2", jobs: { one: job({ allowedTools: ["Read", "Write"], prompt: "abd" }), three: job() } };
  const d = diffSnapshots(a, b);
  check(
    "parity: changed tools and prompt, a removed and an added job are each reported",
    d.some((x) => x.job === "one" && x.field === "allowedTools") && d.some((x) => x.job === "one" && x.field === "prompt") && d.some((x) => x.job === "two" && x.field === "removed") && d.some((x) => x.job === "three" && x.field === "added") && d.length === 4,
    JSON.stringify(d),
  );
}

// --- the real scheduler under the scheduler lease: startup failure, stop and lease loss ---
{
  const hdir = mkdtempSync(join(tmpdir(), "jobs-handover-"));
  try {
    await handoverChecks(hdir, check);
  } catch (e) {
    check("handover checks ran to completion", false, (e as Error).stack ?? String(e));
  } finally {
    try {
      rmSync(hdir, { recursive: true, force: true });
    } catch {
      /* a job child may still be releasing a file on Windows; the temp folder is disposable */
    }
  }
}

console.log(`\n${pass}/${total} services/jobs checks passed`);
process.exit(pass === total ? 0 : 1);
