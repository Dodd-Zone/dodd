// Lifecycle self-test against a throwaway temp DB (never the live run-state.db).
// Asserts the semantics the scheduler depends on — especially that a SKIP counts
// as "period handled" while a FAILED/interrupted run does not.
//
//   pnpm --filter @dodd/run-state selftest

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openRunStore } from "./store.ts";

const dir = mkdtempSync(join(tmpdir(), "runstate-"));
const store = openRunStore(join(dir, "rs.db"));

let pass = 0;
let total = 0;
function check(name: string, cond: boolean): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}`);
}

try {
  // --- period 1: a normal successful run ---
  const r1 = store.startRun({ jobName: "demo", trigger: "cron", startedAt: "2026-06-10T09:00:00Z" });
  check("running run is not yet handled", store.isHandledForPeriod("demo", "2026-06-10T00:00:00Z") === false);
  store.finishRun(r1, { status: "success", exitCode: 0, durationMs: 1200, logPath: "demo.log", endedAt: "2026-06-10T09:00:30Z" });
  check("success counts as handled for its period", store.isHandledForPeriod("demo", "2026-06-10T00:00:00Z") === true);
  const successStamp = store.getJobState("demo")?.lastSuccessAt;
  check("last_success_at set on success", successStamp === "2026-06-10T09:00:30Z");
  check("last_run_id points at the success run", store.getJobState("demo")?.lastRunId === r1);

  // --- period 2: a deliberate skip (e.g. odd ISO week) ---
  const skipId = store.recordSkip({ jobName: "demo", trigger: "catchup", reason: "odd ISO week", at: "2026-06-17T09:00:00Z" });
  check("skip is now the latest run", store.getLastRun("demo")?.id === skipId);
  check("skip has terminal status 'skipped'", store.getLastRun("demo")?.status === "skipped");
  check("SKIP counts as handled for its period (no refire)", store.isHandledForPeriod("demo", "2026-06-17T00:00:00Z") === true);
  check("last_success_at UNCHANGED by skip", store.getJobState("demo")?.lastSuccessAt === successStamp);

  // --- crash/reboot: a 'running' row left behind, then reconciled ---
  const r3 = store.startRun({ jobName: "demo2", trigger: "cron", startedAt: "2026-06-10T09:00:00Z" });
  check("orphan running run is not handled", store.isHandledForPeriod("demo2", "2026-06-10T00:00:00Z") === false);
  const n = store.reconcileInterruptedRuns();
  check("reconcile marked exactly 1 interrupted run", n === 1);
  check("reconciled run is now 'failed'", store.getRun(r3)?.status === "failed");
  check("FAILED run is NOT handled (will re-run)", store.isHandledForPeriod("demo2", "2026-06-10T00:00:00Z") === false);

  // --- a failed slot is tried once more, at the next start, and not at every start ---
  const slot = "2026-06-10T09:00:00.000Z";
  const failed = (jobName: string, trigger: "cron" | "catchup", error: string) =>
    store.finishRun(store.startRun({ jobName, trigger, scheduledAt: slot }), { status: "failed", error });
  failed("fails", "cron", "exit 1");
  check("a slot that failed once is tried again", store.isHandledForPeriod("fails", slot) === false);
  store.recordBusyRefusal({ jobName: "fails", trigger: "catchup", scheduledAt: slot });
  store.finishRun(store.startRun({ jobName: "fails", trigger: "manual" }), { status: "failed", error: "exit 1" });
  check("a try that found the lock busy, and Run now, are not the second try", store.isHandledForPeriod("fails", slot) === false);
  failed("fails", "catchup", "exit 1");
  check("a slot that failed twice is done", store.isHandledForPeriod("fails", slot) === true);
  for (const trigger of ["cron", "catchup"] as const) failed("unset", trigger, "refused: a value is missing");
  check("two refusals for a missing value leave the slot open: nothing was started", store.isHandledForPeriod("unset", slot) === false);
  check("the job's next slot is open", store.isHandledForPeriod("fails", "2026-06-11T09:00:00.000Z") === false);

  // --- a finished run is on the disk before the next step: after a power cut it isn't run again ---
  const connections = new Set<Database.Database>();
  const { pragma } = Database.prototype;
  Database.prototype.pragma = function (this: Database.Database, ...args: Parameters<typeof pragma>) {
    connections.add(this);
    return pragma.apply(this, args);
  };
  try {
    openRunStore(join(dir, "flushed.db"));
  } finally {
    Database.prototype.pragma = pragma;
  }
  const [opened] = connections;
  check("each commit of the run history is flushed to the disk (synchronous = FULL)", opened?.pragma("synchronous", { simple: true }) === 2);
  opened?.close();

  // --- enabled precedence: config default vs runtime override ---
  check("enabled falls back to config default when no override", store.isEnabled("demo", true) === true);
  store.setEnabled("demo", false);
  check("runtime override wins over config default", store.isEnabled("demo", true) === false);
  store.setEnabled("demo", null);
  check("clearing override falls back to config default again", store.isEnabled("demo", true) === true);

  check("a job never switched has no on-since", store.onSince("demo6") === null);
  store.setOnSince("demo6", "2026-09-01T00:00:00Z");
  store.setOnSince("demo6", "2026-09-03T00:00:00Z");
  check("on-since is the last one set", store.onSince("demo6") === "2026-09-03T00:00:00Z");
  store.setOnSince("demo6", null);
  check("switching off forgets it", store.onSince("demo6") === null);

  // --- mixed timestamp precision (the production seam) ---
  // Stored startedAt always has millis (toISOString); a caller's period boundary
  // may not. A lexicographic compare would read the run as "before" the equal
  // boundary and double-fire; epoch comparison must treat them as equal.
  const r4 = store.startRun({ jobName: "demo3", trigger: "cron", startedAt: "2026-07-01T09:00:00.000Z" });
  store.finishRun(r4, { status: "success", endedAt: "2026-07-01T09:00:30.000Z" });
  check("millis-stored run handled vs no-millis boundary (same instant)", store.isHandledForPeriod("demo3", "2026-07-01T09:00:00Z") === true);
  check("not handled for a later period boundary", store.isHandledForPeriod("demo3", "2026-07-08T00:00:00Z") === false);

  // --- masking: a later FAILED/manual run must NOT hide an earlier success ---
  // The period was satisfied by the success; a subsequent failure (e.g. a manual
  // re-trigger that errored) keys last_run_id to 'failed', but the period is still
  // handled. Querying the latest success/skip directly (not last_run_id) is the fix.
  const rs = store.startRun({ jobName: "demo5", trigger: "cron", startedAt: "2026-08-01T09:00:00.000Z" });
  store.finishRun(rs, { status: "success", endedAt: "2026-08-01T09:00:30.000Z" });
  const rf = store.startRun({ jobName: "demo5", trigger: "manual", startedAt: "2026-08-01T15:00:00.000Z" });
  store.finishRun(rf, { status: "failed", error: "manual re-run errored" });
  check("latest run is the failed manual run", store.getLastRun("demo5")?.status === "failed");
  check("period still handled despite later failure (no masking)", store.isHandledForPeriod("demo5", "2026-08-01T00:00:00Z") === true);

  // --- degraded: a completed-but-denied run is success yet flagged ---
  const rd = store.startRun({ jobName: "demo4", trigger: "cron", startedAt: "2026-07-01T09:00:00.000Z" });
  store.finishRun(rd, { status: "success", degraded: true, error: "1 permission denial: Edit" });
  check("degraded run persists status success", store.getRun(rd)?.status === "success");
  check("degraded run flagged degraded=true", store.getRun(rd)?.degraded === true);
  const rc = store.startRun({ jobName: "demo4", trigger: "cron", startedAt: "2026-07-08T09:00:00.000Z" });
  store.finishRun(rc, { status: "success" });
  check("clean run defaults degraded=false", store.getRun(rc)?.degraded === false);

  // --- history ---
  check("recentRuns returns demo's 2 runs (success + skip)", store.recentRuns("demo").length === 2);

  // --- cost and denied tools ---
  const ru = store.startRun({ jobName: "demo6", trigger: "cron", startedAt: "2026-09-01T09:00:00.000Z" });
  store.finishRun(ru, { status: "success", degraded: true, costUsd: 1.25, deniedTools: ["Bash", "PowerShell"] });
  check("finishRun stores cost_usd", store.getRun(ru)?.costUsd === 1.25);
  check("finishRun stores denied tools as a list", JSON.stringify(store.getRun(ru)?.deniedTools) === '["Bash","PowerShell"]');
  store.setRunUsage(ru, { costUsd: 1.25, deniedTools: ["Bash", "PowerShell"], sessionId: "s-123" });
  check("runsBySession finds a run by its claude session id", store.runsBySession().get("s-123")?.id === ru);
  check("a run with recorded cost is not missing usage", !store.runsMissingUsage().some((r) => r.id === ru));
  check("older runs without cost are listed for the backfill", store.runsMissingUsage().some((r) => r.id === rc));
  store.setRunUsage(rc, { costUsd: 0.5, deniedTools: [] });
  check("setRunUsage fills cost after the fact", store.getRun(rc)?.costUsd === 0.5 && store.getRun(rc)?.status === "success");
  check("runsSince returns only runs in the window", store.runsSince("demo6", "2026-08-31T00:00:00Z").length === 1 && store.runsSince("demo6", "2026-09-02T00:00:00Z").length === 0);
  const old = store.startRun({ jobName: "counted", trigger: "cron", startedAt: "2026-05-01T00:00:00Z" });
  store.finishRun(old, { status: "failed", endedAt: "2026-05-01T00:01:00Z" });
  store.recordBusyRefusal({ jobName: "counted", trigger: "manual", at: "2026-05-02T00:00:00Z" });
  store.recordBusyRefusal({ jobName: "counted", trigger: "manual", at: "2026-09-02T00:00:00Z" });
  const counted = store.runsForCounts("2026-09-01T00:00:00Z").filter((r) => r.jobName === "counted");
  check("runsForCounts gives the window and the last real run before it, refusals marked", JSON.stringify(counted.map((r) => [r.id === old, r.lockBusy]).sort()) === "[[false,true],[true,false]]");
} finally {
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

// --- migration: a database created before cost_usd/denied_tools gains them ---
{
  const mdir = mkdtempSync(join(tmpdir(), "runstate-mig-"));
  const path = join(mdir, "old.db");
  const old = new Database(path);
  old.exec(`CREATE TABLE job_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, job_name TEXT NOT NULL, trigger TEXT NOT NULL,
    started_at TEXT NOT NULL, ended_at TEXT, status TEXT NOT NULL, exit_code INTEGER, duration_ms INTEGER, log_path TEXT,
    tokens_estimate INTEGER, error TEXT, degraded INTEGER NOT NULL DEFAULT 0);
    INSERT INTO job_runs (job_name, trigger, started_at, ended_at, status) VALUES ('old', 'cron', '2026-01-01T00:00:00Z', '2026-01-01T00:01:00Z', 'success');`);
  old.close();
  let opened: ReturnType<typeof openRunStore> | null = null;
  try {
    opened = openRunStore(path);
    check("an old database opens (columns migrated, parity holds)", true);
    check("old rows survive the migration with null cost", opened.recentRuns("old")[0]?.costUsd === null);
    check("legacy success still handles its period by start time", opened.isHandledForPeriod("old", "2026-01-01T00:00:00Z"));
    opened.startRun({ jobName: "legacy-interrupted", trigger: "cron", startedAt: "2026-01-01T00:00:00Z" });
    opened.reconcileInterruptedRuns(undefined, true);
    check("legacy interruptions remain eligible for a retry",
      !opened.isHandledForPeriod("legacy-interrupted", "2026-01-01T00:00:00Z"));
  } catch (e) {
    check(`an old database opens (columns migrated, parity holds): ${(e as Error).message}`, false);
  } finally {
    opened?.close();
    rmSync(mdir, { recursive: true, force: true });
  }
}

console.log(`\n${pass}/${total} run-state checks passed`);
process.exit(pass === total ? 0 : 1);
