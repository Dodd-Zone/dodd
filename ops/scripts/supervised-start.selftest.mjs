#!/usr/bin/env node
// Self-test for the supervised production start (v0.50 package 2.5, follow-ons 1 and 6).
//   node ops/scripts/supervised-start.selftest.mjs
//
// Loopback ports from the OS only (never 38472-38475), disposable workspaces under
// the OS temp folder, no provider credential. Tiers:
//   1. launcher decisions and production plans, with an injected supervisor;
//   2. the supervisor options the launcher needs, with stand-in roles;
//   3. the real scheduler role with live harmless node jobs: a boot catch-up run
//      survives a web restart, and runs cut short by a hard kill or by a graceful
//      stop are recorded as interrupted and never run again.

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freePorts } from "./lib/free-port.mjs";
import { childEnv, createSupervisor, httpJson, readJson, runDirOf, sleep } from "./lib/service-supervisor.mjs";
import { SCHEDULER_BOOTSTRAP, schedulerRole, standinRole, writeFixtureWorkspace } from "./lib/service-roles.mjs";
import { DASHBOARD_PORT, productionRoles, startSupervised, supervisedStartBlocked } from "./lib/supervised-start.mjs";
import { WEB_END } from "./lib/next-project.mjs";
import { disabledSchedulerStatus, publicSchedulerState } from "../../packages/core-lib/src/embedded-scheduler.mjs";
import { loadSqlite } from "../../packages/core-lib/src/scheduler-lease.mjs";
import { buildHealthReport } from "../../packages/core-lib/src/service-health.mjs";
import { isPidAlive } from "./pack-services.mjs";
import { check, failed, passed } from "../../packages/core-lib/src/selftest-check.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = path.join(CORE, "ops", "scripts", "service-supervisor.mjs");
const partArg = process.argv.includes("--part") ? process.argv[process.argv.indexOf("--part") + 1] : null;
if (!partArg) {
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(["1", "2", "3"].map((p) => new Promise((resolve) => {
    const c = spawn(process.execPath, [self, "--part", p], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    let err = "";
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { err += d; });
    c.on("close", (code) => resolve({ code: code ?? 1, out, err }));
  })));
  let totalPassed = 0;
  let totalFailed = 0;
  for (const r of runs) {
    const lines = r.out.trimEnd().split(/\r?\n/);
    const m = /^(\d+)\/(\d+) passed$/.exec(lines.at(-1) ?? "");
    if (m) { totalPassed += Number(m[1]); totalFailed += Number(m[2]) - Number(m[1]); lines.pop(); }
    else if (r.code !== 0) totalFailed += 1;
    if (lines.length && lines.some(Boolean)) console.log(lines.join("\n"));
    if (r.err) process.stderr.write(r.err);
  }
  console.log(`${totalPassed}/${totalPassed + totalFailed} passed`);
  process.exit(totalFailed || runs.some((r) => r.code !== 0) ? 1 : 0);
}
const want = (p) => partArg === "all" || partArg === p;
const FIXTURE_JOBS = ["fx-alpha", "fx-beta", "fx-gamma"];
const FAST = { baseMs: 100, maxMs: 400, maxFailures: 3, stableMs: 60000 };
async function eventually(fn, ms = 10000, every = 50) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(every);
  }
}
const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `dodd-supervised-start-${partArg}-`)));
const supervisors = [];
const strayPids = [];
let wsCount = 0;
const newWorkspace = () => writeFixtureWorkspace(path.join(tmpRoot, `ws${++wsCount}`)).workspace;
function supervise(opts) {
  const sup = createSupervisor({ backoff: FAST, healthIntervalMs: 300, heartbeatMs: 200, readyTimeoutMs: 15000, stopGraceMs: 8000, ...opts });
  supervisors.push(sup);
  return sup;
}
/** Run node with args without blocking this process (in-process supervisors must keep answering). */
function runAsync(args) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    c.stdout.on("data", (d) => (stdout += d));
    c.stderr.on("data", (d) => (stderr += d));
    c.on("exit", (status) => resolve({ status, stdout, stderr }));
  });
}
/** A fake supervisor for launcher decisions. */
function fakeSupervisor({ webState = "ready", throwOnStart = null } = {}) {
  const calls = { stop: 0 };
  const handlers = {};
  const status = { roles: { web: { state: webState, pid: 1, refused: webState === "refused" ? { code: "port-in-use" } : null } } };
  return {
    calls,
    handlers,
    status: () => status,
    start: async () => {
      if (throwOnStart) throw Object.assign(new Error("another supervisor (pid 7) owns this workspace"), { code: throwOnStart });
      return status;
    },
    stop: async () => void calls.stop++,
    on: (event, fn) => void (handlers[event] = fn),
    setWeb: (state) => void (status.roles.web.state = state),
  };
}

try {
  // ---------------------------------------------------------------- tier 1 ----
  if (want("1")) {
    check("DODD_SUPERVISOR=0 keeps the direct start", supervisedStartBlocked({ DODD_HOME: "/w", DODD_SUPERVISOR: "0" }) === "DODD_SUPERVISOR=0");
    check("no workspace keeps the direct start", /no workspace/.test(supervisedStartBlocked({}) ?? ""));
    check("a workspace attempts a supervised start", supervisedStartBlocked({ DODD_HOME: "/w" }) === null);

    const dashboardEnv = { DODD_HOME: "/w", PATH: "p", DODD_MCP_BRIDGE_TOKEN: "fixture-bridge", FX_PROVIDER: "x" };
    const helperEnv = { DODD_HOME: "/w", PATH: "p", FX_PROVIDER: "x" };
    const [web, sched, extra] = productionRoles({ coreRoot: CORE, workspace: "/w", dashboardEnv, helperEnv });
    const wp = web.build({});
    check("web plan: next dev on loopback at the dashboard port", wp.args.slice(WEB_END.args.length + 1).join(" ") === `dev -H 127.0.0.1 -p ${DASHBOARD_PORT}` && web.port === DASHBOARD_PORT, wp.args.join(" "));
    check("web plan: the web server ends with its launcher", wp.args.slice(0, 2).join() === WEB_END.args.join() && wp.env.DODD_ENDS_WITH_LAUNCHER === "1", wp.args.join(" "));
    check("web plan: the dashboard runs no scheduler of its own", wp.env.DODD_SCHEDULER === "0");
    check("web plan: starts from the full launcher environment, bridge credentials included", wp.baseEnv === dashboardEnv);
    check("web role: a cold `next dev` gets minutes to become ready and is never reclaimed by pid", web.readyTimeoutMs >= 120000 && web.verifiable === false);
    const sp = sched.build({ token: "t", runDir: "/w/.dodd/run" });
    check("scheduler plan: live jobs, the launcher environment without bridge credentials", sp.env.DODD_SUPERVISOR_ALLOW_LIVE_JOBS === "1" && sp.baseEnv === helperEnv && !("DODD_MCP_BRIDGE_TOKEN" in sp.baseEnv));
    check("exactly web and scheduler", sched?.name === "scheduler" && extra === undefined);
    const uiOnly = productionRoles({ coreRoot: CORE, workspace: "/w", dashboardEnv: { ...dashboardEnv, DODD_SCHEDULER: "0" }, helperEnv });
    check("DODD_SCHEDULER=0: web only, no scheduler role", uiOnly.length === 1 && uiOnly[0].name === "web");

    const env = { DODD_HOME: tmpRoot };
    // Every start gets its own signal source, so no listener is left on the real process.
    const launch = (fake, extra = {}) => startSupervised({ coreRoot: CORE, dashboardEnv: env, helperEnv: env, create: () => fake, signals: new EventEmitter(), pollMs: 20, ...extra });
    let fake = fakeSupervisor();
    let r = await launch(fake);
    check("web ready: supervised", r.mode === "supervised" && fake.calls.stop === 0);
    fake.handlers["stop-requested"]();
    check("a control stop (stop-running) ends a supervised start with exit 0", (await r.done) === 0 && fake.calls.stop === 1);
    fake = fakeSupervisor({ webState: "refused" });
    r = await launch(fake);
    check("web refused: falls back and stops what it started", r.mode === "fallback" && /port-in-use/.test(r.reason) && fake.calls.stop === 1, JSON.stringify(r));
    fake = fakeSupervisor({ throwOnStart: "supervisor-already-running" });
    r = await launch(fake);
    check("supervisor cannot start: falls back and stops it", r.mode === "fallback" && r.reason === "another supervisor (pid 7) owns this workspace" && fake.calls.stop === 1);
    let created = 0;
    r = await startSupervised({ coreRoot: CORE, dashboardEnv: { ...env, DODD_SUPERVISOR: "0" }, helperEnv: env, create: () => (created++, fake) });
    check("DODD_SUPERVISOR=0: no supervisor is created", r.mode === "fallback" && created === 0);

    fake = fakeSupervisor();
    r = await launch(fake);
    fake.setWeb("failed");
    check("web gives up: the launcher stops everything and exits 1", (await r.done) === 1 && fake.calls.stop === 1);
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      // The launcher's own handlers, driven directly, so this runs on Windows too.
      const signals = new EventEmitter();
      fake = fakeSupervisor();
      r = await launch(fake, { signals });
      signals.emit(sig);
      check(`${sig} (${sig === "SIGHUP" ? "a closed console window" : "a stop"}) stops the supervised start gracefully and exits 0`, (await r.done) === 0 && fake.calls.stop === 1 && signals.listenerCount(sig) === 0);
    }

    // /api/health carries the cleanup-not-verified count (a number only).
    const health = buildHealthReport({ self: { pid: 1, uptimeMs: 1 }, jobs: { cleanupNotVerified: 2 } });
    check("health reports runs stopped with their process cleanup not verified", health.jobs?.cleanupNotVerified === 2 && buildHealthReport({ self: { pid: 1, uptimeMs: 1 } }).jobs === null, JSON.stringify(health.jobs));

    const now = Date.parse("2026-12-07T12:00:00.000Z");
    const beat = (ageMs) => new Date(now - ageMs).toISOString();
    const other = disabledSchedulerStatus({ state: "held", ownerPid: 4242, ownerLive: true, self: false, heartbeatAt: beat(5000) }, { now });
    check("DODD_SCHEDULER=0 with a live lease owner elsewhere: jobs still dispatch", other.dispatching && other.reason === "dispatched-elsewhere" && other.ownerPid === 4242);
    check("its public message names the owner", /pid 4242/.test(publicSchedulerState(other)?.message ?? "") && publicSchedulerState(other)?.reason === "dispatched-elsewhere");
    for (const [lease, why] of [[{ state: "free" }, "free"], [{ state: "stale", ownerPid: 9, ownerLive: false }, "dead owner"], [{ state: "held", ownerPid: 9, ownerLive: true, self: true }, "this process"], [{ state: "unreadable" }, "unreadable"], [null, "none"]]) {
      const s = disabledSchedulerStatus(lease, { now });
      check(`DODD_SCHEDULER=0 with a ${why} lease: scheduler off`, !s.dispatching && s.reason === "DODD_SCHEDULER=0");
    }
    // A crashed owner whose pid was reused looks live; its heartbeat is old.
    const reused = disabledSchedulerStatus({ state: "held", ownerPid: 4242, ownerLive: true, self: false, heartbeatAt: beat(10 * 60_000) }, { now });
    check("a live pid with an old lease heartbeat (pid reuse) is not shown as dispatching", !reused.dispatching && reused.reason !== "dispatched-elsewhere", JSON.stringify(reused));
    check("a live owner without a heartbeat is not shown as dispatching", !disabledSchedulerStatus({ state: "held", ownerPid: 4242, ownerLive: true, self: false }, { now }).dispatching);
    // A supervised scheduler that is not dispatching is named, never as DODD_SCHEDULER=0.
    const viaRole = (role) => disabledSchedulerStatus({ state: "free" }, { now, scheduler: role });
    const sqliteOff = viaRole({ state: "refused", refused: { code: "sqlite-unavailable" } });
    check("supervised scheduler refused without node:sqlite: reported as refused", sqliteOff.state === "refused" && sqliteOff.reason === "sqlite-unavailable" && /node:sqlite/.test(publicSchedulerState(sqliteOff)?.message ?? ""));
    const gaveUp = viaRole({ state: "failed" });
    check("supervised scheduler that gave up: reported as failed", gaveUp.state === "failed" && gaveUp.reason === "start-failed");
    const waiting = publicSchedulerState(viaRole({ state: "backoff" }));
    check("supervised scheduler in backoff: named with its state", waiting?.reason === "supervised-not-dispatching" && /supervised scheduler is backoff/.test(waiting.message ?? ""), waiting?.message);
    const odd = publicSchedulerState(viaRole({ state: "<script>" }));
    check("an unknown role state is not echoed", !/script/.test(odd?.message ?? "") && /not running/.test(odd?.message ?? ""), odd?.message);
  }

  // ---------------------------------------------------------------- tier 2 ----
  if (want("1")) {
    const ws = newWorkspace();
    let lines = [];
    let webKeys = null;
    let mcpKeys = null;
    let slowTail = [];
    // freePorts releases the probe socket before the child binds; under heavy parallel load another
    // process can grab an ephemeral port in between. Retry up to 3 times if a port collided.
    for (let attempt = 1; attempt <= 3; attempt++) {
      const [p1, p2, p3] = await freePorts(3);
      lines = [];
      const withBase = standinRole({ name: "web", kind: "web", port: p1, workspace: ws });
      const base = withBase.build;
      withBase.build = (ctx) => ({ ...base(ctx), baseEnv: { ...process.env } });
      const isolated = standinRole({ name: "mcp", kind: "mcp", port: p2, workspace: ws, env: {} });
      const slow = { ...standinRole({ name: "slow", kind: "web", port: p3, workspace: ws }), probe: async () => ({ ok: false, detail: "never" }), readyTimeoutMs: 400 };
      const sup = supervise({ workspace: ws, roles: [withBase, isolated, slow], echo: (role, line) => lines.push(`${role} ${line}`) });
      process.env.FX_PLANTED_SETTING = "1"; // in the supervisor's own environment too, so only baseEnv decides
      try {
        await sup.start();
      } finally {
        delete process.env.FX_PLANTED_SETTING;
      }
      const roles = sup.status().roles;
      slowTail = roles.slow?.logTail ?? [];
      const readEnv = async (port) => {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/env`);
          if (!res.ok) return null;
          const body = await res.json();
          return Array.isArray(body?.keys) ? body.keys : null;
        } catch {
          return null;
        }
      };
      webKeys = roles.web?.state === "ready" ? await readEnv(p1) : null;
      mcpKeys = roles.mcp?.state === "ready" ? await readEnv(p2) : null;
      await sup.stop();
      if (webKeys && mcpKeys) break;
    }
    check("baseEnv: a production role starts from the launcher environment", Array.isArray(webKeys) && webKeys.includes("FX_PLANTED_SETTING"), JSON.stringify(webKeys));
    check("no baseEnv: an isolated role keeps the allowlist", Array.isArray(mcpKeys) && !mcpKeys.includes("FX_PLANTED_SETTING"), JSON.stringify(mcpKeys));
    check("per-role ready timeout: the slow role is given up after its own 400 ms, not the default 15 s", slowTail.some((l) => l.includes("not ready within 400ms")), JSON.stringify(slowTail.slice(-3)));
    check("echo: role output reaches the launcher window with the role name", lines.some((l) => /^web \[out\] \[standin:web\] boot pid/.test(l)) && lines.some((l) => l.startsWith("mcp ")));

    // stop --if-running: nothing running is not an error; a running supervisor is stopped and awaited.
    const none = spawnSync(process.execPath, [CLI, "stop", "--ws", ws, "--if-running", "--wait"], { encoding: "utf8", windowsHide: true });
    check("stop --if-running with no supervisor exits 0", none.status === 0 && /"running": false/.test(none.stdout), none.stderr);
    const child = spawn(process.execPath, [CLI, "start", "--ws", ws, "--mcp", "standin", "--scheduler", "standin"], { stdio: "ignore", windowsHide: true });
    strayPids.push(child.pid);
    const up = await eventually(() => readJson(path.join(runDirOf(ws), "status.json"))?.roles?.scheduler?.state === "ready", 20000);
    check("a CLI supervisor starts", !!up);
    const statusFile = path.join(runDirOf(ws), "status.json");
    const webPort = readJson(statusFile)?.roles?.web?.port;
    const [otherPort] = await freePorts(1);
    // stop-running is asked about one port: a supervisor that owns no role on it is left alone.
    const wrong = spawnSync(process.execPath, [CLI, "stop", "--ws", ws, "--port", String(otherPort), "--if-running", "--wait"], { encoding: "utf8", windowsHide: true });
    check("stop --port for a port no role owns leaves the supervisor running", wrong.status === 0 && isPidAlive(child.pid) && /owns port/.test(wrong.stdout), `${wrong.status} ${wrong.stdout}${wrong.stderr}`);
    const script = process.platform === "win32"
      ? spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(CORE, "apps", "control-plane", "stop-running.ps1"), "-Port", String(otherPort), "-Ws", ws], { encoding: "utf8", windowsHide: true })
      : spawnSync(process.execPath, [path.join(CORE, "apps", "control-plane", "stop-running.mjs"), "--port", String(otherPort), "--ws", ws], { encoding: "utf8" });
    await sleep(500);
    check("stop-running for another port leaves this workspace's supervisor and web running", script.status === 0 && isPidAlive(child.pid) && readJson(statusFile)?.roles?.web?.state === "ready", `${script.status} ${script.stdout}${script.stderr}`);
    const stopped = spawnSync(process.execPath, [CLI, "stop", "--ws", ws, "--port", String(webPort), "--if-running", "--wait"], { encoding: "utf8", windowsHide: true });
    check("stop --port <its web port> --wait returns once the supervisor has stopped", stopped.status === 0 && !!(await eventually(() => !isPidAlive(child.pid), 10000)), `${stopped.status} ${stopped.stderr}`);
  }

  // B1: the launcher commits to the supervised path only once web is ready. Until then
  // the scheduler is not started, so a fallback cannot cut a catch-up run short.
  if (want("2")) {
    const opts = { backoff: FAST, heartbeatMs: 200, healthIntervalMs: 300, stopGraceMs: 4000, readyTimeoutMs: 15000 };
    const ws = newWorkspace();
    const [pw] = await freePorts(1);
    const never = { ...standinRole({ kind: "web", port: pw, workspace: ws }), probe: async () => ({ ok: false, detail: "never" }), readyTimeoutMs: 1500 };
    const env = { DODD_HOME: ws };
    const r = await startSupervised({ coreRoot: CORE, dashboardEnv: env, helperEnv: env, roles: [never, standinRole({ kind: "scheduler", workspace: ws })], supervisorOptions: opts, signals: new EventEmitter() });
    const sched = r.status?.roles?.scheduler;
    check("web never ready: fallback, and the scheduler was never started", r.mode === "fallback" && sched?.startedAt === null && sched.pid === null && !fs.existsSync(path.join(runDirOf(ws), "scheduler.heartbeat.json")), JSON.stringify({ mode: r.mode, reason: r.reason, sched }));
    const ws2 = newWorkspace();
    const [pw2] = await freePorts(1);
    const ok = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: ws2 }, helperEnv: { DODD_HOME: ws2 }, roles: [standinRole({ kind: "web", port: pw2, workspace: ws2 }), standinRole({ kind: "scheduler", workspace: ws2 })], supervisorOptions: opts, signals: new EventEmitter() });
    if (ok.supervisor) supervisors.push(ok.supervisor);
    const s = ok.status?.roles;
    check("web ready: supervised, and the scheduler starts only after web is ready", ok.mode === "supervised" && s?.scheduler?.state === "ready" && Date.parse(s.scheduler.startedAt) >= Date.parse(s.web.readyAt), JSON.stringify({ mode: ok.mode, web: s?.web?.readyAt, sched: s?.scheduler?.startedAt }));
    ok.supervisor?.emit("stop-requested");
    check("that supervised start ends cleanly on a control stop", (await ok.done) === 0);

    // A stop that arrives while the launcher still waits for web (a cold `next dev`
    // compile) is honoured at once: web is stopped, no deferred role starts after it,
    // and the caller's --wait returns promptly.
    const stopDuringWebWait = async (how) => {
      const wsS = newWorkspace();
      const [pwS] = await freePorts(1);
      const t0 = Date.now();
      const slowWeb = { ...standinRole({ kind: "web", port: pwS, workspace: wsS }), readyTimeoutMs: 60000 };
      const realProbe = slowWeb.probe;
      slowWeb.probe = async (ctx) => (Date.now() - t0 < 5000 ? { ok: false, detail: "compiling" } : realProbe(ctx));
      const signals = new EventEmitter();
      const pending = startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: wsS }, helperEnv: { DODD_HOME: wsS }, roles: [slowWeb, standinRole({ kind: "scheduler", workspace: wsS })], supervisorOptions: opts, signals });
      const webPid = await eventually(() => readJson(path.join(runDirOf(wsS), "status.json"))?.roles?.web?.pid, 10000);
      const asked = Date.now();
      let cli = null;
      // The supervisor runs in this process, so the CLI must not block its event loop.
      const cliDone = how === "control" ? runAsync([CLI, "stop", "--ws", wsS, "--port", String(pwS), "--if-running", "--wait"]) : null;
      if (how !== "control") signals.emit(how);
      const res = await pending;
      cli = cliDone ? await cliDone : null;
      const tookMs = Date.now() - asked;
      if (res.supervisor) supervisors.push(res.supervisor);
      await sleep(Math.max(0, 6000 - (Date.now() - t0))); // past the moment web would have become ready
      const sched = (res.status ?? res.supervisor?.status())?.roles?.scheduler;
      check(`stop during the web wait (${how}): stopped promptly, web stopped, the scheduler never started`,
        res.mode === "stopped" && tookMs < 4000 && !!webPid && !isPidAlive(webPid) && sched?.startedAt === null && !fs.existsSync(path.join(runDirOf(wsS), "scheduler.heartbeat.json")) && (cli === null || cli.status === 0),
        JSON.stringify({ mode: res.mode, tookMs, webAlive: webPid ? isPidAlive(webPid) : null, sched: sched?.startedAt, cli: cli && [cli.status, cli.stdout.trim().slice(0, 80), cli.stderr.trim().slice(0, 80)] }));
      res.supervisor?.emit?.("stop-requested");
      await res.done;
    };
    await stopDuringWebWait("control");
    await stopDuringWebWait("SIGINT");

    // A stop that lands while a role still waits before its spawn (preflight, the port
    // checks of a restart) must not be followed by the spawn: no orphan, no role record.
    const lateRole = (wsL, delayFirst) => {
      const dir = path.join(wsL, "spawned");
      fs.mkdirSync(dir, { recursive: true });
      let launches = 0;
      return {
        dir,
        role: {
          name: "web", kind: "web", stop: "kill", verifiable: false,
          preflight: async () => { if (delayFirst || launches > 0) await sleep(1500); launches++; return null; },
          build: () => ({ command: process.execPath, args: ["-e", `require('fs').writeFileSync(require('path').join(${JSON.stringify(dir)}, String(process.pid)), '');setInterval(()=>{},1000)`], cwd: wsL, env: { DODD_HOME: wsL } }),
          probe: () => ({ ok: fs.readdirSync(dir).length > 0, detail: "spawned" }),
        },
      };
    };
    const spawned = (dir) => fs.readdirSync(dir).map(Number);
    {
      const wsL = newWorkspace();
      const { dir, role } = lateRole(wsL, true);
      const signals = new EventEmitter();
      const pending = startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: wsL }, helperEnv: { DODD_HOME: wsL }, roles: [role], supervisorOptions: opts, signals });
      await sleep(400);
      signals.emit("SIGINT"); // Ctrl-C while web is still before its spawn
      const res = await pending;
      await sleep(2500); // past the end of the pre-spawn wait
      strayPids.push(...spawned(dir));
      check("startup: a stop during a role's pre-spawn wait leaves no late child and no role record", res.mode === "stopped" && spawned(dir).length === 0 && !fs.existsSync(path.join(runDirOf(wsL), "role-web.json")), JSON.stringify({ mode: res.mode, spawned: spawned(dir) }));
    }
    {
      const wsL = newWorkspace();
      const { dir, role } = lateRole(wsL, false);
      const supL = supervise({ workspace: wsL, roles: [role] });
      await supL.start();
      const first = spawned(dir);
      const restarting = supL.restartRole("web").catch(() => {}); // the relaunch waits 1.5 s before spawning
      await sleep(400);
      await supL.stop();
      await restarting;
      await sleep(2500);
      const after = spawned(dir);
      strayPids.push(...after);
      check("restart: a stop during the relaunch's pre-spawn wait leaves no late child", first.length === 1 && after.length === 1 && !isPidAlive(after[0]) && !fs.existsSync(path.join(runDirOf(wsL), "role-web.json")), JSON.stringify({ first, after, alive: after.map(isPidAlive) }));
    }
    {
      // A stop in the same tick as start(): it runs before the control server exists, and
      // start() must close that server once it is up (no listener, no token left).
      const wsM = newWorkspace();
      const supM = createSupervisor({ workspace: wsM, roles: [], heartbeatMs: 200 });
      const startM = supM.start().catch(() => {});
      await Promise.all([startM, supM.stop()]);
      const cp = supM.status().supervisor.controlPort;
      const answer = cp ? await httpJson(cp, "/status", { timeoutMs: 1000 }) : null;
      check("a stop in the same tick as start() leaves no control server and no token", answer === null && !fs.existsSync(path.join(runDirOf(wsM), "control-token")), JSON.stringify({ cp, answer }));
    }
  }

  // The real scheduler role's own signal handlers, on every platform: SIGINT (Ctrl-C),
  // SIGTERM and SIGHUP (a closed console window) each stop it gracefully. The signal is
  // delivered in-process through a test-only IPC message, because on Windows another
  // process cannot send these signals to Node.
  if (want("1") && loadSqlite()) {
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      const ws = newWorkspace(); // scheduled jobs paused: nothing runs
      const good = path.join(ws, "modules", "fx-synthetic", "jobs", "synthetic-ping", "config.yaml");
      const wrong = path.join(ws, "modules", "fx-synthetic", "jobs", "fx-wrong", "config.yaml");
      fs.mkdirSync(path.dirname(wrong));
      fs.writeFileSync(wrong, fs.readFileSync(good, "utf8").replace("name: synthetic-ping", "name: fx-wrong").replace("timeoutMin: 1", "timeoutMin: soon"));
      const role = spawn(process.execPath, [SCHEDULER_BOOTSTRAP], {
        cwd: ws,
        env: childEnv({ DODD_HOME: ws, DODD_SERVICE_TOKEN: `sig-${sig}`, DODD_SUPERVISOR_HEARTBEAT_MS: "200", DODD_SUPERVISOR_TEST_SIGNALS: "1" }),
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        windowsHide: true,
      });
      strayPids.push(role.pid);
      let out = "";
      role.stdout.on("data", (d) => (out += d));
      role.stderr.on("data", (d) => (out += d));
      const exited = new Promise((resolve) => role.once("exit", (code) => resolve(code)));
      const ready = await eventually(() => { const b = readJson(path.join(runDirOf(ws), "scheduler.heartbeat.json")); return b?.pid === role.pid && b.ready ? b : null; }, 60000);
      role.send({ type: "test-signal", signal: sig });
      const code = await Promise.race([exited, sleep(30000).then(() => "timeout")]);
      check(`the scheduler role stops gracefully on ${sig} (runs on Windows too)`, !!ready && code === 0 && /stopped cleanly/.test(out) && readJson(path.join(runDirOf(ws), "scheduler.heartbeat.json"))?.stopped === true, `ready ${!!ready}, exit ${code}; ${out.slice(-200)}`);
      if (code === "timeout") role.kill();
      const logged = fs.readFileSync(path.join(ws, ".dodd", "jobs", "scheduler.log"), "utf8").split("\n").filter((l) => l.includes("config error"));
      check(`...and its log says why a job isn't loaded, as System > Jobs does (${sig})`, logged.length === 1 && logged[0].endsWith(`[fx-wrong]: ${wrong}: "timeoutMin" has to be a number, and it is a text.`), logged.join(" | "));
    }
  }

  // ---------------------------------------------------------------- tier 3 ----
  if (want("3")) {
    const sqlite = loadSqlite();
    if (!sqlite) {
      check("tier 3 needs built-in node:sqlite (Node 22.13+)", false);
    } else {
      const ws = path.join(tmpRoot, "live");
      const fx = path.join(ws, ".dodd", "fixture-effects");
      const hour = String((new Date().getUTCHours() + 22) % 24).padStart(2, "0"); // the last fire was about two hours ago
      fs.mkdirSync(path.join(ws, "content", "tasks"), { recursive: true });
      // Hermetic: only the fixture's jobs may run. The core's own modules are always
      // scanned (one of their jobs fetches from git), so each of their jobs is switched off.
      const coreJobs = [];
      for (const mod of fs.readdirSync(path.join(CORE, "modules"))) {
        const jobsDir = path.join(CORE, "modules", mod, "jobs");
        for (const j of fs.existsSync(jobsDir) ? fs.readdirSync(jobsDir) : []) {
          const cfg = path.join(jobsDir, j, "config.yaml");
          const m = fs.existsSync(cfg) ? /^name:\s*(\S+)/m.exec(fs.readFileSync(cfg, "utf8")) : null;
          if (m) coreJobs.push(m[1]);
        }
      }
      check("the core's own jobs are found and switched off in the fixture", coreJobs.length > 0, String(coreJobs));
      const off = coreJobs.flatMap((n) => [`  ${n}:`, "    enabled: false"]);
      fs.writeFileSync(path.join(ws, "dodd.config.yaml"), ["moduleRoots:", "  - modules", "jobs:", ...off, ""].join("\n"));
      fs.mkdirSync(path.join(ws, "modules", "fx-slow"), { recursive: true });
      fs.writeFileSync(path.join(ws, "modules", "fx-slow", "dodd.module.yaml"), "name: fx-slow\ndescription: Supervised-start fixture. Three harmless daily node jobs.\n");
      for (const name of FIXTURE_JOBS) {
        const dir = path.join(ws, "modules", "fx-slow", "jobs", name);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "config.yaml"), [
          `name: ${name}`, "type: cache-writer", "description: Fixture. Records its start, waits, records its end.", "frequency: daily", `time: "${hour}:00"`, "timezone: UTC",
          "display:", `  name: "${name}"`, '  label: "FX"', '  color: "#22d3ee"', "runner: node", "exec:", "  command: node", '  args: ["slow.mjs"]', "  base: job",
          "allowedTools: []", "model: none", "timeoutMin: 1", "enabled: true", "ingestsExternalContent: false", "managedBy: jobs", "outputs:", "  - .dodd/fixture-effects/out.txt", "",
        ].join("\n"));
        fs.writeFileSync(path.join(dir, "slow.mjs"), [
          'import fs from "node:fs";', 'import path from "node:path";',
          'const dir = path.join(process.env.DODD_WORKSPACE_ROOT, ".dodd", "fixture-effects");', "fs.mkdirSync(dir, { recursive: true });",
          'fs.writeFileSync(path.join(dir, `start-${process.env.DODD_JOB_NAME}-${process.pid}`), "");',
          'setTimeout(() => fs.writeFileSync(path.join(dir, `end-${process.env.DODD_JOB_NAME}-${process.pid}`), ""), 15000);', "",
        ].join("\n"));
      }
      const markers = (kind) => (fs.existsSync(fx) ? fs.readdirSync(fx).filter((f) => f.startsWith(`${kind}-`)) : []);
      const [webPort] = await freePorts(1);
      const roles = () => {
        const sched = schedulerRole({ workspace: ws, heartbeatMs: 200, allowLiveJobs: true });
        // Generous for a cold or loaded runner; readiness during catch-up is asserted directly below.
        sched.readyTimeoutMs = 120000;
        return [standinRole({ kind: "web", port: webPort, workspace: ws }), sched];
      };
      const hb = () => readJson(path.join(runDirOf(ws), "scheduler.heartbeat.json"));
      const bootDone = (pid) => eventually(() => { const b = hb(); return b?.pid === pid && b.ready && b.catchingUp === false && b.jobs ? b : null; }, 90000);

      // Boot 1 seeds the never-seen jobs forward (no run) and records the fire that had passed as skipped, so the
      // next start finds nothing to catch up. Boot 2 below finds a genuine missed slot: after boot 1 the jobs' time moves
      // to the hour after, so the last fire is newer than the recorded skip.
      let sup = supervise({ workspace: ws, roles: roles() });
      await sup.start();
      check("boot 1: the scheduler seeds and settles", !!(await bootDone(sup.status().roles.scheduler.pid)) && markers("start").length === 0);
      await sup.stop();
      const hourLater = String((new Date().getUTCHours() + 23) % 24).padStart(2, "0");
      for (const name of FIXTURE_JOBS) {
        const file = path.join(ws, "modules", "fx-slow", "jobs", name, "config.yaml");
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(`time: "${hour}:00"`, `time: "${hourLater}:00"`));
      }

      // B1 with the real scheduler: a launcher whose web never becomes ready falls back
      // without starting the scheduler, so the due catch-up runs are neither begun nor
      // cut short (they run at boot 2 below).
      const countRuns = () => {
        const d = new sqlite.DatabaseSync(path.join(ws, ".dodd", "jobs", "run-state.db"));
        try {
          return d.prepare("SELECT COUNT(*) AS n FROM job_runs WHERE status != 'skipped'").get().n;
        } finally {
          d.close();
        }
      };
      const neverWeb = { ...standinRole({ kind: "web", port: webPort, workspace: ws }), probe: async () => ({ ok: false, detail: "never" }), readyTimeoutMs: 8000 };
      const fb = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: ws }, helperEnv: { DODD_HOME: ws }, roles: [neverWeb, roles()[1]], supervisorOptions: { backoff: FAST, healthIntervalMs: 300, heartbeatMs: 200, stopGraceMs: 8000 }, signals: new EventEmitter() });
      check("fallback with live jobs due: nothing was dispatched or cut short", fb.mode === "fallback" && markers("start").length === 0 && countRuns() === 0, JSON.stringify({ mode: fb.mode, starts: markers("start"), runs: countRuns() }));

      sup = supervise({ workspace: ws, roles: roles() });
      const startP = sup.start();
      const first = await eventually(() => markers("start")[0], 90000);
      check("boot 2: a catch-up run starts", !!first);
      // Readiness comes from owning dispatch, not from boot catch-up finishing: while
      // the first catch-up run is in flight, the role is already ready.
      const during = await eventually(() => {
        const b = hb();
        return sup.status().roles.scheduler.state === "ready" && b?.ready === true && b.catchingUp === true ? b : null;
      }, 10000);
      const sNow = sup.status().roles.scheduler;
      check("the scheduler is ready while its catch-up run is still going", !!during && markers("end").length === 0, JSON.stringify({ state: sNow.state, hb: hb(), tail: sNow.logTail.slice(-3) }));
      await startP;
      const s0 = sup.status().roles;
      const webPid = s0.web.pid;
      const schedPid = s0.scheduler.pid;
      const restarted = await sup.restartRole("web");
      check("web restarts during the run", restarted.state === "ready" && restarted.pid !== webPid);
      const firstJob = first.split("-").slice(1, 3).join("-");
      check("the web restart completed while the run was still in flight", !markers("end").some((f) => f.startsWith(`end-${firstJob}-`)), markers("end").join(","));
      const firstEnd = await eventually(() => markers("end").find((f) => f.startsWith(`end-${firstJob}-`)), 90000);
      check("the run then completes under the same scheduler", !!firstEnd && sup.status().roles.scheduler.pid === schedPid && sup.status().roles.scheduler.restarts === 0);

      const second = await eventually(() => markers("start").find((f) => !f.startsWith(`start-${firstJob}-`)), 90000);
      check("the second catch-up run starts", !!second);
      const secondJob = second?.split("-").slice(1, 3).join("-");
      for (const f of markers("start")) strayPids.push(Number(f.split("-").pop()));
      process.kill(schedPid, "SIGKILL"); // a crash mid-run (TerminateProcess on Windows)
      const relaunched = await eventually(() => { const s = sup.status().roles.scheduler; return s.state === "ready" && s.pid !== schedPid ? s : null; }, 90000);
      check("the supervisor restarts the killed scheduler", !!relaunched && relaunched.crashes === 1);

      // The restarted scheduler's boot plan skips the interrupted slot and catches up the
      // third job. A graceful stop while that run is in flight cuts it short.
      const startedJob = (f) => f.split("-").slice(1, 3).join("-");
      const third = await eventually(() => markers("start").find((f) => ![firstJob, secondJob].includes(startedJob(f))), 90000);
      check("after the crash, the next unhandled slot starts (the interrupted one does not)", !!third && markers("start").filter((f) => startedJob(f) === secondJob).length === 1, markers("start").join(","));
      const thirdJob = third ? startedJob(third) : null;
      for (const f of markers("start")) strayPids.push(Number(f.split("-").pop()));
      await sup.stop(); // graceful: IPC shutdown, a two-second drain, then cancellation
      check("the graceful stop cut the third run short", !markers("end").some((f) => startedJob(f) === thirdJob), markers("end").join(","));

      // Boot 3: nothing is due. No slot that was cut short, by a crash or by a stop, runs again.
      sup = supervise({ workspace: ws, roles: roles() });
      await sup.start();
      check("boot 3 settles without running anything", !!(await bootDone(sup.status().roles.scheduler.pid)));
      await sleep(1000);
      const starts = (job) => markers("start").filter((f) => startedJob(f) === job).length;
      check("each slot started exactly once across three boots, a crash and a stop", [firstJob, secondJob, thirdJob].every((j) => starts(j) === 1), markers("start").join(","));

      const db = new sqlite.DatabaseSync(path.join(ws, ".dodd", "jobs", "run-state.db"));
      const rows = (job) => db.prepare("SELECT status, error, scheduled_at FROM job_runs WHERE job_name = ? AND status != 'skipped' ORDER BY id").all(job);
      const done = rows(firstJob);
      const cut = rows(secondJob);
      const stopped = rows(thirdJob);
      const ran = db.prepare("SELECT DISTINCT job_name FROM job_runs WHERE status != 'skipped'").all().map((r) => r.job_name).sort();
      db.close();
      check("hermetic: only the fixture's jobs ran", ran.every((n) => FIXTURE_JOBS.includes(n)), ran.join(","));
      check("the run across the web restart: one row, completed", done.length === 1 && done[0].status === "success", JSON.stringify(done));
      check("the hard-killed run: one row, reconciled as interrupted", cut.length === 1 && cut[0].status === "failed" && /^interrupted:/.test(cut[0].error ?? ""), JSON.stringify(cut));
      check("the run a graceful stop cut short: one row for its slot, interrupted", stopped.length === 1 && stopped[0].status === "failed" && /^interrupted:/.test(stopped[0].error ?? "") && !!stopped[0].scheduled_at, JSON.stringify(stopped));

      if (process.platform !== "win32") {
        // Ctrl-C reaches every process in the launcher's terminal: the role stops gracefully.
        // Boot 1's stop already logged one clean stop; a SIGINT must add another.
        const cleanStops = () => fs.readFileSync(path.join(ws, ".dodd", "logs", "scheduler.log"), "utf8").split("stopped cleanly").length - 1;
        const before = cleanStops();
        const pid = sup.status().roles.scheduler.pid;
        process.kill(pid, "SIGINT");
        const logged = await eventually(() => cleanStops() > before, 60000);
        check("SIGINT stops the scheduler role gracefully", !!logged, `clean stops before ${before}, after ${cleanStops()}`);
        // The supervisor restarts it (it exited); SIGHUP (a closed console) stops it the same way.
        const back = await eventually(() => { const s = sup.status().roles.scheduler; return s.state === "ready" && s.pid !== pid ? s : null; }, 60000);
        const beforeHup = cleanStops();
        if (back) process.kill(back.pid, "SIGHUP");
        const hup = await eventually(() => cleanStops() > beforeHup, 60000);
        check("SIGHUP stops the scheduler role gracefully", !!back && !!hup, `clean stops before ${beforeHup}, after ${cleanStops()}`);
      }
      await sup.stop();

      // Owner decision (2026-12-09): a run a stop cancelled whose process cleanup was not
      // verified is interrupted, and `jobs list` warns about it.
      {
        const d = new sqlite.DatabaseSync(path.join(ws, ".dodd", "jobs", "run-state.db"));
        const at = new Date().toISOString();
        d.prepare("INSERT INTO job_runs (job_name, trigger, started_at, scheduled_at, ended_at, status, error) VALUES (?, 'cron', ?, ?, ?, 'failed', ?)")
          .run("fx-alpha", at, at, at, "interrupted: stopped by the scheduler; process cleanup not verified");
        // finishRun points jobs_state at the run it recorded; do the same.
        // A newer, completed run: the warning still covers the last 30 days, as in System > Jobs.
        d.prepare("INSERT INTO job_runs (job_name, trigger, started_at, ended_at, status) VALUES (?, 'manual', ?, ?, 'success')").run("fx-alpha", at, at);
        d.prepare("UPDATE jobs_state SET last_run_id = (SELECT MAX(id) FROM job_runs WHERE job_name = ?) WHERE job_name = ?").run("fx-alpha", "fx-alpha");
        d.close();
        const list = spawnSync(process.execPath, ["--import", "tsx", path.join(CORE, "services", "jobs", "src", "cli.ts"), "list"], { cwd: path.join(CORE, "services", "mcp"), env: { ...process.env, DODD_HOME: ws }, encoding: "utf8", windowsHide: true, timeout: 120000 });
        check("jobs list keeps the cleanup-not-verified warning for 30 days, after a newer run", /warning: fx-alpha: 1 run\(s\) in the last 30 days were stopped by the scheduler with their process cleanup not verified/.test(list.stdout), (list.stdout + list.stderr).slice(-400));
      }
    }
  }
} catch (e) {
  check("selftest threw", false, e.stack ?? e);
} finally {
  for (const sup of supervisors) await sup.stop().catch(() => {});
  for (const pid of strayPids) {
    try {
      if (isPidAlive(pid)) process.kill(pid, "SIGKILL");
    } catch {
      /* gone */
    }
  }
  await sleep(300);
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* a lingering handle is reported by the temp folder remaining */
  }
}

console.log(`${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
