#!/usr/bin/env node
// Self-test: the shared MCP server as a production role of the supervised start (v0.51 package K).
//   node ops/scripts/supervised-mcp-role.selftest.mjs
//
// Loopback ports from the OS only (never 38472-38475), disposable fixture workspaces under the OS temp
// folder, a stand-in web role and the real services/mcp/bin/dodd-mcp.mjs --http daemon. Covers the
// ownership decision (the same conditions as the dashboard's own launch), the production role plans,
// MCP reported ready, a web restart that leaves MCP running, a server that already runs being left
// alone, and Ctrl-C / a control stop ending the daemon the supervisor started.

import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freePorts } from "./lib/free-port.mjs";
import { childEnv, createSupervisor, httpJson, sleep } from "./lib/service-supervisor.mjs";
import { mcpRole, standinRole, writeFixtureWorkspace } from "./lib/service-roles.mjs";
import { startupEnvironments } from "./start-dashboard.mjs";
import { DASHBOARD_PORT, mcpServiceFor, productionMcpPlan, productionRoles, startSupervised } from "./lib/supervised-start.mjs";
import { isPidAlive } from "./pack-services.mjs";
import { childEnv as programEnv, OFF_FOR_WEB, restartEnv } from "../../packages/core-lib/src/child-process.mjs";
import { buildHealthReport, collectHealth } from "../../packages/core-lib/src/service-health.mjs";
import { derivedMcpPort, mcpEnvironmentFor, mcpPortFor, mcpPortProblem, mcpBridgePortSentence, mcpPortSentence, parseMcpPort, plannedMcpPort, resolveMcpBridgePort, runsMcpServer } from "../../packages/core-lib/src/mcp-ports.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FAST = { baseMs: 100, maxMs: 400, maxFailures: 3, stableMs: 60000 };
const OPTS = { backoff: FAST, healthIntervalMs: 300, heartbeatMs: 200, stopGraceMs: 8000, readyTimeoutMs: 30000 };
let passed = 0;
let failed = 0;
let last = "start";
// A hung case must fail the run with its position, not hang the runner.
const watchdog = setTimeout(() => { console.log(`FAIL selftest timed out after the check "${last}"`); process.exit(1); }, Number(process.env.SELFTEST_TIMEOUT_MS ?? 240000));
watchdog.unref();
function check(name, ok, detail = "") {
  last = name;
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
const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-mcp-role-")));
let wsCount = 0;
const newWorkspace = () => writeFixtureWorkspace(path.join(tmpRoot, `ws${++wsCount}`)).workspace;
const supervisors = [];
const strays = [];
const answers = async (port) => (await httpJson(port, "/health", { timeoutMs: 1000 }))?.status === 200;

try {
  // The ownership decision mirrors the dashboard's own launch (apps/control-plane/lib/mcp-launch.ts mcpPlan).
  const ws = newWorkspace();
  const plan = (env, over = {}) => productionMcpPlan({ env, coreRoot: CORE, workspace: ws, port: DASHBOARD_PORT, ...over });
  check("default: the supervisor owns MCP on 38474", JSON.stringify(plan({})) === JSON.stringify({ run: true, port: 38474 }));
  check("DODD_MCP_PORT moves it", plan({ DODD_MCP_PORT: " 41234 " }).port === 41234);
  check("DODD_MCP_HTTP=0: not owned, and quiet", plan({ DODD_MCP_HTTP: "0" }).run === false && plan({ DODD_MCP_HTTP: "0" }).quiet === true);
  check("a non-default dashboard port does not own the shared server", plan({}, { port: 41000 }).run === false && plan({}, { port: 41000 }).quiet === true);
  // An install moved with `dodd start --port <n>` binds its MCP port with DODD_MCP_PORT_FOR=<n> (dodd.mjs, mcpEnvironmentFor):
  // derived (<n> + 2) or explicit. Unbound, or bound to another dashboard (inherited from another install), it runs none.
  check("an install moved to 48472 owns its MCP server on 48474", JSON.stringify(plan({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" }, { port: 48472 })) === JSON.stringify({ run: true, port: 48474 }));
  check("an explicit MCP port bound to the moved dashboard wins", plan({ DODD_MCP_PORT: "40000", DODD_MCP_PORT_FOR: "48472" }, { port: 48472 }).port === 40000);
  check("an unbound or another dashboard's MCP port runs none", plan({ DODD_MCP_PORT: "40000" }, { port: 48472 }).run === false && plan({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" }, { port: 48572 }).run === false && plan({ DODD_MCP_PORT: "38474" }, { port: 38473 }).run === false);
  // What doctor and --plan report is what binds (mcpPortFor), for a launch that bypasses dodd.mjs too.
  check("38472 with install B's inherited environment binds 38474, not B's 48474", plan({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" }).port === 38474);
  check("a moved 48472 with only its binding, or an empty DODD_MCP_PORT, binds 48474, not the default 38474",
    plan({ DODD_MCP_PORT_FOR: "48472" }, { port: 48472 }).port === 48474 && plan({ DODD_MCP_PORT: " ", DODD_MCP_PORT_FOR: "48472" }, { port: 48472 }).port === 48474);
  check("a bound explicit port on 38472-38475 runs none", plan({ DODD_MCP_PORT: "38474", DODD_MCP_PORT_FOR: "48472" }, { port: 48472 }).run === false);
  check("derivedMcpPort: +2, never onto the default install's ports or out of range",
    derivedMcpPort(38472) === 38474 && derivedMcpPort(48472) === 48474 && derivedMcpPort(38473) === null && derivedMcpPort(38470) === null && derivedMcpPort(65534) === null && derivedMcpPort(1000) === null);
  check("mcpPortFor: an explicit or own-bound port, else the default install's, else derived, else none",
    mcpPortFor({ DODD_MCP_PORT: "40000" }, 48472) === 40000 && mcpPortFor({}, 48472) === 48474 && mcpPortFor({}, 38473) === null && mcpPortFor({}, 65534) === null && mcpPortFor({}) === 38474 && mcpPortFor({ DODD_MCP_PORT: " " }, 48472) === 48474);
  check("mcpPortFor: a port bound to another dashboard is inherited and ignored",
    mcpPortFor({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" }, 48572) === 48574 && mcpPortFor({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" }) === 38474 && mcpPortFor({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" }, 48472) === 48474);
  const moved = mcpEnvironmentFor({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472", OTHER: "kept" }, 48572);
  const home = mcpEnvironmentFor({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" }, 38472);
  const none = mcpEnvironmentFor({ DODD_MCP_PORT: "48474", DODD_MCP_PORT_FOR: "48472" }, 38473);
  check("mcpEnvironmentFor: install B started from install A's environment gets its own port; 38472 drops A's and binds itself; none removes it",
    moved.DODD_MCP_PORT === "48574" && moved.DODD_MCP_PORT_FOR === "48572" && moved.OTHER === "kept" && !("DODD_MCP_PORT" in home) && home.DODD_MCP_PORT_FOR === "38472"
    && !("DODD_MCP_PORT" in none) && none.DODD_MCP_PORT_FOR === "38473" && runsMcpServer(38473, none) === false);
  const prodEnv = mcpEnvironmentFor({ DODD_MCP_PORT: "41234" }, 38472);
  check("mcpEnvironmentFor keeps the default install's own explicit port, bound to 38472", prodEnv.DODD_MCP_PORT === "41234" && prodEnv.DODD_MCP_PORT_FOR === "38472");
  check("a shell the default install started does not pass its explicit port to dodd start --port 48000", mcpPortFor(prodEnv, 48000) === 48002 && plannedMcpPort(prodEnv, 48000) === 48002);
  check("plannedMcpPort, what doctor and --plan report: none for a reserved or the dashboard's own port, an explicit one bound",
    plannedMcpPort({ DODD_MCP_PORT: "38474" }, 48000) === null && plannedMcpPort({ DODD_MCP_PORT: "48000" }, 48000) === null && plannedMcpPort({ DODD_MCP_PORT: "40000" }, 48000) === 40000
    && plannedMcpPort({}, 38472) === 38474 && plannedMcpPort({ DODD_MCP_PORT: "38472" }, 38472) === null && plannedMcpPort({}, 38473) === null);
  check("ports are decimal only", Number.isNaN(parseMcpPort("0xBB82")) && Number.isNaN(parseMcpPort("1e4")) && Number.isNaN(parseMcpPort("+40000")) && parseMcpPort(" 40000 ") === 40000
    && plan({ DODD_MCP_PORT: "0xBB82" }).run === false);
  check("the dashboard's own port is never its MCP port", plan({ DODD_MCP_PORT: "38472" }).run === false);
  check("runsMcpServer: 38472 always; a moved port only bound and outside 38472-38475",
    runsMcpServer(38472, {}) && runsMcpServer(48472, { DODD_MCP_PORT: " 48474 ", DODD_MCP_PORT_FOR: "48472" }) && !runsMcpServer(48472, { DODD_MCP_PORT: "48474" }) && !runsMcpServer(48472, {}));
  check("an invalid DODD_MCP_PORT is refused with its reason", /invalid DODD_MCP_PORT/.test(plan({ DODD_MCP_PORT: "80" }).reason ?? "") && !plan({ DODD_MCP_PORT: "80" }).quiet);
  check("... and one that is the dashboard's names both services and the setting", /MCP server and the dashboard want the same port 38472.*DODD_MCP_PORT/.test(plan({ DODD_MCP_PORT: "38472" }).reason ?? ""), plan({ DODD_MCP_PORT: "38472" }).reason);
  // Why there is none, for a person: exactly when a DODD_MCP_PORT that counts here is what leaves the dashboard without a server.
  const why = (value, port = 48000, more = {}) => mcpPortProblem({ DODD_MCP_PORT: value, ...more }, port);
  for (const value of ["abc", "0", "-1", "80", "1023", "65536", "70000", "41 950", "0xBB82"]) for (const port of [38472, 48000]) check(`mcpPortProblem: '${value}' beside ${port}`, why(value, port) === "invalid-port", why(value, port));
  check("mcpPortProblem: the dashboard's own port", why("48000") === "dashboard-port" && why("38472", 38472) === "dashboard-port");
  check("mcpPortProblem: a port kept for the default install, for a moved one only", ["38472", "38473", "38474", "38475"].every((v) => why(v) === "reserved-port") && why("38474", 38472) === null);
  check("mcpPortProblem: none for a good, an empty or no value, one bound to another dashboard, or with the server off",
    [why("40000"), why(" 40000 "), why(""), why("  "), why(undefined), why("abc", 48000, { DODD_MCP_PORT_FOR: "38472" }), why("abc", 48000, { DODD_MCP_HTTP: "0" }), why(undefined, 38473)].every((x) => x === null));
  check("mcpPortProblem: the same after dodd start has bound it", ["abc", "80", "38474", "48000", "40000"].every((v) => mcpPortProblem(mcpEnvironmentFor({ DODD_MCP_PORT: v }, 48000), 48000) === why(v)));
  check("each code has one sentence with what to do", ["invalid-port", "dashboard-port", "reserved-port", "port-in-use", "other-workspace", "other-dashboard"].every((c) => /dodd log write/.test(mcpPortSentence(c)) && /^The MCP server does not run, .*; .*DODD_MCP_PORT|^The MCP server does not run, .*unset it/.test(mcpPortSentence(c, 40000)) && !/undefined|null/.test(mcpPortSentence(c))));
  const bridge = (env) => (resolveMcpBridgePort(env) === undefined ? mcpBridgePortSentence(env) : null);
  check("a bridge port that another Dodd service wants: both are named, and the setting", /MCP bridge and the MCP server/.test(bridge({ DODD_MCP_PORT: "38475" })) && /MCP bridge and the dashboard/.test(bridge({ DODD_MCP_BRIDGE_PORT: "38472" }))
    && /not a port number/.test(bridge({ DODD_MCP_BRIDGE_PORT: "80" })) && bridge({}) === null && [bridge({ DODD_MCP_PORT: "38475" }), bridge({ DODD_MCP_BRIDGE_PORT: "80" })].every((s) => /set DODD_MCP_BRIDGE_PORT to a free port$/.test(s)));
  const healthOf = async (env) => (await collectHealth({ workspace: ws, dashboardDir: ws, version: "1.0.0", embedded: null, mcpPort: 1, env: { DODD_DASHBOARD_PORT: "48000", ...env } })).roles.mcp;
  const told = await healthOf(mcpEnvironmentFor({ DODD_MCP_PORT: "abc" }, 48000));
  check("health carries the code beside the reason it had, never the value", told.portProblem === "invalid-port" && told.state === "down" && told.reason === "no-answer" && !JSON.stringify(told).includes("abc"), JSON.stringify(told));
  let asked = 0;
  const itself = http.createServer((req, res) => { asked++; res.end("{}"); }).listen(0, "127.0.0.1");
  await new Promise((r) => itself.once("listening", r));
  const ownPort = itself.address().port, ownEnv = { DODD_MCP_PORT: String(ownPort), DODD_MCP_PORT_FOR: String(ownPort), DODD_DASHBOARD_PORT: String(ownPort) };
  const own = (await collectHealth({ workspace: ws, dashboardDir: ws, version: "1.0.0", embedded: null, mcpPort: ownPort, env: ownEnv })).roles.mcp;
  check("health does not ask the dashboard itself when DODD_MCP_PORT is its own port", asked === 0 && own.portProblem === "dashboard-port" && own.state === "down" && own.reason === "no-answer", `${asked} ${JSON.stringify(own)}`);
  await new Promise((r) => itself.close(r));
  check("health has no such field for a good port, or for a dashboard that dodd start did not bind", !("portProblem" in await healthOf(mcpEnvironmentFor({ DODD_MCP_PORT: "40000" }, 48000))) && !("portProblem" in await healthOf({ DODD_MCP_PORT: "abc" })));
  check("a workspace without content/ is refused", /no content/.test(plan({}, { workspace: path.join(tmpRoot, "empty") }).reason ?? ""));
  check("a core without the server script is refused", /script is missing/.test(plan({}, { coreRoot: tmpRoot }).reason ?? ""));

  // The production roles: web restarts leave MCP alone because web no longer starts it.
  const dashboardEnv = { DODD_HOME: ws, PATH: "p", DODD_MCP_BRIDGE_TOKEN: "fixture-bridge" };
  const helperEnv = { DODD_HOME: ws, PATH: "p" };
  const off = productionRoles({ coreRoot: CORE, workspace: ws, dashboardEnv, helperEnv });
  check("without MCP ownership web keeps its own server", off.map((r) => r.name).join() === "web,scheduler" && !("DODD_MCP_HTTP" in off[0].build({}).env));
  const on = productionRoles({ coreRoot: CORE, workspace: ws, dashboardEnv, helperEnv, mcp: { port: 41234 } });
  check("with MCP ownership: web, mcp, scheduler", on.map((r) => r.name).join() === "web,mcp,scheduler");
  check("web then starts no MCP server of its own", on[0].build({}).env.DODD_MCP_HTTP === "0" && on[0].build({}).baseEnv === dashboardEnv);
  const mp = on[1].build({ supervisorPid: 4242 });
  check("mcp plan: --http on its port for this workspace, tied to the launcher", mp.args.slice(1).join(" ") === `--http --port 41234 --ws ${ws} --parent-pid 4242` && on[1].port === 41234, mp.args.join(" "));
  check("mcp plan: the launcher's environment without bridge credentials, dashboard URL on the web port", mp.baseEnv === helperEnv && !("DODD_MCP_BRIDGE_TOKEN" in mp.baseEnv) && mp.env.DODD_DASHBOARD_URL === `http://127.0.0.1:${DASHBOARD_PORT}`);
  check("DODD_SCHEDULER=0 keeps MCP: web and mcp", productionRoles({ coreRoot: CORE, workspace: ws, dashboardEnv: { ...dashboardEnv, DODD_SCHEDULER: "0" }, helperEnv, mcp: { port: 41234 } }).map((r) => r.name).join() === "web,mcp");

  // Update now and Restart: the web process's environment goes to the updater, which starts Dodd with it.
  const start = (env) => {
    const mcp = mcpServiceFor({ env, coreRoot: CORE, workspace: ws, port: DASHBOARD_PORT });
    const roles = productionRoles({ coreRoot: CORE, workspace: ws, dashboardEnv: env, helperEnv: env, mcp });
    const web = roles[0].build({});
    // As the supervisor makes it (service-supervisor.mjs roleEnv).
    return { roles: roles.map((r) => r.name).join(), web: programEnv({ env: { ...web.baseEnv, ...web.env }, inherited: web.baseEnv }).env };
  };
  const switches = (env) => ["DODD_SCHEDULER", "DODD_MCP_HTTP"].map((n) => env[n] ?? "-").join();
  for (const [what, own, roles] of [
    ["nothing turned off", {}, "web,mcp,scheduler"],
    ["DODD_SCHEDULER=0", { DODD_SCHEDULER: "0" }, "web,mcp"],
    ["DODD_MCP_HTTP=0", { DODD_MCP_HTTP: "0" }, "web,scheduler"],
    ["both turned off", { DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0" }, "web"],
  ]) {
    let env = { DODD_HOME: ws, PATH: "p", ...own };
    const seen = [], handed = [];
    for (let press = 0; press < 3; press++) {
      const now = start(env);
      seen.push(now.roles);
      check(`${what}, start ${press + 1}: web itself runs no scheduler and no MCP server`, switches(now.web) === "0,0", switches(now.web));
      env = restartEnv(ws, CORE, now.web);
      handed.push(switches(env), switches(programEnv({ env: now.web, program: "claude", inherited: now.web }).env));
    }
    check(`${what}: the same roles after the button, and after a second time`, seen.every((r) => r === roles), seen.join(" | "));
    check(`${what}: the updater, and a job or an agent that the dashboard starts, get only the owner's own`, handed.every((h) => h === switches(own)) && !(OFF_FOR_WEB in env), handed.join(" | "));
  }
  // A note that the shell holds is no note of this start: it hides nothing and turns nothing on.
  for (const note of ["PATH,DODD_HOME,DODD_FIXTURE_NAME", "DODD_SCHEDULER,DODD_MCP_HTTP"]) {
    const shell = { DODD_HOME: ws, PATH: "p", DODD_FIXTURE_NAME: "f", [OFF_FOR_WEB]: note };
    const kept = (env) => env.PATH === "p" && env.DODD_HOME === ws && env.DODD_FIXTURE_NAME === "f";
    check(`a shell's ${OFF_FOR_WEB}=${note} hides no other name from a program`, kept(programEnv({ env: shell }).env) && kept(restartEnv(ws, CORE, shell)));
    const { dashboardEnv: env, helperEnv: helper } = startupEnvironments(shell);
    const again = restartEnv(ws, CORE, start(env).web);
    check(`a shell's ${OFF_FOR_WEB}=${note}: the scheduler and the MCP server come back after the button`, switches(again) === "-,-" && kept(again) && !(OFF_FOR_WEB in helper), switches(again));
    const off = startupEnvironments({ ...shell, DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0" }).dashboardEnv;
    check(`a shell's ${OFF_FOR_WEB}=${note}: what the owner turned off stays off without the supervisor`, switches(programEnv({ env: off, inherited: shell }).env) === "0,0");
  }
  let threw = false;
  try { mcpRole({ coreRoot: CORE, workspace: ws, port: 38474, dashboardPort: 41000 }); } catch { threw = true; }
  check("an isolated mcp role still refuses a reserved port", threw);

  // A real daemon under a real supervisor, a stand-in web, a free port for each.
  const [webPort, mcpPort] = await freePorts(2);
  const live = (workspace) => [
    standinRole({ kind: "web", port: webPort, workspace }),
    mcpRole({ coreRoot: CORE, workspace, port: mcpPort, dashboardPort: webPort, production: true, baseEnv: childEnv({}) }),
  ];
  const notes = [];
  const echo = (role, line) => notes.push(`${role}: ${line}`);
  const signals = new EventEmitter();
  const started = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: ws }, helperEnv: { DODD_HOME: ws }, roles: live(ws), supervisorOptions: { ...OPTS, readyTimeoutMs: 60000 }, signals, echo });
  if (started.supervisor) supervisors.push(started.supervisor);
  check("the supervised start reports MCP ready", started.mode === "supervised" && started.status.roles.mcp?.state === "ready" && started.status.roles.mcp.port === mcpPort, JSON.stringify(started.status?.roles?.mcp ?? started));
  const mcpPid = started.supervisor.status().roles.mcp.pid;
  const body = (await httpJson(mcpPort, "/health", { timeoutMs: 1000 }))?.body;
  check("the daemon on the port is the one the supervisor started", body?.service === "dodd-mcp" && body.pid === mcpPid);

  // Planning is static: it names the port whether or not a server answers there (the role decides under the lock).
  const [freeMcp] = await freePorts(1);
  check("the plan owns the configured port on the prod dashboard, answering server or not", mcpServiceFor({ env: { DODD_MCP_PORT: String(mcpPort) }, coreRoot: CORE, workspace: ws, port: DASHBOARD_PORT, echo })?.port === mcpPort && mcpServiceFor({ env: { DODD_MCP_PORT: String(freeMcp) }, coreRoot: CORE, workspace: ws, port: DASHBOARD_PORT, echo })?.port === freeMcp);
  check("off the prod dashboard port there is no plan", mcpServiceFor({ env: {}, coreRoot: CORE, workspace: ws, port: 41000, echo }) === null);

  // Web restart: MCP keeps its pid and keeps answering.
  const webPid = started.supervisor.status().roles.web.pid;
  const restarted = await started.supervisor.restartRole("web");
  const after = started.supervisor.status().roles;
  check("web restarts", restarted.state === "ready" && restarted.pid !== webPid);
  check("MCP survives the web restart: same pid, still ready, still answering", after.mcp.pid === mcpPid && after.mcp.state === "ready" && after.mcp.restarts === 0 && (await answers(mcpPort)));

  // A second launcher for the same workspace is refused by the workspace lock before anything is said about MCP.
  notes.length = 0;
  check("the plan still names the port while that server answers (the role decides, under the lock)", mcpServiceFor({ env: { DODD_MCP_PORT: String(mcpPort) }, coreRoot: CORE, workspace: ws, port: DASHBOARD_PORT, echo })?.port === mcpPort);
  const dup = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: ws }, helperEnv: { DODD_HOME: ws }, roles: live(ws), supervisorOptions: OPTS, signals: new EventEmitter(), echo });
  check("a second launcher for the same workspace falls back on the lock and never reports on the server it did not start", dup.mode === "fallback" && /another supervisor/.test(dup.reason) && !notes.some((n) => /MCP|mcp/.test(n)) && (await answers(mcpPort)) && isPidAlive(mcpPid), JSON.stringify({ mode: dup.mode, reason: dup.reason, notes }));
  // Another workspace's launcher meets the running server: its mcp role refuses, the server is left alone.
  const ws4 = newWorkspace();
  const [webPort4] = await freePorts(1);
  const foreignLauncher = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: ws4 }, helperEnv: { DODD_HOME: ws4 }, signals: new EventEmitter(), supervisorOptions: OPTS, echo,
    roles: [standinRole({ kind: "web", port: webPort4, workspace: ws4 }), mcpRole({ coreRoot: CORE, workspace: ws4, port: mcpPort, dashboardPort: webPort4, production: true, baseEnv: childEnv({}) })] });
  if (foreignLauncher.supervisor) supervisors.push(foreignLauncher.supervisor);
  const refusedRole = foreignLauncher.supervisor?.status().roles.mcp;
  check("a launcher of another workspace refuses its mcp role (already-running) and leaves the server alone", foreignLauncher.mode === "supervised" && refusedRole?.state === "refused" && refusedRole.refused?.code === "already-running" && /another workspace/.test(refusedRole.refused?.message ?? ""), JSON.stringify(refusedRole));
  await foreignLauncher.supervisor.stop();
  check("stopping that launcher leaves the server it did not start running", (await answers(mcpPort)) && isPidAlive(mcpPid));

  // The launcher's own hand-off to the role plan, with a stub supervisor that only captures the roles
  // (no process starts): which roles startSupervised builds at 38472, and what web is told.
  const planned = async (extra) => {
    let roles = null;
    const roleStates = () => Object.fromEntries((roles ?? []).map((r) => [r.name, { state: r.name === "web" ? "ready" : "idle" }]));
    const stub = (options) => {
      roles = options.roles;
      return { on() {}, status: () => ({ roles: roleStates() }), start: async () => ({ roles: roleStates() }), startRole: async () => ({}), stop: async () => {} };
    };
    const signals = new EventEmitter();
    const r = await startSupervised({ coreRoot: CORE, helperEnv: { DODD_HOME: ws }, create: stub, signals, echo, pollMs: 60000, ...extra });
    signals.emit("SIGINT");
    await r.done;
    return roles;
  };
  const names = (roles) => roles.map((r) => r.name).join();
  const webEnv = (roles) => roles.find((r) => r.name === "web").build({}).env;
  const owned = await planned({ dashboardEnv: { DODD_HOME: ws, DODD_MCP_PORT: String(freeMcp) }, port: DASHBOARD_PORT });
  check("startSupervised at 38472 on a free MCP port builds web, mcp, scheduler; web starts no server of its own", names(owned) === "web,mcp,scheduler" && webEnv(owned).DODD_MCP_HTTP === "0" && owned.find((r) => r.name === "mcp").port === freeMcp && owned.filter((r) => r.name !== "web").every((r) => r.deferred), names(owned));
  const injected = await planned({ dashboardEnv: { DODD_HOME: ws }, port: DASHBOARD_PORT, mcp: { port: freeMcp } });
  check("an injected mcp option reaches the role plan", names(injected) === "web,mcp,scheduler" && webEnv(injected).DODD_MCP_HTTP === "0");
  const stagingPort = await planned({ dashboardEnv: { DODD_HOME: ws, DODD_MCP_PORT: String(freeMcp) }, port: 41000 });
  check("off the prod port: web and scheduler only", names(stagingPort) === "web,scheduler");
  const offByEnv = await planned({ dashboardEnv: { DODD_HOME: ws, DODD_MCP_HTTP: "0", DODD_MCP_PORT: String(freeMcp) }, port: DASHBOARD_PORT });
  check("DODD_MCP_HTTP=0: no mcp role", names(offByEnv) === "web,scheduler");

  // Ctrl-C: the supervisor stops the daemon it owns.
  signals.emit("SIGINT");
  check("Ctrl-C ends the launcher with exit 0", (await Promise.race([started.done, sleep(30000).then(() => "timeout")])) === 0);
  check("Ctrl-C stopped the MCP daemon", await eventually(async () => !isPidAlive(mcpPid) && !(await answers(mcpPort)), 15000));

  // A control stop (stop-running) does the same; and a daemon the supervisor did not start is never stopped by it.
  const ws2 = newWorkspace();
  const second = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: ws2 }, helperEnv: { DODD_HOME: ws2 }, roles: live(ws2), supervisorOptions: { ...OPTS, readyTimeoutMs: 60000 }, signals: new EventEmitter() });
  if (second.supervisor) supervisors.push(second.supervisor);
  const pid2 = second.supervisor?.status().roles.mcp?.pid;
  check("a second start on the freed port owns a new daemon", second.mode === "supervised" && pid2 && pid2 !== mcpPid && (await answers(mcpPort)));
  // `service-supervisor.mjs stop --wait` is what stop-running and `dodd stop` ask the workspace's supervisor.
  // Async: this process hosts the supervisor and must keep answering the request.
  const stopStatus = await new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(CORE, "ops", "scripts", "service-supervisor.mjs"), "stop", "--ws", ws2, "--wait"], { windowsHide: true, stdio: "ignore" });
    c.on("exit", resolve);
  });
  check("a control stop ends it", stopStatus === 0 && (await second.done) === 0 && await eventually(async () => !isPidAlive(pid2) && !(await answers(mcpPort)), 15000));

  // A leftover MCP server of a dead supervisor of this workspace (its record names it, its supervisor is gone) is
  // verified and stopped when the next supervisor starts; a fresh one then runs. Its parent here is this process.
  const ws5 = newWorkspace();
  const [webPort5] = await freePorts(1);
  const leftover = spawn(process.execPath, [path.join(CORE, "services", "mcp", "bin", "dodd-mcp.mjs"), "--http", "--port", String(mcpPort), "--ws", ws5, "--parent-pid", String(process.pid)], { windowsHide: true, stdio: "ignore" });
  strays.push(leftover.pid);
  check("the leftover daemon answers", await eventually(() => answers(mcpPort), 30000));
  fs.mkdirSync(path.join(ws5, ".dodd", "run"), { recursive: true });
  fs.writeFileSync(path.join(ws5, ".dodd", "run", "role-mcp.json"), JSON.stringify({ role: "mcp", kind: "mcp", pid: leftover.pid, token: "gone", port: mcpPort, startedAt: new Date().toISOString(), supervisorPid: 2147483646, verifiable: true }));
  check("the plan names the port with a leftover answering on it", mcpServiceFor({ env: { DODD_MCP_PORT: String(mcpPort) }, coreRoot: CORE, workspace: ws5, port: DASHBOARD_PORT, echo })?.port === mcpPort);
  const reclaimed = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: ws5 }, helperEnv: { DODD_HOME: ws5 }, signals: new EventEmitter(), supervisorOptions: { ...OPTS, readyTimeoutMs: 60000 }, echo,
    roles: [standinRole({ kind: "web", port: webPort5, workspace: ws5 }), mcpRole({ coreRoot: CORE, workspace: ws5, port: mcpPort, dashboardPort: webPort5, production: true, baseEnv: childEnv({}) })] });
  if (reclaimed.supervisor) supervisors.push(reclaimed.supervisor);
  const fresh = reclaimed.supervisor?.status().roles.mcp;
  check("the verified leftover is stopped and a fresh server is owned", reclaimed.mode === "supervised" && fresh?.state === "ready" && fresh.pid !== leftover.pid && !isPidAlive(leftover.pid) && (await answers(mcpPort)), JSON.stringify(fresh));
  await reclaimed.supervisor?.stop();

  // An HTTP squatter on all addresses that keeps connections alive: the daemon binds 127.0.0.1 beside it and must still
  // become ready (readiness probes must not reuse a connection that reached the squatter).
  const ws6 = newWorkspace();
  const [webPort6] = await freePorts(1);
  const { createServer: createHttp } = await import("node:http");
  const wildcard = createHttp((req, res) => { res.statusCode = 404; res.end("no"); });
  await new Promise((r) => wildcard.listen(mcpPort, "0.0.0.0", r));
  try {
    const began = Date.now();
    const beside = await startSupervised({ coreRoot: CORE, dashboardEnv: { DODD_HOME: ws6 }, helperEnv: { DODD_HOME: ws6 }, signals: new EventEmitter(), supervisorOptions: { ...OPTS, readyTimeoutMs: 20000 }, echo,
      roles: [standinRole({ kind: "web", port: webPort6, workspace: ws6 }), mcpRole({ coreRoot: CORE, workspace: ws6, port: mcpPort, dashboardPort: webPort6, production: true, baseEnv: childEnv({}) })] });
    if (beside.supervisor) supervisors.push(beside.supervisor);
    const rr = beside.supervisor?.status().roles.mcp;
    // Windows lets the daemon bind 127.0.0.1 beside a listener on all addresses, so the role must become ready (this fails
    // if readiness probes reuse a connection that reached the squatter). Linux and macOS refuse that bind: a clean
    // port-in-use refusal, no backoff loop, and no wait for the ready timeout.
    if (process.platform === "win32") {
      check("an HTTP squatter on all addresses (keep-alive) does not keep the mcp role from becoming ready", beside.mode === "supervised" && rr?.state === "ready" && rr.restarts === 0, JSON.stringify(rr));
    } else {
      check("an HTTP squatter on all addresses blocks the 127.0.0.1 bind here: a clean port-in-use refusal, no retry loop", beside.mode === "supervised" && rr?.state === "refused" && rr.refused?.code === "port-in-use" && rr.restarts === 0 && Date.now() - began < 10000, JSON.stringify(rr));
    }
    await beside.supervisor?.stop();
  } finally {
    wildcard.closeAllConnections();
    await new Promise((r) => wildcard.close(r));
  }

  // A foreign listener on the port is refused, not stopped; web stays up.
  // A web server that is not MCP (404 for everything).
  const { createServer } = await import("node:http");
  const foreign = createServer((req, res) => { res.statusCode = 404; res.end("no"); });
  await new Promise((r) => foreign.listen(mcpPort, "127.0.0.1", r));
  try {
    const ws3 = newWorkspace();
    const third = createSupervisor({ workspace: ws3, roles: live(ws3).map((r) => (r.name === "web" ? r : { ...r, deferred: true })), ...OPTS });
    supervisors.push(third);
    await third.start();
    await third.startRole("mcp").catch(() => {});
    const m = third.status().roles.mcp;
    check("a foreign listener is refused (port-in-use) and left running", m.state === "refused" && m.refused?.code === "port-in-use" && foreign.listening && third.status().roles.web.state === "ready", JSON.stringify(m));
    await third.stop();
  } finally {
    foreign.closeAllConnections();
    await new Promise((r) => foreign.close(r));
  }

  // /api/health: with no mcp role of its own (a server already running), or a refused one, the report says what answers on the port.
  const supervisor = { roles: { web: { kind: "web", state: "ready", pid: 11 }, scheduler: { kind: "scheduler", state: "ready", pid: 12 } } };
  const mcpOf = (sup, mcp) => buildHealthReport({ self: { pid: 1, uptimeMs: 1 }, supervisor: sup, mcp, scope: "all" }).roles.mcp;
  const answering = { live: true, state: "ready", pid: 99, version: "0.51.0", startedAt: new Date().toISOString() };
  check("health: no mcp role and a server answering is reported live, from the probe", mcpOf(supervisor, answering).live === true && mcpOf(supervisor, answering).source === "probe");
  check("health: no mcp role and nothing answering is down, not absent", mcpOf(supervisor, { live: false, state: "down", reason: "no-answer" }).state === "down");
  const withMcp = (role) => ({ roles: { ...supervisor.roles, mcp: { kind: "mcp", ...role } } });
  check("health: a refused mcp role (server left alone) reports the server that answers, and keeps its refusal code", mcpOf(withMcp({ state: "refused", refused: { code: "already-running" } }), answering).live === true && mcpOf(withMcp({ state: "refused", refused: { code: "port-in-use" } }), { live: false, state: "down", reason: "not-dodd-mcp" }).refused === "port-in-use");
  check("health: a ready mcp role keeps the supervisor's own view", mcpOf(withMcp({ state: "ready", pid: 99 }), answering).source === "supervisor");
} catch (e) {
  failed++;
  console.log(`FAIL selftest threw: ${e.stack ?? e}`);
} finally {
  for (const sup of supervisors) await sup.stop().catch(() => {});
  for (const pid of strays) { try { if (isPidAlive(pid)) process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
  await sleep(300);
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* a lingering handle is reported by the temp folder remaining */
  }
}

console.log(`${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
