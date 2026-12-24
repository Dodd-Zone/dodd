// Role plans for the isolated supervisor: how to start, probe and refuse each of
// web, MCP and scheduler. Plans are pure data plus a probe; nothing here spawns.
//
//   web       real plan: `next start` on loopback with the scheduler, shared MCP and
//             bridge inside the dashboard turned off (they are their own roles).
//             Plan-only in this slice: no production build was run (see ledger).
//   mcp       the real services/mcp/bin/dodd-mcp.mjs --http daemon.
//   scheduler the real @dodd/jobs scheduler via supervisor-roles/scheduler.mjs.
//   pack-<id> one per active pack service, via supervisor-roles/pack-service.mjs.
//   stand-ins deterministic synthetic roles (supervisor-roles/standin.mjs).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EXIT_REFUSED_LIVE_JOBS,
  EXIT_REFUSED_OWNED,
  LOOPBACK_HOST,
  assertIsolated,
  httpJson,
  probeHealth,
  probeHeartbeat,
  readJson,
  sameDir,
} from "./service-supervisor.mjs";
import { moduleNeeds, packToolNeeds } from "../../../packages/core-lib/src/child-process.mjs";
import { moduleRootsOf } from "../../../packages/core-lib/src/pack-commands.mjs";
import { processIdentity, stopRecordedTree } from "../pack-services.mjs";

/** An ISO time in the Windows creation-time format (six fractional digits), so it compares as a string. */
const microIso = (ms) => new Date(ms).toISOString().replace(/\.(\d{3})Z$/, ".$1000Z");

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STANDIN = path.join(HERE, "supervisor-roles", "standin.mjs");
export const SCHEDULER_BOOTSTRAP = path.join(HERE, "supervisor-roles", "scheduler.mjs");
export const PACK_SERVICE_WRAPPER = path.join(HERE, "supervisor-roles", "pack-service.mjs");
/** A pack service's prepare step (for example an install) may take a while before it is ready. */
export const PACK_SERVICE_READY_TIMEOUT_MS = 120_000;
export const FIXTURE_MARKER = path.join(".dodd", "supervisor-fixture.json");
const SCHEDULER_REFUSALS = { [EXIT_REFUSED_OWNED]: "scheduler-already-owned", [EXIT_REFUSED_LIVE_JOBS]: "jobs-not-paused" };

/** The web readiness probe's budget. The route skips the MCP probe. */
export const WEB_PROBE_TIMEOUT_MS = 2000;

/**
 * Web readiness: GET /api/health?scope=web answers 200 with the dodd.health/1
 * schema. scope=web skips the MCP probe, so a slow MCP never fails the web role.
 * The reported pid is diagnostic only (verifiable stays false): `next start` may
 * serve from a different pid than the one the supervisor spawned.
 */
export async function probeWebHealth(port) {
  const res = await httpJson(port, "/api/health?scope=web", { timeoutMs: WEB_PROBE_TIMEOUT_MS, headers: { host: `${LOOPBACK_HOST}:${port}` } });
  if (!res) return { ok: false, detail: "no answer" };
  if (res.status !== 200 || res.body?.schema !== "dodd.health/1") return { ok: false, detail: `status ${res.status}` };
  return { ok: true, detail: `health ok (pid ${res.body.roles?.web?.pid ?? "?"})`, body: res.body };
}

/**
 * The web role's command line. Pure. The dashboard's own scheduler, shared MCP and
 * MCP bridge are switched off so that exactly one process owns each of them.
 * (instrumentation.ts still starts installed dashboard extensions; see the ledger.)
 */
export function webPlan({ coreRoot, workspace, port }) {
  assertIsolated({ ports: { web: port } });
  const dashboard = path.join(coreRoot, "apps", "control-plane");
  return {
    command: process.execPath,
    args: [path.join(dashboard, "node_modules", "next", "dist", "bin", "next"), "start", "-H", LOOPBACK_HOST, "-p", String(port)],
    cwd: dashboard,
    env: { DODD_HOME: workspace, NODE_ENV: "production", DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0", DODD_MCP_BRIDGE: "0" },
  };
}

export function webRole({ coreRoot, workspace, port }) {
  return {
    name: "web",
    kind: "web",
    port,
    stop: "kill",
    verifiable: false, // an HTTP answer cannot prove which pid owns the listener
    build: () => webPlan({ coreRoot, workspace, port }),
    probe: () => probeWebHealth(port),
  };
}

/**
 * The shared MCP daemon as a role. Isolated by default (fixture ports only). `production` is the
 * supervised start: the real MCP port, from `baseEnv` (the launcher's environment without bridge
 * credentials), so the supervisor owns the one daemon the dashboard would otherwise start itself.
 */
export function mcpRole({ coreRoot, workspace, port, dashboardPort, production = false, baseEnv = null }) {
  if (!production) assertIsolated({ ports: { mcp: port, web: dashboardPort } });
  return {
    name: "mcp",
    kind: "mcp",
    port,
    stop: "kill",
    build: ({ supervisorPid }) => ({
      command: process.execPath,
      args: [path.join(coreRoot, "services", "mcp", "bin", "dodd-mcp.mjs"), "--http", "--port", String(port), "--ws", workspace, "--parent-pid", String(supervisorPid)],
      cwd: workspace,
      // It hands a pack's tool the names the pack declares; git and gh are its own calls.
      ...(production ? { baseEnv, program: "dodd", needs: () => packToolNeeds(moduleRootsOf(workspace, coreRoot), { env: baseEnv }) } : {}),
      // The daemon's only outbound call (dodd_brief) goes to the dashboard URL (the fixture web port in an isolated run).
      env: { DODD_HOME: workspace, DODD_DASHBOARD_URL: `http://${LOOPBACK_HOST}:${dashboardPort}` },
    }),
    // Production: a server that already answers on the port (an earlier unsupervised start, another workspace's) is left
    // alone. This runs when the role launches, after the supervisor holds the workspace lock and reclaimed its own stale
    // records, so a verified leftover of this workspace's dead supervisor is gone by now.
    ...(production ? {
      preflight: async () => {
        const found = await probeHealth({ port, expectService: "dodd-mcp" }).catch(() => ({ ok: false }));
        if (!found.ok) return null;
        const mine = found.body?.workspace ? sameDir(found.body.workspace, workspace) : false;
        return { code: "already-running", message: mine ? `an MCP server already runs on port ${port} (pid ${found.body?.pid ?? "?"}), started outside this supervisor; left alone` : `port ${port} already serves an MCP server of another workspace; left alone` };
      },
    } : {}),
    // `port` in the probe context is the recorded port of an orphan being reclaimed.
    probe: ({ pid, port: recorded }) => probeHealth({ port: recorded ?? port, pid, expectService: "dodd-mcp", expectWorkspace: workspace }),
  };
}

export function schedulerRole({ workspace, heartbeatMs = 1000, allowLiveJobs = false }) {
  return {
    name: "scheduler",
    kind: "scheduler",
    stop: "ipc",
    refuseExitCodes: { ...SCHEDULER_REFUSALS, [EXIT_REFUSED_OWNED]: "sqlite-unavailable" },
    build: ({ token }) => ({
      command: process.execPath,
      args: [SCHEDULER_BOOTSTRAP],
      cwd: workspace,
      env: {
        DODD_HOME: workspace,
        DODD_SERVICE_TOKEN: token,
        DODD_SUPERVISOR_HEARTBEAT_MS: String(heartbeatMs),
        ...(allowLiveJobs ? { DODD_SUPERVISOR_ALLOW_LIVE_JOBS: "1" } : {}),
      },
    }),
    probe: ({ pid, token, runDir }) => probeHeartbeat({ runDir, pid, token, maxAgeMs: Math.max(heartbeatMs * 4, 4000) }),
  };
}

/** Role exit code from supervisor-roles/pack-service.mjs: the service exited cleanly; recorded, not restarted. */
export const EXIT_SERVICE_STOPPED = 76;

/**
 * One pack service (pack-services.mjs discoverServices) as a supervised role named pack-<id>. The wrapper runs
 * check/prepare, then the shell command, and writes a token heartbeat, so the role is verifiable: a stale record
 * is reclaimed only when its heartbeat proves this supervisor's token. Stopped over IPC (the wrapper ends the
 * service's tree), with the supervisor's forced tree kill as the fallback.
 *   current()  the service as discovery sees it now, or null: called before every launch, so a restart after a
 *              crash re-checks the pack gate and contributions and picks up a changed command. A pack that is now
 *              held, or a service no longer declared, is refused (not restarted).
 *   A clean exit of the service (EXIT_SERVICE_STOPPED) is recorded as stopped and not restarted.
 *   reclaimOrphans: after a hard kill of the wrapper (its supervisor killed without its tree), the service can
 *   outlive it. The next supervisor ends it when the heartbeat for the stale record's token names the service's
 *   pid and that pid still has the recorded creation time.
 */
export function packServiceRole({ service, workspace, baseEnv = null, heartbeatMs = 1000, readyTimeoutMs = PACK_SERVICE_READY_TIMEOUT_MS, current = null }) {
  const file = `pack-service-${service.id}.heartbeat.json`;
  return {
    name: `pack-${service.id}`,
    kind: "pack-service",
    stop: "ipc",
    readyTimeoutMs,
    refuseExitCodes: { [EXIT_SERVICE_STOPPED]: "service-stopped" },
    build: ({ token, runDir }) => {
      const svc = current ? current() : service;
      if (!svc) throw new Error(`pack service '${service.id}' is no longer active: its pack is held or off, or the service is not declared; not started`);
      return {
        command: process.execPath,
        args: [PACK_SERVICE_WRAPPER],
        cwd: svc.cwd,
        ...(baseEnv ? { baseEnv, needs: () => (svc.dir ? moduleNeeds(svc.dir, { env: baseEnv, texts: [svc.check, svc.prepare, svc.start].filter(Boolean) }) : []) } : {}),
        env: {
          DODD_HOME: workspace,
          DODD_SERVICE_TOKEN: token,
          DODD_SUPERVISOR_RUN_DIR: runDir,
          DODD_SUPERVISOR_HEARTBEAT_MS: String(heartbeatMs),
          DODD_PACK_SERVICE: JSON.stringify({ id: svc.id, cwd: svc.cwd, check: svc.check, prepare: svc.prepare, start: svc.start }),
        },
      };
    },
    probe: ({ pid, token, runDir }) => probeHeartbeat({ runDir, pid, token, file, maxAgeMs: Math.max(heartbeatMs * 4, 4000) }),
    reclaimOrphans: async ({ rec, runDir }) => {
      const hb = readJson(path.join(runDir, file));
      if (!hb || hb.token !== rec.token || !Number.isInteger(hb.child)) return null;
      // The service root's creation time: recorded, or (the wrapper was killed before it was) the live root's when
      // it falls inside this launch, else the launch time itself, which keeps only processes started after it.
      let created = hb.childCreated ?? null;
      if (!created && hb.spawnedAt) {
        const from = Date.parse(rec.startedAt) - 1000;
        const to = Date.parse(hb.spawnedAt) + 10_000;
        const now = processIdentity(hb.child);
        const t = Date.parse(now?.creationTime ?? "");
        if (now) created = Number.isFinite(t) && t >= from && t <= to ? now.creationTime : null;
        else if (process.platform === "win32") created = microIso(from);
      }
      if (!created) return null;
      const result = stopRecordedTree(hb.child, created);
      return result.ended?.length || result.killed ? `ended the service tree of pid ${hb.child} left by a hard-killed wrapper` : null;
    },
  };
}

/** Deterministic synthetic role. `env` adds fault injection (see standin.mjs). */
export function standinRole({ name = null, kind, port, workspace, env = {}, heartbeatMs = 200 }) {
  const roleName = name ?? kind;
  if (kind !== "scheduler") assertIsolated({ ports: { [roleName]: port } });
  return {
    name: roleName,
    kind,
    port: kind === "scheduler" ? undefined : port,
    stop: "ipc",
    refuseExitCodes: kind === "scheduler" ? SCHEDULER_REFUSALS : undefined,
    build: ({ token, runDir }) => ({
      command: process.execPath,
      args: [STANDIN],
      cwd: workspace,
      env: { DODD_STANDIN_KIND: kind, DODD_STANDIN_PORT: String(port ?? ""), DODD_SERVICE_TOKEN: token, DODD_SUPERVISOR_RUN_DIR: runDir, DODD_HOME: workspace, ...env },
    }),
    probe:
      kind === "scheduler"
        ? ({ pid, token, runDir }) => probeHeartbeat({ runDir, pid, token, maxAgeMs: Math.max(heartbeatMs * 10, 3000) })
        : ({ pid, token, port: recorded }) => probeHealth({ port: recorded ?? port, pid, token }),
  };
}

/**
 * A disposable workspace for the isolated supervisor: a content folder for MCP, a
 * config that pauses every scheduled job, and one synthetic node job that would
 * write a marker file if it ever ran. Nothing here is a real mission, task or
 * credential, and no provider is configured.
 */
export function writeFixtureWorkspace(dir) {
  const mod = path.join(dir, "modules", "fx-synthetic");
  const job = path.join(mod, "jobs", "synthetic-ping");
  fs.mkdirSync(path.join(dir, "content", "tasks"), { recursive: true });
  fs.mkdirSync(job, { recursive: true });
  fs.mkdirSync(path.join(dir, ".dodd"), { recursive: true });
  fs.writeFileSync(path.join(dir, "dodd.config.yaml"), "moduleRoots:\n  - modules\nscheduler:\n  paused: true\n");
  fs.writeFileSync(path.join(mod, "dodd.module.yaml"), "name: fx-synthetic\ndescription: Supervisor fixture. One hourly node job, paused by the workspace.\n");
  fs.writeFileSync(
    path.join(job, "config.yaml"),
    [
      "name: synthetic-ping",
      "type: cache-writer",
      "description: Supervisor fixture. Writes a marker file when it runs; the workspace pauses it.",
      "frequency: hourly",
      'time: ":15"',
      "timezone: UTC",
      "display:",
      '  name: "Synthetic Ping"',
      '  label: "SP"',
      '  color: "#22d3ee"',
      "runner: node",
      "exec:",
      "  command: node",
      '  args: ["ping.mjs"]',
      "  base: job",
      "allowedTools: []",
      "model: none",
      "timeoutMin: 1",
      "enabled: true",
      "ingestsExternalContent: false",
      "managedBy: jobs",
      "outputs:",
      "  - .dodd/cache/synthetic/state.json",
      "",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(job, "ping.mjs"),
    'import fs from "node:fs";\nimport path from "node:path";\nconst dir = path.join(process.env.DODD_HOME ?? ".", ".dodd", "fixture-effects");\nfs.mkdirSync(dir, { recursive: true });\nfs.writeFileSync(path.join(dir, "ran.txt"), new Date().toISOString());\n',
  );
  // The supervisor CLI starts only in a workspace carrying this marker (or with --allow-real-workspace).
  fs.writeFileSync(path.join(dir, FIXTURE_MARKER), JSON.stringify({ schema: "dodd.supervisor.fixture/1", createdAt: new Date().toISOString() }) + "\n");
  return { workspace: dir, marker: path.join(dir, ".dodd", "fixture-effects", "ran.txt") };
}
