#!/usr/bin/env node
// Self-test: pack services as supervised roles (v0.50 package 2.5 item 5, package 2.4).
//   node ops/scripts/pack-service-roles.selftest.mjs
//
// Uses the contract pack fixture (packages/core-lib/src/fixtures/contract-pack) in a temporary workspace,
// a stand-in web role on an OS-assigned loopback port (never 38472-38475) and the fixture's own service,
// a harmless node process. Covers the role plan, discovery through the pack gate, a live start after web
// is ready, a crash restart, a stop with Dodd, no start when web never becomes ready or the pack is off,
// and `pack-services start` leaving services to a running supervisor.

import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { freePorts } from "./lib/free-port.mjs";
import { sleep } from "./lib/service-supervisor.mjs";
import { PACK_SERVICE_WRAPPER, standinRole } from "./lib/service-roles.mjs";
import { packServicesFor, productionRoles, startSupervised } from "./lib/supervised-start.mjs";
import { discoverServices, isPidAlive, processIdentity, servicesStateDir, startServices, stopServices, supervisorOwnsServices } from "./pack-services.mjs";
import { CONTRACT_PACK_ID, installContractPack, writeMachineFile } from "../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OPTS = { backoff: { baseMs: 100, maxMs: 400, maxFailures: 3, stableMs: 60000 }, heartbeatMs: 200, healthIntervalMs: 300, stopGraceMs: 6000, readyTimeoutMs: 20000 };
let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? ` -- ${detail}` : ""}`);
  }
}
async function eventually(fn, ms = 20000, every = 100) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(every);
  }
}
const readJsonFile = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null;
  }
};
const fixtures = [];
const supervisors = [];
const leftovers = []; // service identities a failing run could leave behind (the hard-kill case)

/** The fixture pack in a workspace whose service records its pid and start time in the module folder. */
function packWorkspace() {
  const fx = installContractPack("dodd-pack-roles-");
  fixtures.push(fx);
  fs.writeFileSync(path.join(fx.ws, "dodd.config.yaml"), `moduleRoots:\n  - ${fx.moduleRoot.replace(/\\/g, "/")}\n`);
  fs.writeFileSync(path.join(fx.moduleDir, "dist", "service.mjs"),
    'import fs from "node:fs";\nconst internal = ["DODD_SERVICE_TOKEN", "DODD_SUPERVISOR_RUN_DIR", "DODD_PACK_SERVICE"].filter((k) => k in process.env);\nfs.writeFileSync("started.json", JSON.stringify({ pid: process.pid, at: new Date().toISOString(), internal }));\nsetInterval(() => {}, 60000);\n');
  return { ...fx, marker: path.join(fx.moduleDir, "started.json") };
}

/** A supervised start of the fixture workspace as production builds it: web stand-in, then its pack roles. */
async function supervise(fx, port = null) {
  const [p] = port ? [port] : await freePorts(1);
  const helperEnv = { ...process.env, DODD_HOME: fx.ws };
  const rediscover = () => packServicesFor({ workspace: fx.ws, coreRoot: CORE });
  const roles = [standinRole({ kind: "web", port: p, workspace: fx.ws }), ...productionRoles({ coreRoot: CORE, workspace: fx.ws, dashboardEnv: { DODD_HOME: fx.ws, DODD_SCHEDULER: "0" }, helperEnv, services: rediscover(), rediscover }).slice(1)];
  const r = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: fx.ws }, helperEnv, roles, supervisorOptions: OPTS, signals: new EventEmitter() });
  if (r.supervisor) supervisors.push(r.supervisor);
  return r;
}

try {
  // 1. The plan: one role per service not already running, from the helper environment.
  {
    const dashboardEnv = { DODD_HOME: "/w", PATH: "p", DODD_MCP_BRIDGE_TOKEN: "fixture-bridge" };
    const helperEnv = { DODD_HOME: "/w", PATH: "p" };
    const services = [
      { id: "notes-sync", cwd: "/w/m", check: null, prepare: "node prep.mjs", start: "node svc.mjs", runningPid: null },
      { id: "old-tunnel", cwd: "/w/m", check: null, prepare: null, start: "node t.mjs", runningPid: 4242 },
    ];
    const roles = productionRoles({ coreRoot: CORE, workspace: "/w", dashboardEnv, helperEnv, services });
    check("plan: web, scheduler, then one role per service not already running", roles.map((r) => r.name).join(",") === "web,scheduler,pack-notes-sync", roles.map((r) => r.name).join(","));
    const pack = roles[2];
    const plan = pack.build({ token: "t", runDir: "/w/.dodd/run" });
    const spec = JSON.parse(plan.env.DODD_PACK_SERVICE);
    check("plan: the wrapper runs under node, never a shell", plan.command === process.execPath && plan.args[0] === PACK_SERVICE_WRAPPER);
    check("plan: helper environment, no bridge credentials", plan.baseEnv === helperEnv && !("DODD_MCP_BRIDGE_TOKEN" in plan.baseEnv));
    check("plan: the expanded service travels to the wrapper", spec.id === "notes-sync" && spec.start === "node svc.mjs" && spec.prepare === "node prep.mjs" && plan.env.DODD_SERVICE_TOKEN === "t");
    check("plan: stopped over IPC, verifiable by its heartbeat, time to prepare", pack.stop === "ipc" && pack.verifiable !== false && pack.readyTimeoutMs >= 60000);
    const uiOnly = productionRoles({ coreRoot: CORE, workspace: "/w", dashboardEnv: { ...dashboardEnv, DODD_SCHEDULER: "0" }, helperEnv, services });
    check("plan: DODD_SCHEDULER=0 keeps the pack services", uiOnly.map((r) => r.name).join(",") === "web,pack-notes-sync");
  }

  // 2. Discovery goes through the pack gate and contributions.
  {
    const fx = packWorkspace();
    const notes = [];
    const echo = (role, line) => notes.push(`${role}: ${line}`);
    check("discovery: only the declared service of the active pack", packServicesFor({ workspace: fx.ws, coreRoot: CORE, echo }).map((s) => s.id).join(",") === "notes-sync");
    writeMachineFile(fx.ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);
    check("discovery: a disabled pack has no service", packServicesFor({ workspace: fx.ws, coreRoot: CORE, echo }).length === 0);
    const none = packServicesFor({ workspace: fx.ws, coreRoot: CORE, echo, discover: () => { throw new Error("boom"); } });
    check("discovery: a failure starts no service and is reported", none.length === 0 && notes.some((n) => /pack services not started: boom/.test(n)), notes.join(" | "));
  }

  // 3. Live: the service starts after web is ready, restarts after a crash, and stops with Dodd.
  {
    const fx = packWorkspace();
    const [port] = await freePorts(1);
    const helperEnv = { ...process.env, DODD_HOME: fx.ws };
    delete helperEnv.DODD_MCP_BRIDGE_TOKEN;
    const services = packServicesFor({ workspace: fx.ws, coreRoot: CORE });
    const roles = [standinRole({ kind: "web", port, workspace: fx.ws }), ...productionRoles({ coreRoot: CORE, workspace: fx.ws, dashboardEnv: { DODD_HOME: fx.ws, DODD_SCHEDULER: "0" }, helperEnv, services }).slice(1)];
    const r = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: fx.ws }, helperEnv, roles, supervisorOptions: OPTS, signals: new EventEmitter() });
    if (r.supervisor) supervisors.push(r.supervisor);
    const role = r.status?.roles?.["pack-notes-sync"];
    check("live: supervised, and the pack service role is ready", r.mode === "supervised" && role?.state === "ready", JSON.stringify({ mode: r.mode, reason: r.reason, role }));
    const first = await eventually(() => readJsonFile(fx.marker));
    check("live: the service started after web was ready", !!first && Date.parse(first.at) >= Date.parse(r.status.roles.web.readyAt), JSON.stringify({ first, web: r.status?.roles?.web?.readyAt }));
    check("live: the service process runs", !!first && isPidAlive(first.pid));
    check("live: the service's environment has no supervisor-internal keys", Array.isArray(first?.internal) && first.internal.length === 0, JSON.stringify(first?.internal));
    check("live: pack-services start leaves it to the supervisor", startServices({ ws: fx.ws, core: CORE, port }).every((x) => x.action === "supervised") && !fs.existsSync(servicesStateDir(fx.ws)));

    // A crash: the role's wrapper exits and the supervisor starts it again.
    fs.rmSync(fx.marker);
    process.kill(first.pid);
    const second = await eventually(() => readJsonFile(fx.marker));
    check("live: a crashed service is started again", !!second && second.pid !== first.pid && isPidAlive(second.pid), JSON.stringify(second));

    r.supervisor.emit("stop-requested");
    check("live: Dodd stops cleanly", (await r.done) === 0);
    const gone = !!second && (await eventually(() => !isPidAlive(second.pid), 10000));
    check("live: the service stopped with Dodd", gone, `pid ${second?.pid} alive=${second && isPidAlive(second.pid)}`);
    check("live: no supervisor owns the workspace afterwards", !supervisorOwnsServices(fx.ws));
  }

  // 3b. Each launch re-checks the gate: after the pack is turned off, a crashed service is not started again.
  {
    const fx = packWorkspace();
    const r = await supervise(fx);
    const first = await eventually(() => readJsonFile(fx.marker));
    writeMachineFile(fx.ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);
    fs.rmSync(fx.marker);
    process.kill(first.pid);
    const refused = await eventually(() => r.supervisor.status().roles["pack-notes-sync"]?.state === "refused" && r.supervisor.status().roles["pack-notes-sync"], 15000);
    check("held before a restart: the crashed service is refused, not started again", !!refused && /no longer active/.test(refused.refused?.message ?? "") && !fs.existsSync(fx.marker), JSON.stringify(r.supervisor.status().roles["pack-notes-sync"]));
    r.supervisor.emit("stop-requested");
    await r.done;
  }

  // 3c. A service that exits cleanly is recorded as stopped and not relaunched.
  {
    const fx = packWorkspace();
    fs.writeFileSync(path.join(fx.moduleDir, "dist", "service.mjs"), 'import fs from "node:fs";\nfs.appendFileSync("runs.txt", "run\\n");\nsetTimeout(() => process.exit(0), 200);\n');
    const r = await supervise(fx);
    const stopped = await eventually(() => r.supervisor.status().roles["pack-notes-sync"]?.refused?.code === "service-stopped", 15000);
    await sleep(1500);
    const runs = fs.readFileSync(path.join(fx.moduleDir, "runs.txt"), "utf8").trim().split("\n").length;
    check("clean exit: recorded as service-stopped and run once", stopped && runs === 1, `runs=${runs} ${JSON.stringify(r.supervisor.status().roles["pack-notes-sync"])}`);
    r.supervisor.emit("stop-requested");
    await r.done;
  }

  // 3d. A hard kill of the supervisor (without its tree) must not leave two copies: the next supervisor ends the
  // orphaned service, proven by the stale record's token and the service's creation time, before it starts one.
  {
    const fx = packWorkspace();
    const [port] = await freePorts(1);
    const harness = path.join(fx.ws, "harness.mjs");
    const url = (p) => pathToFileURL(path.join(CORE, p)).href;
    fs.writeFileSync(harness, [
      `import { EventEmitter } from "node:events";`,
      `import { packServicesFor, productionRoles, startSupervised } from ${JSON.stringify(url("ops/scripts/lib/supervised-start.mjs"))};`,
      `import { standinRole } from ${JSON.stringify(url("ops/scripts/lib/service-roles.mjs"))};`,
      `const [ws, core, port] = [process.argv[2], process.argv[3], Number(process.argv[4])];`,
      `const env = { ...process.env, DODD_HOME: ws };`,
      `const roles = [standinRole({ kind: "web", port, workspace: ws }), ...productionRoles({ coreRoot: core, workspace: ws, dashboardEnv: { DODD_HOME: ws, DODD_SCHEDULER: "0" }, helperEnv: env, services: packServicesFor({ workspace: ws, coreRoot: core }), rediscover: () => packServicesFor({ workspace: ws, coreRoot: core }) }).slice(1)];`,
      `const r = await startSupervised({ coreRoot: core, dashboardEnv: { DODD_HOME: ws }, helperEnv: env, roles, supervisorOptions: ${JSON.stringify(OPTS)}, signals: new EventEmitter() });`,
      `console.log("MODE " + r.mode);`,
      `if (r.done) await r.done;`,
    ].join("\n"));
    const child = spawn(process.execPath, [harness, fx.ws, CORE, String(port)], { windowsHide: true, stdio: "ignore" });
    const runDir = path.join(fx.ws, ".dodd", "run");
    const roleFile = path.join(runDir, "role-pack-notes-sync.json");
    const heartbeatFile = path.join(runDir, "pack-service-notes-sync.heartbeat.json");
    try {
      // The application marker can precede the wrapper's supervised-ready heartbeat.
      const first = await eventually(() => {
        const marker = readJsonFile(fx.marker);
        const role = readJsonFile(roleFile);
        const heartbeat = readJsonFile(heartbeatFile);
        return marker && role?.supervisorPid === child.pid && heartbeat?.pid === role?.pid
          && heartbeat.ready && Number.isInteger(heartbeat.child) && marker;
      }, 60000);
      if (!first) throw new Error("hard kill fixture never reached supervised readiness");
      const creationTime = processIdentity(first.pid)?.creationTime;
      if (!creationTime) throw new Error("hard kill fixture has no original service identity");
      leftovers.push({ pid: first.pid, creationTime });
      // Kill the supervisor alone. Its service is deliberately outside this signal.
      if (!child.kill("SIGKILL")) throw new Error("hard kill fixture supervisor did not accept the kill");
      if (!await eventually(() => child.exitCode !== null || child.signalCode !== null, 10000)) {
        throw new Error("hard kill fixture supervisor did not exit");
      }
      fs.rmSync(fx.marker, { force: true });
      const r = await supervise(fx, port);
      const second = await eventually(() => readJsonFile(fx.marker), 20000);
      const oldGone = await eventually(() => processIdentity(first.pid)?.creationTime !== creationTime, 10000);
      check("hard kill: the next supervisor runs one copy (the orphaned service is ended)", oldGone && !!second && isPidAlive(second.pid),
        JSON.stringify({ first, second, originalServiceAlive: !oldGone }));
      r.supervisor.emit("stop-requested");
      await r.done;
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }

  // 4. Web never ready: the fallback starts no pack service.
  {
    const fx = packWorkspace();
    const [port] = await freePorts(1);
    const never = { ...standinRole({ kind: "web", port, workspace: fx.ws }), probe: async () => ({ ok: false, detail: "never" }), readyTimeoutMs: 1500 };
    const helperEnv = { ...process.env, DODD_HOME: fx.ws };
    const services = packServicesFor({ workspace: fx.ws, coreRoot: CORE });
    const roles = [never, ...productionRoles({ coreRoot: CORE, workspace: fx.ws, dashboardEnv: { DODD_HOME: fx.ws, DODD_SCHEDULER: "0" }, helperEnv, services }).slice(1)];
    const r = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: fx.ws }, helperEnv, roles, supervisorOptions: OPTS, signals: new EventEmitter() });
    await sleep(500);
    check("web never ready: fallback, and the pack service never started", r.mode === "fallback" && !fs.existsSync(fx.marker), JSON.stringify({ mode: r.mode, reason: r.reason }));
  }

  // 5. A disabled pack: no role, nothing starts.
  {
    const fx = packWorkspace();
    writeMachineFile(fx.ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);
    const [port] = await freePorts(1);
    const helperEnv = { ...process.env, DODD_HOME: fx.ws };
    const services = packServicesFor({ workspace: fx.ws, coreRoot: CORE });
    const roles = [standinRole({ kind: "web", port, workspace: fx.ws }), ...productionRoles({ coreRoot: CORE, workspace: fx.ws, dashboardEnv: { DODD_HOME: fx.ws, DODD_SCHEDULER: "0" }, helperEnv, services }).slice(1)];
    const r = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: fx.ws }, helperEnv, roles, supervisorOptions: OPTS, signals: new EventEmitter() });
    if (r.supervisor) supervisors.push(r.supervisor);
    await sleep(1000);
    check("disabled pack: supervised start with no pack role, the service never ran", r.mode === "supervised" && !Object.keys(r.status.roles).some((n) => n.startsWith("pack-")) && !fs.existsSync(fx.marker), Object.keys(r.status?.roles ?? {}).join(","));
    r.supervisor?.emit("stop-requested");
    await r.done;
  }

  // 6. supervisorOwnsServices: a live pid with a fresh heartbeat only.
  {
    const fx = packWorkspace();
    const lockFile = path.join(fx.ws, ".dodd", "run", "supervisor.lock.json");
    fs.mkdirSync(path.dirname(lockFile), { recursive: true });
    const now = Date.now();
    const lock = (pid, at) => fs.writeFileSync(lockFile, JSON.stringify({ pid, instanceId: "x", startedAt: at, heartbeatAt: at }));
    lock(process.pid, new Date(now).toISOString());
    check("owner: a live supervisor with a fresh heartbeat", supervisorOwnsServices(fx.ws, now));
    lock(process.pid, new Date(now - 120_000).toISOString());
    check("owner: a stale heartbeat does not count", !supervisorOwnsServices(fx.ws, now));
    lock(2 ** 30, new Date(now).toISOString());
    check("owner: a dead pid does not count", !supervisorOwnsServices(fx.ws, now));
    check("owner: discovery still lists the service", discoverServices({ ws: fx.ws, core: CORE }).some((s) => s.id === "notes-sync"));
  }
} catch (e) {
  failed++;
  console.log(`FAIL selftest threw: ${e.stack ?? e}`);
} finally {
  for (const sup of supervisors) await sup.stop().catch(() => {});
  for (const { pid, creationTime } of leftovers) {
    try {
      if (processIdentity(pid)?.creationTime === creationTime) process.kill(pid);
    } catch {
      /* gone */
    }
  }
  await sleep(300);
  for (const fx of fixtures) {
    try {
      stopServices(fx.ws); // a regression that starts a detached copy must not leave it running
    } catch {
      /* nothing recorded */
    }
    const m = readJsonFile(path.join(fx.moduleDir, "started.json"));
    try {
      if (m && isPidAlive(m.pid)) process.kill(m.pid);
    } catch {
      /* gone */
    }
    try {
      fs.rmSync(fx.ws, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* a lingering handle leaves the temp folder behind */
    }
  }
}

console.log(`pack-service-roles selftest: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
