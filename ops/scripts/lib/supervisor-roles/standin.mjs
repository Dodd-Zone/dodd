// Synthetic role used by the supervisor fixture (self-test and `fixture` CLI).
// It is NOT a production role: it exists so lifecycle behaviour (restart, crash,
// refusal, shutdown) is deterministic and so a "read" and a "job" can be made to
// overlap a web restart by construction. It talks only on loopback and starts no
// real service, provider or job.
//
// Environment (all set by the supervisor role plan):
//   DODD_STANDIN_KIND        web | mcp | scheduler
//   DODD_STANDIN_PORT        loopback port (web, mcp)
//   DODD_SERVICE_TOKEN       per-launch ownership token, echoed by /health
//   DODD_SUPERVISOR_RUN_DIR  where the scheduler stand-in writes lease and heartbeat
//   DODD_STANDIN_CRASH_AFTER_MS   exit 1 after this long (crash-loop tests)
//   DODD_STANDIN_EXIT_CODE        exit with this code at start (refusal tests)
//   DODD_STANDIN_LOG_FLOOD        write this many bulky log lines at start
//   DODD_STANDIN_FAKE_SECRET      printed once in a log line (redaction test)

import http from "node:http";
import path from "node:path";
import {
  EXIT_REFUSED_OWNED,
  acquireSchedulerLease,
  refreshSchedulerLease,
  releaseSchedulerLease,
  writeJsonAtomic,
} from "../service-supervisor.mjs";

const kind = process.env.DODD_STANDIN_KIND;
const token = process.env.DODD_SERVICE_TOKEN;
const runDir = process.env.DODD_SUPERVISOR_RUN_DIR;
const startedAt = new Date().toISOString();

if (process.env.DODD_STANDIN_EXIT_CODE) process.exit(Number(process.env.DODD_STANDIN_EXIT_CODE));
if (process.env.DODD_STANDIN_CRASH_AFTER_MS) setTimeout(() => process.exit(1), Number(process.env.DODD_STANDIN_CRASH_AFTER_MS));
console.log(`[standin:${kind}] boot pid ${process.pid}`);
if (process.env.DODD_STANDIN_FAKE_SECRET) console.log(`config loaded api_key=${process.env.DODD_STANDIN_FAKE_SECRET} and Bearer ${process.env.DODD_STANDIN_FAKE_SECRET}`);
for (let i = 0; i < Number(process.env.DODD_STANDIN_LOG_FLOOD ?? 0); i++) console.log(`flood line ${i} ${"x".repeat(200)}`);

let shutdown = () => process.exit(0);
// A parent that exits closes the IPC channel: never outlive the supervisor.
process.on("disconnect", () => shutdown());
process.on("message", (m) => {
  if (m?.type === "shutdown") shutdown();
});

if (kind === "scheduler") {
  const instanceId = `${process.pid}-${token}`;
  const leaseFile = path.join(runDir, "scheduler.lease.json");
  const lease = acquireSchedulerLease(leaseFile, { pid: process.pid, instanceId });
  if (!lease.ok) {
    console.error(`scheduler already owned by pid ${lease.owner?.pid ?? "?"}; refusing to dispatch`);
    process.exit(EXIT_REFUSED_OWNED);
  }
  // A synthetic in-flight "job": its tick counter and start time must survive a web restart.
  const job = { name: "synthetic-job", state: "running", startedAt, ticks: 0 };
  let seq = 0;
  const beat = () => {
    seq++;
    job.ticks++;
    if (!refreshSchedulerLease(leaseFile, instanceId)) {
      console.error("scheduler lease lost; stopping");
      process.exit(EXIT_REFUSED_OWNED);
    }
    writeJsonAtomic(path.join(runDir, "scheduler.heartbeat.json"), { pid: process.pid, token, ready: true, seq, at: new Date().toISOString(), startedAt, paused: true, jobs: [job] });
  };
  beat();
  const timer = setInterval(beat, 200);
  shutdown = () => {
    clearInterval(timer);
    writeJsonAtomic(path.join(runDir, "scheduler.heartbeat.json"), { pid: process.pid, token, ready: false, seq, at: new Date().toISOString(), startedAt, stopped: true, jobs: [] });
    releaseSchedulerLease(leaseFile, instanceId);
    process.exit(0);
  };
} else {
  const port = Number(process.env.DODD_STANDIN_PORT);
  let inFlight = 0;
  const server = http.createServer((req, res) => {
    res.shouldKeepAlive = false;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json", Connection: "close" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/health") return send(200, { ok: true, service: `standin-${kind}`, kind, pid: process.pid, token, startedAt });
    if (url.pathname === "/env") return send(200, { keys: Object.keys(process.env).sort() });
    if (url.pathname === "/read") {
      // A slow read that overlaps a sibling's restart; reports the pid that served it.
      const ms = Number(url.searchParams.get("ms") ?? 500);
      inFlight++;
      setTimeout(() => {
        inFlight--;
        send(200, { done: true, servedBy: process.pid, startedAt, ms });
      }, ms);
      return;
    }
    if (url.pathname === "/log") {
      console.log(url.searchParams.get("text") ?? "");
      return send(200, { logged: true });
    }
    if (url.pathname === "/crash") {
      send(200, { crashing: true });
      setTimeout(() => process.exit(3), 20);
      return;
    }
    send(404, { error: "not found" });
  });
  server.listen(port, "127.0.0.1", () => console.log(`[standin:${kind}] listening on 127.0.0.1:${port}`));
  shutdown = () => {
    // Finish in-flight reads, then exit; the supervisor forces it after its grace period.
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
    if (inFlight === 0) setTimeout(() => process.exit(0), 20);
  };
}
