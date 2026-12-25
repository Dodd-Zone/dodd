// Scheduler role bootstrap: runs the real @dodd/jobs scheduler as its own process
// under the supervisor, instead of inside the dashboard (instrumentation.ts).
//
// Differences from `jobs start` (services/jobs/src/cli.ts), which stays unchanged:
//   - one scheduler owns dispatch per workspace: the role runs the same lease
//     controller as the dashboard's embedded scheduler (core-lib
//     embedded-scheduler.mjs, mode "supervised"). With a live owner elsewhere it
//     waits on standby, retrying every DODD_SCHEDULER_LEASE_RETRY_MS (30 s), and
//     takes over once that owner exits; it never dispatches without the lease. A
//     lost lease stops dispatch and returns to standby;
//   - it refuses to run unless the workspace pauses scheduled jobs, unless the
//     supervisor passes DODD_SUPERVISOR_ALLOW_LIVE_JOBS=1;
//   - it publishes a heartbeat the supervisor treats as readiness: ready once it
//     owns dispatch (also while boot catch-up runs, `catchingUp: true`) or waits
//     on standby (`standby: true`), not while starting;
//   - a production launcher (supervised-start.mjs) passes
//     DODD_SUPERVISOR_ALLOW_LIVE_JOBS=1; the isolated CLI does only on request;
//   - on an IPC `shutdown`, or when the parent goes away, it stops dispatching,
//     gives the running job time to finish, then cancels it if necessary. It
//     records the outcome, closes the run-state database, releases the lease and exits.
//
// Exit codes: 75 (EXIT_REFUSED_OWNED) when the lease cannot be used at all (no
// built-in node:sqlite), 78 (EXIT_REFUSED_LIVE_JOBS) for live jobs, 1 when the
// scheduler fails to start.
//
// Environment: DODD_HOME (workspace), DODD_SERVICE_TOKEN,
// DODD_SUPERVISOR_HEARTBEAT_MS, DODD_SUPERVISOR_ALLOW_LIVE_JOBS,
// DODD_SCHEDULER_LEASE_RETRY_MS, DODD_SUPERVISOR_RUN_DIR (heartbeat folder;
// default <ws>/.dodd/run), DODD_SUPERVISOR_TEST_SIGNALS (self-tests: accept a
// `test-signal` IPC message).

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EXIT_REFUSED_LIVE_JOBS, EXIT_REFUSED_OWNED, runDirOf, writeJsonAtomic } from "../service-supervisor.mjs";
import { DEFAULT_RETRY_MS, startEmbeddedScheduler } from "../../../../packages/core-lib/src/embedded-scheduler.mjs";

const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const token = process.env.DODD_SERVICE_TOKEN;
const positive = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);
const heartbeatMs = positive(process.env.DODD_SUPERVISOR_HEARTBEAT_MS, 1000);
const retryMs = positive(process.env.DODD_SCHEDULER_LEASE_RETRY_MS, DEFAULT_RETRY_MS);
const startedAt = new Date().toISOString();
const log = (line) => console.log(`[scheduler-role] ${line}`);

// Same idea as launch-strategy.mjs and dodd-mcp.mjs: register tsx from the first service
// that has it installed (the jobs package lists it as a dev dependency, MCP as a dependency).
function loadTsx() {
  for (const pkg of ["jobs", "mcp"]) {
    try {
      return createRequire(path.join(coreRoot, "services", pkg, "package.json"))("tsx/esm/api");
    } catch {
      /* try the next service */
    }
  }
  console.error("tsx is not installed for any service; run the dependency install");
  process.exit(1);
}
loadTsx().register();
const jobs = await import(pathToFileURL(path.join(coreRoot, "services", "jobs", "src", "index.ts")).href);
// The words in which System > Jobs says why a job isn't loaded, for the log. Without them it has the place only.
const { definitionProblem } = await import(pathToFileURL(path.join(coreRoot, "apps", "control-plane", "lib", "format", "invalid-file.ts")).href).catch((e) => {
  log(`the words for a job that can't be used can't be loaded (${e?.code ?? e?.name ?? "no reason given"}); this log names only its place`);
  return {};
});

const { renewDuePages } = await import(pathToFileURL(path.join(coreRoot, "packages", "project-context", "src", "page-renew.ts")).href);

const workspace = process.env.DODD_HOME;
if (!workspace) {
  console.error("DODD_HOME is not set; refusing to start");
  process.exit(EXIT_REFUSED_LIVE_JOBS);
}
const cfg = jobs.loadWorkspaceConfig(workspace);
const paused = !cfg.error && cfg.config?.scheduler?.paused === true;
if (!paused && process.env.DODD_SUPERVISOR_ALLOW_LIVE_JOBS !== "1") {
  console.error("the workspace does not pause scheduled jobs (scheduler.paused: true); refusing to run live jobs in the isolated supervisor");
  process.exit(EXIT_REFUSED_LIVE_JOBS);
}

const runDir = process.env.DODD_SUPERVISOR_RUN_DIR || runDirOf(workspace);
let handle = null;
const controller = startEmbeddedScheduler({
  workspace,
  mode: "supervised",
  env: {}, // DODD_SCHEDULER=0 is the dashboard's switch, not this role's
  retryMs,
  refreshMs: heartbeatMs,
  log,
  logError: (line) => console.error(`[scheduler-role] ${line}`),
  // startScheduler awaits boot catch-up inline (under pause nothing is fired) and
  // checks the signal before every dispatch.
  start: async (signal) => {
    // Leave time to record cancellation and close the store before the
    // supervisor's default five-second force-stop deadline.
    handle = await jobs.startScheduler({ signal, drainMs: 2_000, leaseOwned: true, describe: definitionProblem, also: (ends, line) => renewDuePages({ workspaceRoot: workspace, coreRoot, signal: ends, log: line }) });
    return handle;
  },
});

let seq = 0;
let stopping = false;
let announced = null;
const beat = (extra = {}) => {
  seq++;
  const s = controller.status();
  if (s.state === "refused") return void stop(EXIT_REFUSED_OWNED);
  if (s.state === "failed") return void stop(1);
  // Ready once it owns dispatch, not once boot catch-up has finished: a catch-up
  // run can outlast the supervisor's readiness budget, and a role stopped then
  // would leave that run interrupted (and, being reconciled, never run).
  const owner = s.state === "owner";
  const catchingUp = owner && !s.ready;
  const standby = s.state === "standby";
  const ready = owner || standby;
  if (ready && announced !== s.state) {
    announced = s.state;
    log(owner ? `ready: owns dispatch, pid ${process.pid}, paused=${paused}` : `ready on standby: ${s.message}`);
  }
  try {
    writeJsonAtomic(path.join(runDir, "scheduler.heartbeat.json"), {
      pid: process.pid,
      token,
      ready,
      standby,
      lease: s.state,
      ownerPid: s.ownerPid,
      catchingUp,
      seq,
      at: new Date().toISOString(),
      startedAt,
      paused,
      jobs: owner && s.ready && handle ? { discovered: handle.svc.jobs.length, owned: handle.svc.jobs.filter((j) => j.managedBy === "jobs").length } : null,
      ...extra,
    });
  } catch (e) {
    console.error(`heartbeat write failed: ${e.code ?? e.message}`);
  }
};

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  await controller.stop(); // no new runs; the running job is recorded; store closed; lease released
  try {
    writeJsonAtomic(path.join(runDir, "scheduler.heartbeat.json"), { pid: process.pid, token, ready: false, stopped: true, seq, at: new Date().toISOString(), startedAt });
  } catch {
    /* best effort */
  }
  log("stopped cleanly");
  process.exit(code);
}
process.on("disconnect", () => void stop(0)); // the supervisor is gone
// Ctrl-C in the launcher's window reaches every process attached to it: stop
// like a shutdown request, so the running job's outcome is recorded. Closing a
// Windows console window arrives as SIGHUP, with a few seconds before Windows ends
// the process: the same graceful stop.
process.on("SIGINT", () => void stop(0));
process.on("SIGTERM", () => void stop(0));
process.on("SIGHUP", () => void stop(0));
process.on("message", (m) => {
  if (m?.type === "shutdown") void stop(0);
  // Self-tests only: deliver a signal to this process's own handlers. On Windows another
  // process cannot send SIGINT or SIGHUP to Node (process.kill terminates it outright).
  if (m?.type === "test-signal" && process.env.DODD_SUPERVISOR_TEST_SIGNALS === "1" && ["SIGINT", "SIGTERM", "SIGHUP"].includes(m.signal)) process.emit(m.signal, m.signal);
});

const timer = setInterval(() => beat(), heartbeatMs);
beat();
