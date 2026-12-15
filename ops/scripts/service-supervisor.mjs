#!/usr/bin/env node
// Isolated service supervisor CLI (v0.50 package 2.5, service-lifecycle slice).
// Runs web, MCP and scheduler as separately supervised loopback processes.
// Its `start` stays isolated and refuses the production ports (38472-38475); the
// production launcher (start-dashboard.mjs) uses the same library through
// lib/supervised-start.mjs. `stop --ws <workspace>` stops either kind.
//
//   node ops/scripts/service-supervisor.mjs fixture --dir <dir>
//   node ops/scripts/service-supervisor.mjs start   --ws <dir> [--web-port N] [--mcp-port N]
//                                           [--web standin|next] [--mcp real|standin]
//                                           [--scheduler real|standin] [--allow-live-jobs] [--allow-real-workspace]
//   node ops/scripts/service-supervisor.mjs status  --ws <dir>
//   node ops/scripts/service-supervisor.mjs restart <web|mcp|scheduler> --ws <dir>
//   node ops/scripts/service-supervisor.mjs probe   --ws <dir>
//   node ops/scripts/service-supervisor.mjs stop    --ws <dir> [--if-running] [--wait] [--port N]
//
// `start` runs in the foreground and prints the status when every role has settled.
// `status`, `restart`, `probe` and `stop` talk to it through a token-protected
// loopback control port, so they still answer when the web role is down.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "../../packages/core-lib/src/is-main.mjs";
import { isPidAlive } from "./pack-services.mjs";
import {
  assertIsolated,
  controlRequest,
  createSupervisor,
  freePorts,
  httpJson,
  readJson,
  readStatus,
  runDirOf,
} from "./lib/service-supervisor.mjs";
import { FIXTURE_MARKER, mcpRole, schedulerRole, standinRole, webRole, writeFixtureWorkspace } from "./lib/service-roles.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function parseArgs(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags[key] = true;
      else flags[key] = argv[++i];
    } else rest.push(argv[i]);
  }
  return { flags, rest };
}

/** Build the three role specs for a workspace. Throws on an unsafe request. */
export async function buildRoles({ workspace, coreRoot = CORE, web = "standin", mcp = "real", scheduler = "real", webPort, mcpPort, allowLiveJobs = false, allowRealWorkspace = false, heartbeatMs = 1000 }) {
  if (!fs.existsSync(path.join(workspace, "content"))) throw new Error(`refused: ${workspace} has no content/ folder`);
  if (path.resolve(workspace) === path.resolve(coreRoot)) throw new Error("refused: the workspace is the core checkout");
  // Isolation: only a disposable workspace made by `fixture` unless the caller says otherwise.
  if (!allowRealWorkspace && !fs.existsSync(path.join(workspace, FIXTURE_MARKER))) {
    throw new Error(`refused: ${workspace} was not made by \`fixture\` (no ${FIXTURE_MARKER}); pass --allow-real-workspace to supervise it anyway`);
  }
  const [freeWeb, freeMcp] = await freePorts(2);
  webPort = webPort ?? freeWeb;
  mcpPort = mcpPort ?? freeMcp;
  assertIsolated({ ports: { web: webPort, mcp: mcpPort } });
  const roles = [];
  roles.push(web === "next" ? webRole({ coreRoot, workspace, port: webPort }) : standinRole({ kind: "web", port: webPort, workspace }));
  roles.push(mcp === "standin" ? standinRole({ kind: "mcp", port: mcpPort, workspace }) : mcpRole({ coreRoot, workspace, port: mcpPort, dashboardPort: webPort }));
  roles.push(scheduler === "standin" ? standinRole({ kind: "scheduler", workspace }) : schedulerRole({ workspace, heartbeatMs, allowLiveJobs }));
  return { roles, webPort, mcpPort };
}

async function main() {
  const { flags, rest } = parseArgs(process.argv.slice(2));
  const cmd = rest[0] ?? "help";
  const ws = flags.ws ? path.resolve(String(flags.ws)) : null;
  const out = (obj) => process.stdout.write(JSON.stringify(obj, null, 2) + "\n");

  if (cmd === "fixture") {
    const dir = path.resolve(String(flags.dir ?? ""));
    if (!flags.dir) throw new Error("--dir <empty folder> is required");
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`refused: ${dir} is not empty`);
    out(writeFixtureWorkspace(dir));
    return;
  }
  if (!ws) throw new Error("--ws <workspace> is required");

  if (cmd === "start") {
    const { roles, webPort, mcpPort } = await buildRoles({
      workspace: ws,
      web: flags.web ?? "standin",
      mcp: flags.mcp ?? "real",
      scheduler: flags.scheduler ?? "real",
      webPort: flags["web-port"] ? Number(flags["web-port"]) : undefined,
      mcpPort: flags["mcp-port"] ? Number(flags["mcp-port"]) : undefined,
      allowLiveJobs: flags["allow-live-jobs"] === true,
      allowRealWorkspace: flags["allow-real-workspace"] === true,
    });
    const sup = createSupervisor({ workspace: ws, roles, redactRoots: [[ws, "<workspace>"], [CORE, "<core>"]] });
    let stopRequested = false;
    const shutdown = async () => {
      if (stopRequested) return;
      stopRequested = true;
      await sup.stop();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    sup.on("stop-requested", shutdown);
    const status = await sup.start();
    out({ ports: { web: webPort, mcp: mcpPort }, ...status });
    return; // stay up: the control server and role children keep the loop alive
  }

  if (cmd === "status") {
    const s = await readStatus(ws);
    if (!s) throw new Error("no supervisor status for this workspace");
    out(s);
    return;
  }
  if (cmd === "restart") {
    const role = rest[1];
    if (!role) throw new Error("restart needs a role: web, mcp or scheduler");
    const res = await controlRequest(ws, "POST", `/restart/${role}`);
    if (!res || res.status !== 200) throw new Error(`restart failed: ${res ? res.status : "supervisor not reachable"}`);
    out(res.body);
    return;
  }
  if (cmd === "stop") {
    // --if-running: no supervisor for this workspace is not an error (stop-running uses it).
    // --wait: return once the supervisor has stopped every role and released its lock (up to 30 s).
    // --port: stop it only when one of its roles owns that port (stop-running is asked about a port).
    const lock = readJson(path.join(runDirOf(ws), "supervisor.lock.json"));
    if (flags.port !== undefined) {
      const want = Number(flags.port);
      const live = await readStatus(ws);
      const owns = !!live && !live.stale && Object.values(live.roles ?? {}).some((r) => r?.port === want);
      if (!owns) return out({ stopping: false, running: !!(lock && isPidAlive(lock.pid)), reason: `no supervisor role of this workspace owns port ${want}` });
    }
    const res = await controlRequest(ws, "POST", "/stop");
    if (!res || res.status !== 202) {
      if (flags["if-running"] && !(lock && isPidAlive(lock.pid))) return out({ stopping: false, running: false });
      throw new Error(`stop failed: ${res ? res.status : "supervisor not reachable"}`);
    }
    if (flags.wait && lock?.pid) {
      // Done when the supervisor released its lock (every role stopped) or its process exited.
      const held = () => readJson(path.join(runDirOf(ws), "supervisor.lock.json"))?.instanceId === lock.instanceId && isPidAlive(lock.pid);
      for (let i = 0; i < 300 && held(); i++) await new Promise((r) => setTimeout(r, 100));
      if (held()) throw new Error(`the supervisor (pid ${lock.pid}) is still running after 30 s`);
    }
    out(res.body);
    return;
  }
  if (cmd === "probe") {
    // Independent of the web role and of the supervisor's answers: check each recorded pid and its port.
    const runDir = runDirOf(ws);
    const rows = [];
    for (const f of fs.existsSync(runDir) ? fs.readdirSync(runDir).filter((n) => /^role-.*\.json$/.test(n)) : []) {
      const rec = readJson(path.join(runDir, f));
      if (!rec) continue;
      const health = rec.port ? await httpJson(rec.port, "/health") : null;
      rows.push({ role: rec.role, pid: rec.pid, alive: isPidAlive(rec.pid), port: rec.port, health: health ? health.status : null });
    }
    out({ roles: rows });
    return;
  }
  console.log("usage: service-supervisor.mjs <fixture|start|status|restart <role>|probe|stop> --ws <dir>");
}

if (isMainModule(import.meta.url)) {
  main().catch((e) => {
    console.error(`[supervisor] ${e.message}`);
    process.exitCode = e.code === "supervisor-already-running" ? 75 : 1;
  });
}
