// The read-only service health report behind GET /api/health.
//
// Per role (web, mcp, scheduler): live, pid, uptime, version or build id, and
// for the scheduler the lease owner and state. When a fresh supervisor status
// file exists (<ws>/.dodd/run/status.json from ops/scripts/lib/service-supervisor.mjs)
// the mcp and scheduler roles come from it; otherwise from this dashboard
// process (the embedded scheduler's status and a probe of the shared MCP port).
//
// The report leaves the machine through the dashboard's gateway, so it carries
// no absolute paths, no workspace name, no instance ids or tokens, no control
// port, no log lines and no free text from errors: every field is picked from an
// allowlist, reasons are fixed codes, messages are fixed strings keyed by them
// (embedded-scheduler.mjs publicSchedulerState) and version strings must look
// like a version. Raw errors stay in local logs.
//
// `scope: "web"` (GET /api/health?scope=web) answers without probing MCP: the
// supervisor's web readiness probe uses it, so a slow MCP never fails web.
// Its schema, top-level buildId and roles.web.pid are also a pack contract: the
// launch adapter of a remote-access pack waits for its own pid and verified build there.

import fs from "node:fs";
import path from "node:path";
import { coreDist } from "./core-dist.mjs";
import { MCP_PORT_PROBLEMS, mcpPortProblem } from "./mcp-ports.mjs";
import { publicSchedulerState } from "./embedded-scheduler.mjs";
import { describeSchedulerLease, pidAlive, readJson, schedulerLeaseFile } from "./scheduler-lease.mjs";
import { trimTrailingSeparators } from "./trim-text.mjs";

export const HEALTH_SCHEMA = "dodd.health/1";
/** A supervisor status file older than this (or from a dead supervisor) is ignored. */
export const SUPERVISOR_FRESH_MS = 15_000;
/** The full health report's MCP probe budget. Web readiness skips this probe. */
export const MCP_PROBE_TIMEOUT_MS = 800;
/** Refusal codes the supervisor records ({code, message}); anything else reads "other". */
export const SUPERVISOR_REFUSAL_CODES = Object.freeze(["scheduler-already-owned", "sqlite-unavailable", "jobs-not-paused", "port-in-use", "already-running", "invalid-plan"]);

const VERSION_RE = /^v?(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
/** A version string (semver-like, 64 characters at most), or null. */
export function safeVersion(v) {
  return typeof v === "string" && v.length <= 64 && v === v.trim() && VERSION_RE.test(v) ? v : null;
}

const timestamp = (value) => typeof value === "string" && new Date(value).toJSON() === value ? value : null;

/** The dashboard's Next build id (`<distDir>/BUILD_ID`), or null (dev server, no build). */
export function readBuildId(dashboardDir, distDir = ".next") {
  try {
    const id = fs.readFileSync(path.join(dashboardDir, distDir, "BUILD_ID"), "utf8").trim();
    return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The supervisor status document when its supervisor is alive and it is fresh, else null. */
export function readSupervisorStatus(workspace, { now = Date.now(), freshMs = SUPERVISOR_FRESH_MS, alive = pidAlive } = {}) {
  const doc = readJson(path.join(path.resolve(workspace), ".dodd", "run", "status.json"));
  if (!doc || doc.schema !== "dodd.supervisor.status/1" || !doc.roles || typeof doc.roles !== "object") return null;
  const pid = doc.supervisor?.pid;
  const age = now - Date.parse(timestamp(doc.updatedAt));
  if (!alive(pid) || !(age >= 0 && age <= freshMs)) return null;
  return doc;
}

/** Probe the shared MCP server; only an answer for this workspace counts. Reasons are fixed codes. */
export async function probeMcp(port, workspace, { timeoutMs = MCP_PROBE_TIMEOUT_MS } = {}) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { live: false, state: "down", reason: "http-error" };
    const b = await res.json().catch(() => null);
    if (!(b?.ok === true && b?.service === "dodd-mcp")) return { live: false, state: "down", reason: "not-dodd-mcp" };
    const norm = (p) => (p ? trimTrailingSeparators(path.resolve(String(p))).toLowerCase() : "");
    if (norm(b.workspace) !== norm(workspace)) return { live: false, state: "foreign", reason: "another-workspace" };
    return {
      live: true,
      state: "ready",
      pid: Number.isInteger(b.pid) && b.pid > 0 ? b.pid : null,
      startedAt: timestamp(b.startedAt),
      version: safeVersion(b.version),
    };
  } catch {
    return { live: false, state: "down", reason: "no-answer" };
  }
}

const MCP_REASONS = ["http-error", "not-dodd-mcp", "another-workspace", "no-answer", "DODD_MCP_HTTP=0", "not-probed"];
const MCP_STATES = ["ready", "down", "foreign", "disabled", "not-probed", "unknown"];
const SUPERVISED_STATES = ["idle", "starting", "ready", "backoff", "stopping", "stopped", "refused", "failed"];

const num = (v) => (Number.isFinite(v) ? v : null);
const pick = (v, allowed, fallback = "other") => (v == null ? null : allowed.includes(v) ? v : fallback);
const since = (iso, now) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, now - t) : null;
};
const pidOf = (v) => (Number.isInteger(v) && v > 0 ? v : null);

/** The supervisor writes refused as {code, message}; only an allowlisted code leaves. */
function refusalCode(refused) {
  const code = typeof refused === "string" ? refused : refused?.code;
  return pick(code ?? null, SUPERVISOR_REFUSAL_CODES);
}

function supervisedRole(role) {
  if (!role) return { live: false, state: "absent", pid: null, uptimeMs: null, source: "supervisor" };
  return {
    live: role.state === "ready" && Number.isInteger(role.pid),
    state: pick(role.state ?? null, SUPERVISED_STATES),
    pid: pidOf(role.pid),
    uptimeMs: num(role.uptimeMs),
    restarts: num(role.restarts),
    crashes: num(role.crashes),
    refused: refusalCode(role.refused),
    unhealthy: Boolean(role.unhealthy),
    source: "supervisor",
  };
}

const roleByKind = (doc, kind) => Object.values(doc.roles).find((r) => r?.kind === kind) ?? null;

/**
 * Assemble the report. Pure: the caller gathers process facts, the embedded
 * scheduler status, the supervisor status, the lease description and the MCP probe.
 */
export function buildHealthReport({
  now = Date.now(),
  version = null,
  buildId = null,
  dev = false,
  dist = null,
  self,
  embedded = null,
  supervisor = null,
  lease = null,
  mcp = null,
  mcpProblem = null,
  scope = "all",
  jobs = null,
}) {
  version = safeVersion(version);
  const web = { live: true, pid: self.pid, uptimeMs: num(self.uptimeMs), version, buildId, dev: Boolean(dev), source: "self" };
  const leaseView = lease
    ? { state: lease.state, ownerPid: pidOf(lease.ownerPid), ownerLive: Boolean(lease.ownerLive), self: Boolean(lease.self), startedAt: lease.startedAt ?? null, heartbeatAt: lease.heartbeatAt ?? null }
    : null;

  const probed = (m) => ({
    live: Boolean(m.live),
    state: pick(m.state ?? (m.live ? "ready" : "down"), MCP_STATES, "unknown"),
    pid: pidOf(m.pid),
    uptimeMs: m.startedAt ? since(m.startedAt, now) : null,
    version: safeVersion(m.version),
    reason: pick(m.reason ?? null, MCP_REASONS),
    source: "probe",
  });
  let mcpRole;
  let scheduler;
  if (supervisor) {
    const owned = roleByKind(supervisor, "mcp");
    // No role of its own (a server already running, or off the prod port) or one that refused to start: report what
    // answers on the port for this workspace instead of "absent".
    if (mcp && (!owned || owned.state === "refused")) {
      mcpRole = probed(mcp);
      if (owned) mcpRole.refused = refusalCode(owned.refused);
    }
    else {
      mcpRole = supervisedRole(owned);
      if (mcp?.live && mcp.pid === mcpRole.pid) mcpRole.version = safeVersion(mcp.version);
    }
    // The scheduler role runs this core's @dodd/jobs: same version. A ready role
    // either owns the lease (dispatching) or waits on standby behind its owner.
    const role = supervisedRole(roleByKind(supervisor, "scheduler"));
    const dispatching = Boolean(role.live && leaseView?.ownerLive && leaseView.ownerPid === role.pid);
    scheduler = { ...role, dispatching, standby: Boolean(role.live && !dispatching), version, lease: leaseView };
  } else {
    mcpRole = mcp ? probed(mcp) : { live: false, state: "unknown", pid: null, uptimeMs: null, source: "none" };
    const e = embedded;
    const pub = publicSchedulerState(e);
    const owner = pub?.state === "owner";
    // live: a dispatcher is running for this workspace, here ("owner") or in the
    // live lease owner this dashboard waits behind ("standby"); pid names it.
    const elsewhere = pub?.state === "standby" && Boolean(leaseView?.ownerLive) && leaseView?.self === false;
    scheduler = {
      live: owner || elsewhere,
      dispatchingHere: owner,
      state: pub?.state ?? "unknown",
      reason: pub?.reason ?? null,
      message: pub?.message ?? null,
      pid: owner ? self.pid : elsewhere ? leaseView.ownerPid : null,
      uptimeMs: owner && e.dispatchStartedAt ? since(e.dispatchStartedAt, now) : null,
      ready: Boolean(e?.ready),
      version, // the embedded scheduler is this core's @dodd/jobs
      nextRetryAt: pub?.nextRetryAt ?? null,
      source: e ? "dashboard" : "none",
      lease: leaseView,
    };
  }

  // A fixed code, never the value of DODD_MCP_PORT; `dodd status` makes a sentence of it.
  if (mcpProblem && !mcpRole.live) mcpRole.portProblem = pick(mcpProblem, MCP_PORT_PROBLEMS);

  return {
    schema: HEALTH_SCHEMA,
    ok: true,
    scope: scope === "web" ? "web" : "all",
    generatedAt: new Date(now).toISOString(),
    mode: supervisor ? "supervised" : "embedded",
    version,
    buildId,
    // How the core was delivered: "artifact" (a release artifact running its shipped build) or "source".
    dist: dist === "artifact" || dist === "source" ? dist : null,
    supervisor: supervisor ? { pid: pidOf(supervisor.supervisor?.pid), startedAt: timestamp(supervisor.supervisor?.startedAt), updatedAt: timestamp(supervisor.updatedAt) } : null,
    roles: { web, mcp: mcpRole, scheduler },
    // Job runs a scheduler stop cancelled whose process cleanup was not verified (30 days):
    // leftover processes may still run. A count only, never job names or paths.
    jobs: jobs ? { cleanupNotVerified: num(jobs.cleanupNotVerified) ?? 0 } : null,
  };
}

/** Gather everything for this process and build the report (used by the route). */
export async function collectHealth({ workspace, coreRoot = null, dashboardDir, distDir, version, embedded, mcpPort, mcpEnabled = true, scope = "all", env = process.env, now = Date.now(), jobs = null }) {
  const supervisor = readSupervisorStatus(workspace, { now });
  const lease = describeSchedulerLease(schedulerLeaseFile(workspace));
  // Supervised: probe the port the supervisor recorded for its MCP role (never the
  // default shared port, which may serve the daily workspace). Embedded: the shared port.
  // scope "web" never probes MCP, so web readiness cannot wait on a slow MCP.
  const supervisedMcpPort = supervisor ? roleByKind(supervisor, "mcp")?.port : null;
  // Only `dodd start` binds the port to its dashboard: a staging copy runs no MCP server, whatever the variable says.
  const mcpProblem = scope !== "web" && env.DODD_MCP_PORT_FOR ? mcpPortProblem(env, Number(env.DODD_DASHBOARD_PORT)) : null;
  let mcp;
  // The dashboard's own port: asking it would be asking this process, and `next dev` hangs for seconds over a page it has not got.
  if (mcpProblem === "dashboard-port") mcp = { live: false, state: "down", reason: "no-answer" };
  else if (scope === "web") mcp = supervisor ? null : { live: false, state: "not-probed", reason: "not-probed" };
  else if (supervisor) mcp = Number.isInteger(supervisedMcpPort) ? await probeMcp(supervisedMcpPort, workspace) : mcpEnabled ? await probeMcp(mcpPort, workspace) : null;
  else mcp = mcpEnabled ? await probeMcp(mcpPort, workspace) : { live: false, state: "disabled", reason: "DODD_MCP_HTTP=0" };
  return buildHealthReport({
    now,
    version,
    buildId: readBuildId(dashboardDir, distDir),
    dev: env.NODE_ENV !== "production",
    // The launcher's decision (DODD_CORE_DIST) when it set one, else the folder's.
    dist: ["artifact", "source"].includes(env.DODD_CORE_DIST) ? env.DODD_CORE_DIST : coreRoot ? coreDist(coreRoot) : null,
    self: { pid: process.pid, uptimeMs: Math.round(process.uptime() * 1000) },
    embedded,
    supervisor,
    lease,
    mcp,
    mcpProblem,
    scope,
    jobs,
  });
}
