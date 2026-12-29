// Supervisor role for one pack service (v0.50 package 2.5, item 5).
//
// A pack service is a shell command a module declares (`contributes.services`). The supervisor runs
// roles as direct node children, so this wrapper is the role: it runs the service's `check` and, when
// that fails, its `prepare` (as `pack-services.mjs prepare` does), then starts `start` through the
// shell. It writes a token heartbeat while the service runs, so the supervisor can prove it owns the
// role, and on shutdown (IPC message, or the supervisor going away) it ends the service's process tree
// before it exits. A service that fails exits the role with 1, so it is restarted with back-off; one that exits
// cleanly (0) exits the role with EXIT_SERVICE_STOPPED, which the role spec treats as "stopped", not restarted.
// The heartbeat also records the service's pid and creation time, so after a hard kill of this wrapper the next
// supervisor can end a service that is provably the one this launch started (packServiceRole reclaimOrphans).
// The service's environment has this wrapper's internal keys removed.
//
// Environment (set by packServiceRole in service-roles.mjs):
//   DODD_PACK_SERVICE        JSON { id, cwd, check, prepare, start } (commands already expanded)
//   DODD_SERVICE_TOKEN       per-launch ownership token
//   DODD_SUPERVISOR_RUN_DIR  where the heartbeat is written
//   DODD_SUPERVISOR_HEARTBEAT_MS  heartbeat period (default 1000)

import { spawn, spawnSync, WITHHELD, wholeEnv } from "../../../../packages/core-lib/src/child-process.mjs";
import path from "node:path";
import { writeJsonAtomic } from "../../../../packages/core-lib/src/scheduler-lease.mjs";
import { processIdentity } from "../../pack-services.mjs";

/** Role exit code for "the service exited cleanly": the supervisor records it as stopped and does not restart it. */
export const EXIT_SERVICE_STOPPED = 76;
const INTERNAL_KEYS = ["DODD_PACK_SERVICE", "DODD_SERVICE_TOKEN", "DODD_SUPERVISOR_RUN_DIR", "DODD_SUPERVISOR_HEARTBEAT_MS", WITHHELD];
// A closed output pipe (the supervisor gone) must not crash this wrapper before it can end the service.
for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});

const service = JSON.parse(process.env.DODD_PACK_SERVICE ?? "{}");
const token = process.env.DODD_SERVICE_TOKEN ?? "";
const runDir = process.env.DODD_SUPERVISOR_RUN_DIR ?? "";
const heartbeatMs = Number(process.env.DODD_SUPERVISOR_HEARTBEAT_MS) || 1000;
const heartbeatFile = path.join(runDir, `pack-service-${service.id}.heartbeat.json`);
// The supervisor gave this wrapper what the service needs and no more: that goes on as it is, without the wrapper's own keys.
const env = wholeEnv();
for (const k of INTERNAL_KEYS) delete env[k];
const shellRun = (cmd) => spawnSync(cmd, { cwd: service.cwd, shell: true, windowsHide: true, stdio: "inherit", env });

if (!service.id || !service.start || !runDir) {
  console.error("pack-service role: DODD_PACK_SERVICE and DODD_SUPERVISOR_RUN_DIR are required");
  process.exit(2);
}

const beat = (ready, extra = {}) => writeJsonAtomic(heartbeatFile, { pid: process.pid, token, ready, service: service.id, at: new Date().toISOString(), ...extra });
beat(false);

if (service.prepare && (!service.check || shellRun(service.check).status !== 0)) {
  const prep = shellRun(service.prepare);
  if (prep.status !== 0) {
    console.error(`pack service '${service.id}': prepare failed (exit ${prep.status})`);
    process.exit(1);
  }
}

// The service stays in this role's process group (the supervisor starts roles as group leaders on POSIX), so a
// group signal from here or from the supervisor's forced tree kill reaches every process it started.
const child = spawn(service.start, { cwd: service.cwd, shell: true, windowsHide: true, stdio: "inherit", env });
// The service's pid is on disk before anything slow runs: a hard kill from here on still leaves it findable.
const spawnedAt = new Date().toISOString();
let childCreated = null;
const alive = () => ({ child: child.pid, spawnedAt, childCreated });
beat(false, alive());
childCreated = processIdentity(child.pid)?.creationTime ?? null; // PowerShell on Windows: can take a second
console.log(`[pack-service:${service.id}] started pid ${child.pid}`);
beat(true, alive());
const timer = setInterval(() => beat(true, alive()), heartbeatMs);

let stopping = false;
/** Signal the service's processes: its tree on Windows, this role's process group on POSIX. */
function endTree(signal = "SIGTERM") {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  try {
    process.kill(-process.pid, signal); // reaches this process too; shutdown() is idempotent
  } catch {
    try {
      child.kill(signal); // not a group leader (started by hand): the direct child only
    } catch {
      /* already gone */
    }
  }
}
function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  endTree();
  beat(false, { stopped: true, ...alive() });
  // POSIX: a service that ignores SIGTERM is killed after a short grace.
  const force = setTimeout(() => {
    endTree("SIGKILL");
    process.exit(0);
  }, 3000);
  force.unref();
  child.once("exit", () => process.exit(0));
  if (child.exitCode !== null || child.signalCode !== null) process.exit(0);
}

process.on("message", (m) => m?.type === "shutdown" && shutdown());
// A parent that exits closes the IPC channel: never let the service outlive the supervisor.
process.on("disconnect", shutdown);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, shutdown);

child.on("exit", (code, signal) => {
  if (stopping) return;
  clearInterval(timer);
  beat(false, { exited: code ?? signal });
  console.error(`[pack-service:${service.id}] exited (${code ?? signal})`);
  process.exit(code === 0 ? EXIT_SERVICE_STOPPED : 1);
});
