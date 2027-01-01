// Supervised production start (v0.50 package 2.5, follow-on item 1).
//
// start-dashboard.mjs (start.bat, start.sh) starts the dashboard (web) and the
// scheduler as sibling roles under createSupervisor instead of one `next dev`
// process that runs the scheduler inside it:
//
//   web        `next dev` on 127.0.0.1:38472 with DODD_SCHEDULER=0, from the
//              launcher's full environment (bridge credentials included). The
//              MCP bridge still starts inside it. A release artifact (core-dist.mjs)
//              runs `next start` on its shipped build instead.
//   mcp        the shared MCP server (services/mcp/bin/dodd-mcp.mjs --http), from the
//              environment without bridge credentials, on the prod dashboard only
//              (not under DODD_MCP_HTTP=0); web then runs with DODD_MCP_HTTP=0, so a
//              web restart leaves MCP running and Ctrl-C stops both. A healthy MCP
//              server that already runs (an earlier unsupervised start, or another
//              workspace's) is left alone: the role refuses as "already-running".
//   scheduler  supervisor-roles/scheduler.mjs with live jobs, from the launcher's
//              environment without bridge credentials; it takes the workspace's
//              scheduler lease like the embedded scheduler does.
//   pack-<id>  one role per service of an active pack (pack-services.mjs
//              discoverServices, so the pack gate and contributions apply), from the
//              same environment as the scheduler. A service already running from an
//              earlier unsupervised start is left to it and gets no role.
//
// Fallback: the caller starts the dashboard directly, as before, when
// DODD_SUPERVISOR=0, when no workspace is set, when the supervisor cannot start,
// or when web is not ready. A scheduler that refuses (no node:sqlite) leaves web
// supervised: the embedded scheduler would refuse for the same reason.

import fs from "node:fs";
import path from "node:path";
import { LOOPBACK_HOST, createSupervisor } from "./service-supervisor.mjs";
import { mcpRole, packServiceRole, probeWebHealth, schedulerRole } from "./service-roles.mjs";
import { isManagedMcpPort, mcpPortFor, runsMcpServer } from "../../../packages/core-lib/src/mcp-ports.mjs";
import { andNames, installedNeeds, OFF_FOR_WEB } from "../../../packages/core-lib/src/child-process.mjs";
import { discoverServices } from "../pack-services.mjs";
import { coreDist } from "../../../packages/core-lib/src/core-dist.mjs";
import { dashboardEnvironment } from './launch-port.mjs';
import { WEB_END, nextWebCommand } from './next-project.mjs';

export const DASHBOARD_PORT = 38472;
/** `next dev` compiles on first request; the first /api/health can take minutes on a cold cache. */
export const WEB_READY_TIMEOUT_MS = 300_000;

/** Why a supervised start is not attempted, or null to attempt one. */
export function supervisedStartBlocked(env = process.env) {
  if (env.DODD_SUPERVISOR === "0") return "DODD_SUPERVISOR=0";
  if (!env.DODD_HOME) return "no workspace (DODD_HOME is not set)";
  return null;
}

/**
 * Whether the supervisor owns the shared MCP server: the same conditions as the dashboard's own launch
 * (apps/control-plane/lib/mcp-launch.ts mcpPlan). Pure; `exists` is for tests.
 */
export function productionMcpPlan({ env, coreRoot, workspace, port, exists = fs.existsSync }) {
  if (env.DODD_MCP_HTTP === "0") return { run: false, quiet: true, reason: "DODD_MCP_HTTP=0" };
  // An install moved with `dodd start --port <n>` brings its own MCP port (dodd.mjs derives it); other ports do not run one.
  if (!runsMcpServer(port, env)) return { run: false, quiet: true, reason: `port ${port} is not the prod dashboard (${DASHBOARD_PORT}) or an install moved with dodd start --port; the shared MCP server stays with it` };
  // The port doctor and `dodd start --plan` report: an inherited port bound to another dashboard never binds here.
  const mcpPort = mcpPortFor(env, port);
  if (mcpPort === port) return { run: false, reason: `the MCP server and the dashboard want the same port ${port}: unset DODD_MCP_PORT or set it to a free port` };
  if (mcpPort === null || !isManagedMcpPort(mcpPort)) return { run: false, reason: `invalid DODD_MCP_PORT (${env.DODD_MCP_PORT?.trim() ?? "none for this port"})` };
  if (!exists(path.join(workspace, "content"))) return { run: false, reason: "workspace has no content/ folder" };
  if (!exists(path.join(coreRoot, "services", "mcp", "bin", "dodd-mcp.mjs"))) return { run: false, reason: "the MCP server script is missing" };
  return { run: true, port: mcpPort };
}

/**
 * The MCP port to plan a role for, or null with the reason echoed. Planning is only the static decision: whether a
 * server already answers there is checked by the role itself once this supervisor holds the workspace lock, so a
 * second launcher never reports on a server it did not meet, and a leftover server of a dead supervisor of this
 * workspace is reclaimed (verified, then stopped) rather than mistaken for a foreign one.
 */
export function mcpServiceFor({ env, coreRoot, workspace, port, echo = null }) {
  const plan = productionMcpPlan({ env, coreRoot, workspace, port });
  if (!plan.run) {
    if (!plan.quiet) echo?.("supervisor", `MCP server not supervised: ${plan.reason}`);
    return null;
  }
  return { port: plan.port };
}

const BRIDGE_NAMES = ["DODD_MCP_BRIDGE_TOKEN", "DODD_MCP_BRIDGE_HEADERS"];

/**
 * The production roles: web, the shared MCP server when `mcp` ({ port }) is given, the scheduler unless
 * DODD_SCHEDULER=0, and one role per pack service given. Pure.
 */
export function productionRoles({ coreRoot, workspace, dashboardEnv, helperEnv, port = DASHBOARD_PORT, dist = "source", webReadyTimeoutMs = WEB_READY_TIMEOUT_MS, webCommand = null, services = [], rediscover = null, mcp = null }) {
  const dashboard = path.join(coreRoot, "apps", "control-plane");
  const started = () => {
    // dist "artifact": `next start` on the shipped build (lib/next-project.mjs nextWebCommand).
    const command = webCommand ?? nextWebCommand(dashboard, dashboardEnvironment(dashboardEnv, port, dist), port, dist);
    return { ...command, args: [...WEB_END.args, ...command.args] };
  };
  // The scheduler (and the MCP server, once the supervisor owns it) is its own role; the dashboard keeps its bridge.
  const off = ["DODD_SCHEDULER", ...(mcp ? ["DODD_MCP_HTTP"] : [])];
  // Those that the owner did not turn off themselves: they are for this process only.
  const offForWeb = off.filter((name) => dashboardEnv[name] !== "0").join(",");
  const web = {
    name: "web",
    kind: "web",
    port,
    stop: "kill",
    verifiable: false, // an HTTP answer cannot prove which pid owns the listener
    readyTimeoutMs: webReadyTimeoutMs,
    build: () => ({
      ...started(),
      baseEnv: dashboardEnv,
      needs: () => andNames(installedNeeds(workspace, coreRoot, { env: dashboardEnv }), BRIDGE_NAMES),
      env: { ...dashboardEnvironment(dashboardEnv, port, dist), DODD_HOME: workspace, ...Object.fromEntries(off.map((name) => [name, "0"])), [OFF_FOR_WEB]: offForWeb, ...WEB_END.env },
    }),
    probe: () => probeWebHealth(port),
  };
  // rediscover(): the current service list, so each launch (a restart after a crash too) re-checks the pack gate.
  const current = rediscover ? (id) => () => rediscover().find((s) => s.id === id) ?? null : () => null;
  const packs = services.filter((s) => !s.runningPid).map((service) => packServiceRole({ service, workspace, baseEnv: helperEnv, current: rediscover ? current(service.id) : null }));
  const mcpRoles = mcp ? [mcpRole({ coreRoot, workspace, port: mcp.port, dashboardPort: port, production: true, baseEnv: helperEnv })] : [];
  if (dashboardEnv.DODD_SCHEDULER === "0") return [web, ...mcpRoles, ...packs];
  const base = schedulerRole({ workspace, allowLiveJobs: true });
  const scheduler = { ...base, build: (ctx) => ({ ...base.build(ctx), baseEnv: helperEnv, needs: () => installedNeeds(workspace, coreRoot, { env: helperEnv }) }) };
  return [web, ...mcpRoles, scheduler, ...packs];
}

/** The services of active packs, or none when discovery fails (the dashboard still starts). */
export function packServicesFor({ workspace, coreRoot, port = DASHBOARD_PORT, echo = null, discover = discoverServices }) {
  try {
    const services = discover({ ws: workspace, core: coreRoot, port });
    for (const s of services) if (s.runningPid) echo?.("supervisor", `pack service ${s.id} already runs as pid ${s.runningPid} (started outside the supervisor); not supervised`);
    return services;
  } catch (e) {
    echo?.("supervisor", `pack services not started: ${e?.message ?? e}`);
    return [];
  }
}

const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"]; // SIGHUP: a closed Windows console window

/**
 * Start web and the scheduler under a supervisor and own their lifecycle. Resolves to
 *   { mode: "supervised", supervisor, status, done }  done resolves to the exit code
 *       (0 after Ctrl-C, SIGTERM, SIGHUP or a control `stop`; 1 when web gave up)
 *       once everything has stopped;
 *   { mode: "stopped", reason, status }   a stop arrived before web was ready;
 *   { mode: "fallback", reason, status }  start the dashboard directly instead.
 * In every case but "supervised" the supervisor has already stopped.
 *
 * Every role but web is deferred until web is ready: the launcher commits to the
 * supervised path only then. A scheduler started beside a web that never comes up
 * would begin boot catch-up, and the fallback's stop would cut that run short and
 * record it as interrupted (handled), so the fallback's own scheduler would never
 * run it. The stop and signal listeners are attached before the supervisor starts,
 * so a stop that arrives while web is starting stops it at once and no deferred
 * role is started after it.
 */
export async function startSupervised({ coreRoot, dashboardEnv, helperEnv, port, dist = coreRoot ? coreDist(coreRoot) : "source", echo, roles = null, supervisorOptions = {}, create = createSupervisor, signals = process, pollMs = 2000, mcp: mcpOption }) {
  const blocked = supervisedStartBlocked(dashboardEnv);
  if (blocked) return { mode: "fallback", reason: blocked };
  const workspace = path.resolve(dashboardEnv.DODD_HOME);
  let supervisor = null;
  let stopWhy = null;
  let stopped = null;
  let timer = null;
  let resolveDone;
  const done = new Promise((resolve) => (resolveDone = resolve));
  const handlers = STOP_SIGNALS.map((sig) => [sig, () => requestStop(0, sig)]);
  const detach = () => {
    clearInterval(timer);
    for (const [sig, fn] of handlers) signals?.off?.(sig, fn);
  };
  function requestStop(code, why) {
    if (stopWhy) return;
    stopWhy = why;
    stopped = Promise.resolve(supervisor?.stop())
      .catch(() => {})
      .then(() => {
        detach();
        resolveDone(code);
      });
  }
  for (const [sig, fn] of handlers) signals?.once?.(sig, fn);
  const stoppedResult = async () => {
    await stopped;
    return { mode: "stopped", reason: stopWhy, status: supervisor?.status() ?? null };
  };
  try {
    const mcp = roles ? null : mcpOption !== undefined ? mcpOption : mcpServiceFor({ env: dashboardEnv, coreRoot, workspace, port, echo });
    supervisor = create({
      workspace,
      roles: (roles ?? productionRoles({ coreRoot, workspace, dashboardEnv, helperEnv, port, dist, mcp, services: packServicesFor({ workspace, coreRoot, port, echo }), rediscover: () => packServicesFor({ workspace, coreRoot, port }) })).map((r) => (r.name === "web" ? r : { ...r, deferred: true })),
      redactRoots: [[workspace, "<workspace>"], [coreRoot, "<core>"]],
      echo,
      ...supervisorOptions,
    });
    supervisor.on("stop-requested", () => requestStop(0, "stop requested"));
    const first = await supervisor.start();
    if (stopWhy) return await stoppedResult();
    const web = first.roles.web;
    if (web?.state !== "ready") {
      detach();
      await supervisor.stop();
      return { mode: "fallback", reason: `web did not become ready (${web?.state ?? "missing"}${web?.refused ? `: ${web.refused.code}` : ""})`, status: supervisor.status() };
    }
    for (const name of Object.keys(first.roles)) {
      if (stopWhy) break;
      if (name !== "web") await supervisor.startRole(name).catch(() => {});
    }
    if (stopWhy) return await stoppedResult();
    timer = setInterval(() => {
      if (supervisor.status().roles.web?.state === "failed") requestStop(1, "web failed");
    }, pollMs);
    return { mode: "supervised", supervisor, status: supervisor.status(), done };
  } catch (e) {
    if (stopWhy) return await stoppedResult();
    detach();
    await supervisor?.stop().catch(() => {});
    return { mode: "fallback", reason: e?.code === "supervisor-already-running" ? e.message : `supervisor failed: ${e?.message ?? e}` };
  }
}
