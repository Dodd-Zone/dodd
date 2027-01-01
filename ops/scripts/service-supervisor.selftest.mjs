#!/usr/bin/env node
// Self-test for the isolated service supervisor (v0.50 package 2.5 slice).
//   node ops/scripts/service-supervisor.selftest.mjs
//
// Three tiers, all on loopback with ports the OS hands out (never 38472-38475),
// disposable workspaces under the OS temp folder, scheduled jobs paused, and no
// provider credential in any child:
//   1. pure checks (isolation, env, redaction, bounded logs, leases, web plan);
//   2. synthetic stand-in roles: deterministic restart/crash/refusal behaviour;
//   3. real roles: services/mcp daemon and the @dodd/jobs scheduler, web a stand-in.

import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import childProcess, { spawn, spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { freePorts as pickPorts } from "./lib/free-port.mjs";
import {
  BoundedLog,
  RESERVED_PORTS,
  acquireSchedulerLease,
  assertIsolated,
  backoffDelay,
  childEnv,
  createSupervisor,
  freePorts,
  httpJson,
  readJson,
  readStatus,
  reclaimStale,
  redactLine,
  refreshSchedulerLease,
  releaseSchedulerLease,
  runDirOf,
  sleep,
  logDirOf,
  writeJsonAtomic,
  MAX_LINE,
} from "./lib/service-supervisor.mjs";
import { SCHEDULER_BOOTSTRAP, mcpRole, schedulerRole, standinRole, webPlan, writeFixtureWorkspace } from "./lib/service-roles.mjs";
import { maskLine } from "./lib/log-mask.mjs";
import { place } from "../../packages/core-lib/src/lock-owner.mjs";
import { ownBirth, processSnapshot } from "./lib/dashboard-ownership.mjs";
import { isPidAlive } from "./pack-services.mjs";
import { APP_TOKEN, CLASSIC_TOKEN, JWT_TOKEN, leftOf, LOOSE_TOKENS, unmasked } from "../../packages/core-lib/src/fixtures/app-token.mjs";
import { shownSecrets } from "../../packages/core-lib/src/fixtures/secret-texts.mjs";
import { scaling } from "../../packages/core-lib/src/scaling-cost.mjs";
import { buildRoles } from "./service-supervisor.mjs";
import { check, failed, passed } from "../../packages/core-lib/src/selftest-check.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FAST = { baseMs: 40, maxMs: 160, maxFailures: 3, stableMs: 60000 };
async function eventually(fn, ms = 8000, every = 50) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(every);
  }
}
const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-supervisor-")));
const supervisors = [];
const strays = [];
let wsCount = 0;
function newWorkspace() {
  return writeFixtureWorkspace(path.join(tmpRoot, `ws${++wsCount}`));
}
async function supervise(opts) {
  const sup = createSupervisor({ backoff: FAST, healthIntervalMs: 300, heartbeatMs: 200, readyTimeoutMs: 15000, stopGraceMs: 4000, ...opts });
  supervisors.push(sup);
  await sup.start();
  return sup;
}
async function ports(n) {
  return pickPorts(n);
}
const dead = (pid) => eventually(() => !isPidAlive(pid), 6000);
/** For a second process: updateLock tries a rename again that Windows refuses while the file is read. */
const LOCKS = new URL("../../packages/core-lib/src/locks.mjs", import.meta.url).href;
const hb = (ws) => readJson(path.join(runDirOf(ws), "scheduler.heartbeat.json"));
function post(port, body) {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });
}
function rawRequest(port, pathname, headers) {
  return new Promise((resolve) => {
    const req = http.request({ host: "127.0.0.1", port, path: pathname, headers }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", () => resolve(null));
    req.end();
  });
}

try {
  // ---------------------------------------------------------------- tier 1 ----
  {
    const refusals = [
      [{ ports: { web: 38472 } }, "reserved dashboard port"],
      [{ ports: { mcp: 38474 } }, "reserved MCP port"],
      [{ ports: { mcp: 38475 } }, "reserved bridge port"],
      [{ ports: { web: 80 } }, "privileged port"],
      [{ ports: { web: 40001, mcp: 40001 } }, "shared port"],
      [{ ports: { web: 40001 }, host: "0.0.0.0" }, "non-loopback host"],
    ];
    for (const [arg, label] of refusals) {
      let msg = "";
      try {
        assertIsolated(arg);
      } catch (e) {
        msg = e.message;
      }
      check(`assertIsolated refuses ${label}`, msg.startsWith("refused:"), msg);
    }
    check("assertIsolated accepts distinct high loopback ports", (() => { try { assertIsolated({ ports: { web: 40001, mcp: 40002 } }); return true; } catch { return false; } })());
    const got = await freePorts(6);
    check("freePorts returns distinct unreserved ports", new Set(got).size === 6 && got.every((p) => !RESERVED_PORTS.includes(p) && p >= 1024), got.join());

    const env = childEnv({ DODD_HOME: "x" }, { PATH: "p", Path: "p2", ANTHROPIC_API_KEY: "sk-ant-fake", OPENAI_API_KEY: "sk-fake", GITHUB_TOKEN: "ghp_fake", DODD_MCP_BRIDGE_TOKEN: "t", DODD_MCP_BRIDGE_HEADERS: "h", SystemRoot: "C:\\Windows", TEMP: "t" });
    const keys = Object.keys(env).map((k) => k.toUpperCase());
    check("childEnv keeps the allowlist and drops provider and bridge credentials", keys.includes("PATH") && keys.includes("SYSTEMROOT") && keys.includes("DODD_HOME") && !keys.some((k) => /KEY|TOKEN|HEADERS/.test(k)), keys.join());

    const secrets = ["api_key=SECRETVALUE123 more", "Authorization: Bearer abcdef123456", "token: 'quoted-secret-9'", "sk-ant-abcdefghijkl", "eyJhbGciOi.eyJzdWIiOi.sigpart", `at ${os.homedir()}\\project\\file.js`];
    const red = secrets.map((s) => redactLine(s, { secrets: ["PLANTED-LAUNCH-TOKEN"] }));
    check("redactLine removes keys, bearer values, tokens, JWTs and home paths", !/SECRETVALUE123|abcdef123456|quoted-secret|sk-ant-abc|sigpart/.test(red.join("\n")) && !red[5].includes(os.homedir()), red.join(" | "));
    check("redactLine removes a known launch token and caps line length", !redactLine("x PLANTED-LAUNCH-TOKEN y", { secrets: ["PLANTED-LAUNCH-TOKEN"] }).includes("PLANTED") && redactLine("a".repeat(5000)).length <= 1001);

    const inStartLog = shownSecrets((line) => maskLine(line));
    check("the log of a background start keeps no value in any of the shared spellings", inStartLog.length === 0, inStartLog.join(", "));
    const shown = shownSecrets((line) => redactLine(line));
    check("redactLine leaves no value in any of the shared spellings", shown.length === 0, shown.join(" | "));
    const bad = unmasked((line) => redactLine(line), LOOSE_TOKENS);
    check("redactLine leaves no piece of a GitHub app token, in any place or at any cut", bad.length === 0, bad[0]);
    check("redactLine masks an app token that crosses the line cap", [900, 940, 960, 980, 995].every((at) => leftOf(APP_TOKEN, redactLine(`${"x".repeat(at)} ${APP_TOKEN}`)).length === 0));
    check("redactLine masks a key joined to an app token, and every GitHub prefix", redactLine(`sk-fake12345-${APP_TOKEN} end`) === "<redacted-key> end" && ["p", "o", "u", "s", "r"].every((c) => redactLine(`gave gh${c}_${"fake1234"} back`) === "gave <redacted-key> back"));
    const cost = scaling((line) => redactLine(line), (n) => "eyJ-".repeat(n / 4), 1 << 12);
    check(`redactLine: cost of a long run of token characters scales linearly (${cost.text})`, cost.linear);

    const logFile = path.join(tmpRoot, "bounded", "x.log");
    const log = new BoundedLog(logFile, 4096);
    for (let i = 0; i < 400; i++) log.write(`line ${i} ${"y".repeat(60)}`);
    const sizeA = fs.statSync(logFile).size;
    const sizeB = fs.statSync(logFile + ".1").size;
    check("BoundedLog stays at or under its cap with one rotation", sizeA <= 4096 + 0 && sizeB <= 4096 && fs.readFileSync(logFile, "utf8").includes("line 399") && !fs.existsSync(logFile + ".2"), `${sizeA}/${sizeB}`);

    check("backoffDelay doubles and is capped", [1, 2, 3, 4, 5, 6].map((n) => backoffDelay(n, { baseMs: 100, maxMs: 500 })).join() === "100,200,400,500,500,500");

    const plan = webPlan({ coreRoot: CORE, workspace: tmpRoot, port: 40100 });
    check("web plan runs next start on loopback with scheduler, MCP and bridge turned off", plan.args.includes("start") && plan.args[plan.args.indexOf("-H") + 1] === "127.0.0.1" && plan.args.at(-1) === "40100" && plan.env.DODD_SCHEDULER === "0" && plan.env.DODD_MCP_HTTP === "0" && plan.env.DODD_MCP_BRIDGE === "0" && plan.command === process.execPath && plan.cwd.endsWith(path.join("apps", "control-plane")), JSON.stringify(plan.env));
    check("web plan refuses a production port", (() => { try { webPlan({ coreRoot: CORE, workspace: tmpRoot, port: 38472 }); return false; } catch { return true; } })());

    const lease = path.join(tmpRoot, "lease", "scheduler.lease.json");
    const deadPid = (() => { const r = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }); return Number(r.stdout); })();
    check("lease: first acquire succeeds", acquireSchedulerLease(lease, { pid: process.pid, instanceId: "a" }).ok);
    const second = acquireSchedulerLease(lease, { pid: process.pid, instanceId: "b" });
    check("lease: a second instance in the same process is refused", !second.ok && second.owner?.pid === process.pid);
    check("lease: refresh by a non-owner fails, by the owner succeeds", !refreshSchedulerLease(lease, "b") && refreshSchedulerLease(lease, "a"));
    releaseSchedulerLease(lease, "b");
    check("lease: release by a non-owner is a no-op", fs.existsSync(lease));
    releaseSchedulerLease(lease, "a");
    check("lease: release by the owner removes it", !fs.existsSync(lease));
    fs.mkdirSync(path.dirname(lease), { recursive: true });
    const now = new Date().toISOString();
    fs.writeFileSync(lease, JSON.stringify({ pid: deadPid, instanceId: "old", startedAt: now, heartbeatAt: now }));
    check("lease: a fresh lease whose owner pid is gone is taken over", acquireSchedulerLease(lease, { pid: process.pid, instanceId: "c" }).ok);
    releaseSchedulerLease(lease, "c");
    fs.writeFileSync(lease, JSON.stringify({ pid: process.pid, instanceId: "silent", startedAt: now, heartbeatAt: new Date(Date.now() - 60000).toISOString() }));
    // The writer lock, not the record, proves ownership: a live pid with no lock
    // held is a stale record (for example pid reuse after a crash).
    check("lease: a record whose live pid holds no lock is stale and recovered", acquireSchedulerLease(lease, { instanceId: "d" }).ok && readJson(lease).instanceId === "d");
    releaseSchedulerLease(lease, "d");
  }

  // A line that grows too long loses its start: whatever that cut leaves of a token must not reach the log.
  {
    const { workspace: ws } = newWorkspace();
    const words = "word ".repeat(700);
    const parts = [];
    // The log keeps the last MAX_LINE characters: the cut falls `left` characters before the token's end.
    for (const [token, step] of [[APP_TOKEN, 2], [`\u001b[38;2;10;20;30m${CLASSIC_TOKEN}`, 5], [JWT_TOKEN, 5]]) {
      for (let left = 1; left <= token.length + 4; left += step) parts.push([`${words}and ${token}${" end".repeat(300).slice(0, MAX_LINE - left)}`, "\n"]);
    }
    // The cut and the end of the word in different chunks.
    for (const at of [20, 40, 60]) parts.push([`${words}${"x".repeat(1200)}${APP_TOKEN.slice(0, at)}`, `${APP_TOKEN.slice(at)} after the word\n`]);
    // The pieces are handed to the reader of the role's output one by one: written by the role itself, two of them can
    // arrive as one on a slow machine, and then nothing is cut.
    const lines = [];
    let output;
    const realSpawn = childProcess.spawn;
    childProcess.spawn = (...args) => {
      const child = realSpawn(...args);
      output ??= child.stdout;
      return child;
    };
    syncBuiltinESMExports();
    try {
      await supervise({ workspace: ws, echo: (_, line) => lines.push(line), roles: [{ name: "lines", kind: "mcp", stop: "kill", verifiable: false, build: () => ({ command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"], cwd: ws, env: {} }), probe: async () => ({ ok: true }) }] });
    } finally {
      childProcess.spawn = realSpawn;
      syncBuiltinESMExports();
    }
    for (const part of [...parts.flat(), "all lines written\n"]) output.emit("data", part);
    const left = lines.filter((l) => [APP_TOKEN, CLASSIC_TOKEN, JWT_TOKEN].some((t) => leftOf(t, l).length));
    check("a long line cut inside a token leaves no piece of it in the log", lines.some((l) => l.includes("all lines written")) && left.length === 0, `${left.length} lines, ${left[0]?.slice(0, 120)}`);
    const cutLines = lines.filter((l) => l.startsWith("[out] \u2026"));
    check("the end of a long line stays in the log, marked as cut", cutLines.length === parts.length && cutLines.some((l) => l.endsWith("after the word")) && cutLines.some((l) => l.includes(" end end end")), `${cutLines.length} of ${parts.length}`);
  }

  // ---------------------------------------------------------------- tier 2 ----
  // 2a. startup, web restart during a read and a job, diagnostics without web
  {
    const { workspace: ws } = newWorkspace();
    const [webPort, mcpPort] = await ports(2);
    process.env.ANTHROPIC_API_KEY = "sk-ant-planted-for-selftest";
    process.env.DODD_MCP_BRIDGE_TOKEN = "planted-bridge-token";
    const sup = await supervise({ workspace: ws, roles: [standinRole({ kind: "web", port: webPort, workspace: ws }), standinRole({ kind: "mcp", port: mcpPort, workspace: ws }), standinRole({ kind: "scheduler", workspace: ws })] });
    const s0 = sup.status().roles;
    const pids = [s0.web.pid, s0.mcp.pid, s0.scheduler.pid];
    check("stand-in startup: all roles ready with distinct pids", Object.values(s0).every((r) => r.state === "ready") && new Set(pids).size === 3 && !pids.includes(process.pid), JSON.stringify(Object.values(s0).map((r) => r.state)));
    const envKeys = (await httpJson(webPort, "/env")).body.keys.map((k) => k.toUpperCase());
    check("a role receives no provider key or bridge credential from the supervisor's environment", !envKeys.includes("ANTHROPIC_API_KEY") && !envKeys.includes("DODD_MCP_BRIDGE_TOKEN") && envKeys.includes("DODD_SERVICE_TOKEN"), envKeys.join());
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.DODD_MCP_BRIDGE_TOKEN;

    const hb0 = hb(ws);
    const oldWebPid = s0.web.pid;
    const read = fetch(`http://127.0.0.1:${mcpPort}/read?ms=1500`).then((r) => r.json());
    await sleep(150);
    const restarting = sup.restartRole("web");
    const seen = [];
    for (let i = 0; i < 6; i++) {
      await sleep(100);
      const live = await readStatus(ws);
      seen.push(live?.source === "control" ? live.roles.web.state : "no-control");
      const h = hb(ws);
      if (h) seen.push(`seq${h.seq}`);
    }
    const webAfter = await restarting;
    const readResult = await read;
    const s1 = sup.status().roles;
    const hb1 = hb(ws);
    check("restart web: new pid, old pid gone, ready again", webAfter.state === "ready" && webAfter.pid !== oldWebPid && (await dead(oldWebPid)), `${webAfter.state} ${webAfter.pid} ${oldWebPid}`);
    check("restart web: the web role stopped by its graceful path", s1.web.lastStopPath === "ipc-graceful", s1.web.lastStopPath);
    check("restart web: MCP and scheduler keep pid and start time", s1.mcp.pid === s0.mcp.pid && s1.mcp.startedAt === s0.mcp.startedAt && s1.scheduler.pid === s0.scheduler.pid && s1.scheduler.startedAt === s0.scheduler.startedAt && s1.mcp.restarts === 0 && s1.scheduler.restarts === 0);
    check("restart web: the MCP read in flight completed on the original MCP process", readResult.done === true && readResult.servedBy === s0.mcp.pid, JSON.stringify(readResult));
    check("restart web: the in-flight job's heartbeat continued without a reset", hb1.seq > hb0.seq && hb1.jobs[0].ticks > hb0.jobs[0].ticks && hb1.jobs[0].startedAt === hb0.jobs[0].startedAt && hb1.pid === hb0.pid);
    check("diagnostics answered through the control path during the web restart", seen.some((x) => x === "starting" || x === "stopping" || x === "ready") && !seen.includes("no-control"), seen.join());

    // diagnostics and CLI checks while web stays down
    const stoppedWeb = await sup.stopRole("web");
    const live = await readStatus(ws);
    const mcpHealth = await httpJson(mcpPort, "/health");
    check("web down: status still answers and shows only web stopped", stoppedWeb.state === "stopped" && live.source === "control" && live.roles.web.state === "stopped" && live.roles.mcp.state === "ready" && live.roles.scheduler.state === "ready");
    check("web down: MCP still serves reads", mcpHealth?.status === 200 && (await fetch(`http://127.0.0.1:${mcpPort}/read?ms=10`).then((r) => r.status)) === 200);
    await sup.restartRole("web");

    // 2b. hard kill of web: backoff restart, siblings untouched
    const beforeKill = sup.status().roles;
    process.kill(beforeKill.web.pid);
    const recovered = await eventually(() => { const w = sup.status().roles.web; return w.state === "ready" && w.pid !== beforeKill.web.pid ? w : null; }, 10000);
    const afterKill = sup.status().roles;
    check("killed web restarts after backoff; crash counted", recovered && afterKill.web.crashes === 1 && afterKill.web.restarts >= 1, JSON.stringify(afterKill.web.lastExit));
    check("killed web: siblings keep their pids", afterKill.mcp.pid === s0.mcp.pid && afterKill.scheduler.pid === s0.scheduler.pid);

    // 2c. control path security
    const rr = readJson(path.join(runDirOf(ws), "status.json"));
    const cport = rr.supervisor.controlPort;
    check("control path refuses no token, a wrong Host and a cross-origin request", (await rawRequest(cport, "/status", {})) === 401 && (await rawRequest(cport, "/status", { "x-dodd-supervisor-token": fs.readFileSync(path.join(runDirOf(ws), "control-token"), "utf8"), host: "evil.example" })) === 403 && (await rawRequest(cport, "/status", { "x-dodd-supervisor-token": fs.readFileSync(path.join(runDirOf(ws), "control-token"), "utf8"), origin: "http://evil.example" })) === 403);

    // 2d. single supervisor per workspace
    let lockErr = null;
    try {
      await createSupervisor({ workspace: ws, roles: [] }).start();
    } catch (e) {
      lockErr = e;
    }
    check("a second supervisor in the same workspace is refused", lockErr?.code === "supervisor-already-running", lockErr?.message);

    // A live owner must remain exclusive even when its heartbeat is old. A
    // malformed lock is also fail-closed so a partial write cannot authorize a
    // second supervisor.
    const supervisorLock = path.join(runDirOf(ws), "supervisor.lock.json");
    const liveOwner = readJson(supervisorLock);
    fs.writeFileSync(supervisorLock, JSON.stringify({ ...liveOwner, heartbeatAt: new Date(Date.now() - 60_000).toISOString() }) + "\n");
    let stalledErr = null;
    try {
      await createSupervisor({ workspace: ws, roles: [] }).start();
    } catch (e) {
      stalledErr = e;
    }
    check("a stale heartbeat does not displace a live supervisor", stalledErr?.code === "supervisor-already-running", stalledErr?.message);
    check("... and the message names the process and the file", stalledErr?.message.includes(`pid ${liveOwner.pid}`) && stalledErr.message.includes(supervisorLock), stalledErr?.message);
    fs.writeFileSync(supervisorLock, "{");
    let unreadableErr = null;
    try {
      await createSupervisor({ workspace: ws, roles: [] }).start();
    } catch (e) {
      unreadableErr = e;
    }
    check("an unreadable supervisor lock fails closed", unreadableErr?.code === "supervisor-already-running", unreadableErr?.message);

    for (const invalid of [{}, [], { pid: 0 }]) {
      writeJsonAtomic(supervisorLock, invalid);
      let invalidErr = null;
      try {
        await createSupervisor({ workspace: ws, roles: [] }).start();
      } catch (e) {
        invalidErr = e;
      }
      check(`a structurally invalid supervisor lock fails closed (${JSON.stringify(invalid)})`, invalidErr?.code === "supervisor-already-running", invalidErr?.message);
    }
    // The number of a supervisor that was killed is another process's now, as after a container was started again.
    {
      const later = path.join(tmpRoot, "ws-reused-number"), left = path.join(runDirOf(later), "supervisor.lock.json");
      fs.mkdirSync(runDirOf(later), { recursive: true });
      /** Who gets the lock when `holder` left this record `secondsAgo`, and how long that takes. */
      const take = async (holder, secondsAgo = 60) => {
        writeJsonAtomic(left, holder);
        const then = Date.now() / 1000 - secondsAgo;
        fs.utimesSync(left, then, then);
        const next = createSupervisor({ workspace: later, roles: [] });
        const before = Date.now();
        const refused = await next.start().then(() => null, (e) => e);
        const seen = { refused, ms: Date.now() - before, record: readJson(left), taken: refused === null && readJson(left)?.instanceId === next.instanceId };
        if (!refused) await next.stop();
        return seen;
      };
      const here = place(), away = here.replace(os.hostname(), "another-host"), restarted = here.replace(/\d+\]$/, "1]");
      const gone = spawnSync(process.execPath, ["-e", ""], { windowsHide: true }).pid;
      const kept = (r, id = liveOwner.instanceId) => r.refused?.code === "supervisor-already-running" && r.record?.instanceId === id;
      let r = await take({ ...liveOwner, birth: "another start", at: here });
      check("a supervisor lock whose number another process has by now is taken over", r.taken, r.refused?.message);
      check("... and the new record says who holds it and where", r.record?.pid === process.pid && r.record.birth === ownBirth() && r.record.at === here, JSON.stringify(r.record));
      r = await take({ ...liveOwner, birth: "another start", at: restarted });
      check("... also after the container was started again, under its old name", r.taken, r.refused?.message);
      r = await take({ ...liveOwner, birth: "another start", at: undefined });
      check("... also from a record that doesn't say where it was written", r.taken, r.refused?.message);
      r = await take({ ...liveOwner, birth: "another start", at: away });
      check("the lock of another container with a number in use here stays, and the message says when it can go",
        kept(r) && r.refused.message.includes("on another computer or in another container that shares the folder, it is safe to delete " + left), r.refused?.message ?? "taken over");
      if (process.platform === "linux") {
        r = await take({ ...liveOwner, pid: 1, birth: processSnapshot().get(1)?.birth, at: here });
        check("the lock of a living process 1 stays", kept(r), r.refused?.message ?? "taken over");
      }
      r = await take({ ...liveOwner, pid: gone, birth: "x", at: here }, 0);
      check("a killed supervisor's lock is taken over at once in the same place", r.taken && r.ms < 3000, `${r.ms} ms, ${r.refused?.message}`);
      r = await take({ ...liveOwner, pid: gone, birth: "x", at: away }, 0);
      check("... and from elsewhere when its heartbeat was silent for five seconds", r.taken && r.ms >= 4000 && r.ms < 12000, `${r.ms} ms, ${r.refused?.message}`);
      r = await take({ ...liveOwner, pid: gone, birth: "x", at: away }, 6);
      check("... which it doesn't wait for when they are over already", r.taken && r.ms < 3000, `${r.ms} ms, ${r.refused?.message}`);
      // Windows can't read a file for a moment while it is replaced: no reason to take the lock early.
      const read = fs.readFileSync;
      let reads = 0;
      fs.readFileSync = (file, ...rest) => {
        if (file === left && ++reads === 3) throw Object.assign(new Error("busy"), { code: "EPERM" });
        return read(file, ...rest);
      };
      try { r = await take({ ...liveOwner, pid: gone, birth: "x", at: away }, 0); } finally { fs.readFileSync = read; }
      check("a lock that can't be read for a moment isn't taken for one that was given back", reads > 3 && r.taken && r.ms >= 4000, `${reads} reads, ${r.ms} ms`);
      // The same records, but somebody still writes the heartbeat: that supervisor lives, whatever its number says here.
      for (const [whose, holder] of [["the same name", { pid: process.pid, birth: "another start", at: restarted }], ["another name", { pid: gone, birth: "x", at: away }], ["an older Dodd", { pid: gone, birth: undefined, at: undefined }]]) {
        const beat = spawn(process.execPath, ["-e", "const [u, f, t] = process.argv.slice(1); import(u).then(({ updateLock }) => { console.log('on'); setInterval(() => updateLock(f, { ...JSON.parse(t), heartbeatAt: new Date().toISOString() }), 500); });", LOCKS, left, JSON.stringify({ ...liveOwner, ...holder })], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
        await new Promise((resolve) => beat.stdout.once("data", resolve));
        r = await take({ ...liveOwner, ...holder }, 0);
        check(`a supervisor whose heartbeat goes on keeps its lock (a container with ${whose})`, kept(r), r.refused?.message ?? "taken over");
        await new Promise((resolve) => { beat.once("close", resolve); beat.kill(); });
        fs.rmSync(left, { force: true });
      }
    }
    {
      // Two starts after a crash: while this one waits for a heartbeat, the other one takes the lock.
      const both = path.join(tmpRoot, "ws-two-starts"), lock = path.join(runDirOf(both), "supervisor.lock.json");
      const at = place()?.replace(os.hostname(), "another-host"), ended = spawnSync(process.execPath, ["-e", ""], { windowsHide: true }).pid;
      const winner = { ...liveOwner, instanceId: "the-winner", startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString() };
      writeJsonAtomic(lock, { ...liveOwner, pid: ended, birth: "x", at, startedAt: "2026-01-01T00:00:00.000Z" });
      const other = spawn(process.execPath, ["-e", "const [u, f, t] = process.argv.slice(1); import(u).then(({ updateLock }) => setTimeout(() => updateLock(f, JSON.parse(t)), 1000));", LOCKS, lock, JSON.stringify(winner)], { stdio: "ignore", windowsHide: true });
      const closed = new Promise((resolve) => other.once("close", resolve));
      const refused = await createSupervisor({ workspace: both, roles: [] }).start().then(() => null, (e) => e);
      await closed;
      check("a start that lost against another one names the winner, not the holder that had ended", refused?.message.includes(`pid ${winner.pid}, since ${winner.startedAt}`), refused?.message);
    }
    writeJsonAtomic(supervisorLock, liveOwner);

    // 2e. second scheduler against the running lease is refused; the first keeps dispatching
    const intruder = spawnSync(process.execPath, [path.join(path.dirname(SCHEDULER_BOOTSTRAP), "standin.mjs")], { env: childEnv({ DODD_STANDIN_KIND: "scheduler", DODD_SERVICE_TOKEN: "intruder", DODD_SUPERVISOR_RUN_DIR: runDirOf(ws) }), encoding: "utf8", timeout: 15000 });
    const hb2 = hb(ws);
    check("a second scheduler is refused (exit 75) while the first owns the lease", intruder.status === 75 && /already owned/.test(intruder.stderr) && hb2.pid === s0.scheduler.pid, `${intruder.status} ${intruder.stderr}`);

    // 2f. graceful stop of everything
    const stopPids = Object.values(sup.status().roles).map((r) => r.pid);
    await sup.stop();
    const gone = await Promise.all(stopPids.map(dead));
    const finalRoles = sup.status().roles;
    check("stop: every role pid is gone and states are stopped", gone.every(Boolean) && Object.values(finalRoles).every((r) => r.state === "stopped"), JSON.stringify(finalRoles.scheduler));
    check("stop: scheduler and stand-ins took the graceful path", Object.values(finalRoles).every((r) => r.lastStopPath === "ipc-graceful"));
    const remaining = fs.readdirSync(runDirOf(ws)).sort();
    check("stop: only heartbeat, status and the reusable scheduler lock file remain, and control port is closed",
      remaining.join() === "scheduler.heartbeat.json,scheduler.lease.json.lock,status.json" && (await httpJson(cport, "/status")) === null, remaining.join());
  }

  // 2g. crash loop is bounded; siblings unaffected; refusal codes do not restart
  {
    const { workspace: ws } = newWorkspace();
    const [webPort, mcpPort] = await ports(2);
    const sup = await supervise({
      workspace: ws,
      roles: [standinRole({ kind: "web", port: webPort, workspace: ws, env: { DODD_STANDIN_EXIT_CODE: "1" } }), standinRole({ kind: "mcp", port: mcpPort, workspace: ws }), standinRole({ kind: "scheduler", workspace: ws, env: { DODD_STANDIN_EXIT_CODE: "78" } })],
    });
    const web = await eventually(() => (sup.status().roles.web.state === "failed" ? sup.status().roles.web : null), 8000);
    const r = sup.status().roles;
    check("crash loop ends in failed after the bounded number of attempts", web && r.web.crashes === FAST.maxFailures + 1 && r.web.consecutiveFailures === FAST.maxFailures + 1 && r.web.nextRestartAt === null, JSON.stringify(r.web));
    check("a refusal exit code is refused, not restarted", r.scheduler.state === "refused" && r.scheduler.refused.code === "jobs-not-paused" && r.scheduler.crashes === 0 && r.scheduler.restarts === 0, JSON.stringify(r.scheduler.refused));
    check("a failing role does not disturb MCP", r.mcp.state === "ready" && r.mcp.crashes === 0);
    await sup.stop();
  }

  // 2g2. two roles that were given the same port: the refused one names both and the setting
  {
    const { workspace: ws } = newWorkspace();
    const [port] = await ports(1);
    const sup = await supervise({ workspace: ws, roles: [standinRole({ kind: "web", port, workspace: ws }), { ...standinRole({ kind: "mcp", port, workspace: ws }), deferred: true }] });
    await sup.startRole("mcp");
    const refused = Object.values(sup.status().roles).filter((r) => r.state === "refused").map((r) => r.refused);
    check("two services on one port: the message names both and the setting", refused.length === 1 && refused[0].code === "port-in-use" && /\bweb\b/.test(refused[0].message) && /\bmcp\b/.test(refused[0].message) && /DODD_(MCP|DASHBOARD)_PORT/.test(refused[0].message), JSON.stringify(refused));
    await sup.stop();
  }

  // 2h. safe ownership: foreign listener, stale record on an unrelated pid, verified orphan
  {
    const { workspace: ws } = newWorkspace();
    const [webPort, mcpPort] = await ports(2);
    const foreign = net.createServer((sock) => sock.end("foreign"));
    await new Promise((resolve) => foreign.listen(webPort, "127.0.0.1", resolve));
    const sleeper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
    strays.push(sleeper);
    fs.mkdirSync(runDirOf(ws), { recursive: true });
    fs.writeFileSync(path.join(runDirOf(ws), "role-mcp.json"), JSON.stringify({ role: "mcp", kind: "mcp", pid: sleeper.pid, token: "not-theirs", port: mcpPort, startedAt: "x", supervisorPid: 1, verifiable: true }));
    const sup = await supervise({ workspace: ws, roles: [standinRole({ kind: "web", port: webPort, workspace: ws }), standinRole({ kind: "mcp", port: mcpPort, workspace: ws })] });
    const r = sup.status().roles;
    const stillListening = await new Promise((resolve) => { const c = net.connect(webPort, "127.0.0.1"); c.on("data", (d) => { c.destroy(); resolve(String(d)); }); c.on("error", () => resolve(null)); });
    check("a listener the supervisor did not start makes the role refused and is left alone", r.web.state === "refused" && r.web.refused.code === "port-in-use" && stillListening === "foreign" && r.web.pid === null, JSON.stringify(r.web.refused));
    check("a stale record on an unrelated live pid never kills it", isPidAlive(sleeper.pid) && r.mcp.state === "ready" && r.mcp.pid !== sleeper.pid && readJson(path.join(runDirOf(ws), "role-mcp.json"))?.pid === r.mcp.pid);
    await sup.stop();
    foreign.close();
    sleeper.kill();

    // a verified orphan (same token and pid answering on the recorded port) is reclaimed
    const [orphanPort] = await ports(1);
    const token = "orphan-token-0123456789";
    const orphan = spawn(process.execPath, [path.join(path.dirname(SCHEDULER_BOOTSTRAP), "standin.mjs")], { env: childEnv({ DODD_STANDIN_KIND: "web", DODD_STANDIN_PORT: String(orphanPort), DODD_SERVICE_TOKEN: token }), stdio: "ignore", windowsHide: true });
    strays.push(orphan);
    await eventually(async () => (await httpJson(orphanPort, "/health"))?.status === 200);
    const spec = standinRole({ kind: "web", port: orphanPort, workspace: ws });
    fs.mkdirSync(runDirOf(ws), { recursive: true });
    fs.writeFileSync(path.join(runDirOf(ws), "role-web.json"), JSON.stringify({ role: "web", kind: "web", pid: orphan.pid, token, port: orphanPort, startedAt: "x", supervisorPid: 1, verifiable: true }));
    const res = await reclaimStale({ workspace: ws, specs: [spec] });
    check("a verified orphan from a dead supervisor is stopped; the record is removed", res[0]?.action.startsWith("stopped") && (await dead(orphan.pid)) && !fs.existsSync(path.join(runDirOf(ws), "role-web.json")), JSON.stringify(res));

    // the orphan's recorded port differs from this run's port (the CLI picks fresh ports each start)
    const [recPort, otherPort] = await ports(2);
    const token2 = "orphan-token-9876543210";
    const orphan2 = spawn(process.execPath, [path.join(path.dirname(SCHEDULER_BOOTSTRAP), "standin.mjs")], { env: childEnv({ DODD_STANDIN_KIND: "web", DODD_STANDIN_PORT: String(recPort), DODD_SERVICE_TOKEN: token2 }), stdio: "ignore", windowsHide: true });
    strays.push(orphan2);
    await eventually(async () => (await httpJson(recPort, "/health"))?.status === 200);
    fs.writeFileSync(path.join(runDirOf(ws), "role-web.json"), JSON.stringify({ role: "web", kind: "web", pid: orphan2.pid, token: token2, port: recPort, startedAt: "x", supervisorPid: 1, verifiable: true }));
    const res2 = await reclaimStale({ workspace: ws, specs: [standinRole({ kind: "web", port: otherPort, workspace: ws })] });
    check("an orphan is verified on its recorded port, not this run's port", res2[0]?.action.startsWith("stopped") && (await dead(orphan2.pid)), JSON.stringify(res2));
  }

  // 2h2. the CLI starts only in a workspace made by `fixture` unless told otherwise
  {
    const bare = path.join(tmpRoot, "bare");
    fs.mkdirSync(path.join(bare, "content"), { recursive: true });
    let refusal = "";
    try {
      await buildRoles({ workspace: bare });
    } catch (e) {
      refusal = e.message;
    }
    check("start refuses a workspace that was not made by fixture, before writing anything", /not made by/.test(refusal) && !fs.existsSync(path.join(bare, ".dodd")), refusal);
    const allowed = await buildRoles({ workspace: bare, allowRealWorkspace: true }).then(() => true, () => false);
    const fixtureOk = await buildRoles({ workspace: newWorkspace().workspace }).then((r) => r.roles.length === 3, () => false);
    check("start accepts a fixture workspace, or any workspace with the explicit flag", allowed && fixtureOk);
    let portRefusal = "";
    try {
      await buildRoles({ workspace: newWorkspace().workspace, webPort: 38472 });
    } catch (e) {
      portRefusal = e.message;
    }
    check("start refuses a production port", /reserved production port/.test(portRefusal), portRefusal);
  }

  // 2i. logs: bounded, rotated, redacted
  {
    const { workspace: ws } = newWorkspace();
    const [webPort] = await ports(1);
    const secret = "SuperSecretValue-98765";
    const sup = await supervise({ workspace: ws, logCapBytes: 4096, roles: [standinRole({ kind: "web", port: webPort, workspace: ws, env: { DODD_STANDIN_LOG_FLOOD: "300", DODD_STANDIN_FAKE_SECRET: secret } })] });
    await httpJson(webPort, `/log?text=${encodeURIComponent(`password=${secret} Bearer ${secret}`)}`);
    await sleep(300);
    const file = path.join(logDirOf(ws), "web.log");
    const a = fs.statSync(file).size;
    const b = fs.existsSync(file + ".1") ? fs.statSync(file + ".1").size : -1;
    const all = fs.readFileSync(file, "utf8") + (b >= 0 ? fs.readFileSync(file + ".1", "utf8") : "");
    const statusText = JSON.stringify(sup.status()) + fs.readFileSync(path.join(runDirOf(ws), "status.json"), "utf8");
    check("role log is rotated and each file stays within the cap", a <= 4096 && b > 0 && b <= 4096, `${a}/${b}`);
    check("a planted secret is absent from logs, status and the status file", !all.includes(secret) && !statusText.includes(secret) && !readFileOrEmpty(path.join(logDirOf(ws), "web.log")).includes(secret), "");
    check("the status document stays bounded", statusText.length < 20000 && sup.status().roles.web.logTail.length <= 20, String(statusText.length));
    await sup.stop();
  }

  // 2j. a hard-killed supervisor leaves no orphans and the next one takes over
  {
    const { workspace: ws } = newWorkspace();
    const cli = path.join(CORE, "ops", "scripts", "service-supervisor.mjs");
    const sup = spawn(process.execPath, [cli, "start", "--ws", ws, "--mcp", "standin", "--scheduler", "standin"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    strays.push(sup);
    let out = "";
    sup.stdout.on("data", (d) => (out += d));
    const status = await eventually(() => { try { return JSON.parse(out); } catch { return null; } }, 20000);
    const childPids = status ? Object.values(status.roles).map((r) => r.pid) : [];
    check("CLI start brings all three stand-in roles up", status && childPids.length === 3 && Object.values(status.roles).every((r) => r.state === "ready"));
    process.kill(sup.pid, "SIGKILL"); // hard kill of the supervisor only (SIGTERM is a graceful stop on POSIX)
    const orphansGone = await Promise.all(childPids.map((p) => dead(p)));
    check("roles exit when the supervisor is killed (no orphans)", orphansGone.every(Boolean), childPids.join());
    const lockLeft = readJson(path.join(runDirOf(ws), "supervisor.lock.json"));
    const [w2, m2] = await ports(2);
    const next = await supervise({ workspace: ws, roles: [standinRole({ kind: "web", port: w2, workspace: ws }), standinRole({ kind: "mcp", port: m2, workspace: ws }), standinRole({ kind: "scheduler", workspace: ws })] });
    check("a stale lock, role records and lease from the dead supervisor are replaced", lockLeft?.pid === sup.pid && Object.values(next.status().roles).every((r) => r.state === "ready"));
    await next.stop();
  }

  // ---------------------------------------------------------------- tier 3 ----
  {
    const { workspace: ws, marker } = newWorkspace();
    const [webPort, mcpPort] = await ports(2);
    const sup = await supervise({ workspace: ws, readyTimeoutMs: 40000, redactRoots: [[ws, "<workspace>"]], roles: [standinRole({ kind: "web", port: webPort, workspace: ws }), mcpRole({ coreRoot: CORE, workspace: ws, port: mcpPort, dashboardPort: webPort }), schedulerRole({ workspace: ws, heartbeatMs: 300 })] });
    const s0 = sup.status().roles;
    check("real roles: MCP daemon, scheduler and stand-in web are ready with distinct pids", Object.values(s0).every((r) => r.state === "ready") && new Set(Object.values(s0).map((r) => r.pid)).size === 3, JSON.stringify(Object.values(s0).map((r) => r.state)));
    const health = (await httpJson(mcpPort, "/health")).body;
    check("real MCP health reports the role pid and the fixture workspace on a fixture port", health.service === "dodd-mcp" && health.pid === s0.mcp.pid && path.resolve(health.workspace).toLowerCase() === ws.toLowerCase() && !RESERVED_PORTS.includes(mcpPort));
    // Ready means the role owns dispatch; its boot plan may still be running. Wait for it.
    const booted = await eventually(() => { const b = hb(ws); return b?.ready && b.catchingUp === false && b.jobs ? b : null; }, 30000);
    check("real scheduler finishes its boot plan after it is ready", !!booted, JSON.stringify(hb(ws)));
    const schedLog = sup.status().roles.scheduler.logTail.join("\n") + fs.readFileSync(path.join(logDirOf(ws), "scheduler.log"), "utf8");
    check("real scheduler reports scheduled jobs paused", /the jobs this scheduler runs are paused/.test(schedLog) && hb(ws).paused === true && hb(ws).ready === true);
    check("synthetic job discovered by the real scheduler", /synthetic-ping/.test(fs.readFileSync(path.join(ws, ".dodd", "jobs", "scheduler.log"), "utf8")) && !/config error \[synthetic-ping\]/.test(schedLog));

    // continuous MCP reads while web restarts
    let okReads = 0;
    const badReads = [];
    let reading = true;
    const loop = (async () => {
      while (reading) {
        try {
          const res = await post(mcpPort, { jsonrpc: "2.0", id: 1, method: "tools/list" });
          const text = await res.text();
          if (res.status === 200 && /task_list/.test(text)) okReads++;
          else badReads.push(`${res.status} ${text.slice(0, 80)}`);
        } catch (e) {
          badReads.push(e.message);
        }
        await sleep(30);
      }
    })();
    await eventually(() => okReads >= 3, 8000);
    const hb0 = hb(ws);
    const oldWeb = s0.web.pid;
    await sup.restartRole("web");
    await eventually(() => okReads >= 12, 8000);
    reading = false;
    await loop;
    const s1 = sup.status().roles;
    const hb1 = hb(ws);
    check("real roles: web restarted while MCP served reads, with no failed read", s1.web.pid !== oldWeb && s1.web.state === "ready" && okReads >= 10 && badReads.length === 0, `${okReads} ok, bad: ${badReads.join("; ")}`);
    check("real roles: MCP and scheduler kept pid and start time across the web restart", s1.mcp.pid === s0.mcp.pid && s1.mcp.startedAt === s0.mcp.startedAt && s1.scheduler.pid === s0.scheduler.pid && hb1.pid === hb0.pid && hb1.seq > hb0.seq && hb1.startedAt === hb0.startedAt);

    // CLI check without the web process
    await sup.stopRole("web");
    const live = await readStatus(ws);
    const tsxHome = path.join(CORE, "services", "mcp");
    const jobsList = spawnSync(process.execPath, ["--import", "tsx", path.join(CORE, "services", "jobs", "src", "cli.ts"), "list"], { cwd: tsxHome, env: childEnv({ DODD_HOME: ws }), encoding: "utf8", timeout: 60000 });
    check("web down: supervisor status answers and the jobs CLI lists the synthetic job", live.source === "control" && live.roles.web.state === "stopped" && jobsList.status === 0 && /synthetic-ping/.test(jobsList.stdout), `${jobsList.status} ${jobsList.stderr.slice(0, 200)}`);
    await sup.restartRole("web");

    // a second real scheduler against the live lease
    // It waits on standby (it never exits 75 for a held lease any more) and must not
    // take the lease or dispatch while the first one owns it.
    const intruder = spawn(process.execPath, [SCHEDULER_BOOTSTRAP], { env: childEnv({ DODD_HOME: ws, DODD_SERVICE_TOKEN: "intruder", DODD_SUPERVISOR_RUN_DIR: path.join(ws, "alternate-run"), DODD_SCHEDULER_LEASE_RETRY_MS: "200" }), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    strays.push(intruder);
    let intruderOut = "";
    intruder.stdout.on("data", (d) => { intruderOut += d; });
    intruder.stderr.on("data", (d) => { intruderOut += d; });
    const onStandby = await eventually(() => (/ready on standby/.test(intruderOut) ? true : null), 40000, 100);
    // Several standby retries pass; the owner keeps the lease throughout.
    await new Promise((r) => setTimeout(r, 1000));
    const stillOwner = hb(ws).pid === s0.scheduler.pid && readJson(path.join(runDirOf(ws), "scheduler.lease.json"))?.pid === s0.scheduler.pid;
    check("a second real scheduler waits on standby while one owns dispatch", onStandby && stillOwner && intruder.exitCode === null && !/owns dispatch, pid/.test(intruderOut), `${intruder.exitCode} ${intruderOut.slice(-300)}`);
    intruder.kill();
    await dead(intruder.pid);

    // hard-kill the scheduler: lease is replaced by the restarted one, same single owner
    const lease0 = readJson(path.join(runDirOf(ws), "scheduler.lease.json"));
    process.kill(s0.scheduler.pid);
    const back = await eventually(() => { const s = sup.status().roles.scheduler; return s.state === "ready" && s.pid !== s0.scheduler.pid ? s : null; }, 30000, 100);
    const lease1 = readJson(path.join(runDirOf(ws), "scheduler.lease.json"));
    check("killed real scheduler restarts and takes over the lease (one owner)", back && lease1.pid === back.pid && lease1.instanceId !== lease0.instanceId, JSON.stringify(sup.status().roles.scheduler.logTail.slice(-4)));

    // graceful stop: WAL closed, nothing ran
    const pidsAtStop = Object.values(sup.status().roles).map((r) => r.pid);
    await sup.stop();
    const gone = await Promise.all(pidsAtStop.map(dead));
    const jobsDir = path.join(ws, ".dodd", "jobs");
    const wal = path.join(jobsDir, "run-state.db-wal");
    const final = sup.status().roles;
    check("real roles stop: pids gone, scheduler stopped gracefully, run-state WAL closed", gone.every(Boolean) && final.scheduler.lastStopPath === "ipc-graceful" && fs.existsSync(path.join(jobsDir, "run-state.db")) && (!fs.existsSync(wal) || fs.statSync(wal).size === 0), `${final.scheduler.lastStopPath} wal=${fs.existsSync(wal) ? fs.statSync(wal).size : "absent"}`);
    check("no synthetic job ran and no process effect was left", !fs.existsSync(marker) && !fs.existsSync(path.join(ws, ".dodd", "fixture-effects")));
    check("MCP daemon refused no production port and stopped cleanly", final.mcp.state === "stopped" && (await httpJson(mcpPort, "/health")) === null);
  }

  // the real scheduler refuses a workspace that does not pause jobs
  {
    const { workspace: ws, marker } = newWorkspace();
    fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "moduleRoots:\n  - modules\n");
    const sup = await supervise({ workspace: ws, readyTimeoutMs: 40000, roles: [schedulerRole({ workspace: ws })] });
    const r = await eventually(() => (sup.status().roles.scheduler.state === "refused" ? sup.status().roles.scheduler : null), 30000, 100);
    check("real scheduler refuses live jobs unless explicitly allowed (no restart, no run)", r && r.refused.code === "jobs-not-paused" && r.crashes === 0 && !fs.existsSync(marker), JSON.stringify(sup.status().roles.scheduler.logTail.slice(-3)));
    await sup.stop();
  }
} catch (e) {
  check("selftest threw", false, e.stack ?? e);
} finally {
  for (const sup of supervisors) await sup.stop().catch(() => {});
  for (const p of strays) {
    try {
      p.kill();
    } catch {
      /* gone */
    }
  }
  await sleep(200);
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* a lingering handle is reported by the temp folder remaining */
  }
}

function readFileOrEmpty(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

console.log(`${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
