// Isolated service supervisor: runs web, MCP and scheduler as sibling processes
// with separate lifecycle, readiness, bounded crash restarts and bounded logs.
//
// This is the v0.50 package 2.5 service lifecycle. It is a library used by the
// production launcher (start-dashboard.mjs through supervised-start.mjs: web
// and scheduler) and by its own isolated CLI (ops/scripts/service-supervisor.mjs).
// The isolation rules below (allowlisted env, no production ports) apply to the
// isolated plans; a production plan passes baseEnv and its own port.
//
// Design rules (see plan 2.5 and FA-08 section 8.1):
//   - Siblings: every role is a direct child of the supervisor, spawned with
//     process.execPath, shell:false, so a recorded pid is the role itself and a
//     tree kill of one role never reaches another.
//   - Ownership: a role record (<ws>/.dodd/run/role-<name>.json) holds pid and a
//     per-launch token. Nothing is stopped by pid unless a probe proves the pid
//     owns the token (or the MCP /health pid). A stale record that points at an
//     unrelated live pid is deleted and the pid is left alone. A listener this
//     supervisor did not start makes the role "refused"; it is never killed.
//   - Loopback only. The supervisor refuses reserved production ports and any
//     non-loopback host in this isolated mode.
//   - Bounded: restarts back off and give up ("failed"); each role log is
//     size-capped with one rotation and redacted before it is written.

import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { childEnv as programEnv, settingsNotes, spawn, withWithheld } from "../../../packages/core-lib/src/child-process.mjs";
import { withoutMcpBridgeCredentials } from "../../../packages/core-lib/src/mcp-bridge-env.mjs";
import { redactLocal } from "../../../packages/core-lib/src/redact-local.mjs";
import { maskSecrets } from "../../../packages/core-lib/src/mask-secrets.mjs";
import { replaceTokens } from "../../../packages/core-lib/src/token-shapes.mjs";
import { ELSEWHERE, pidHere, place } from "../../../packages/core-lib/src/lock-owner.mjs";
import { readLock, takeLock, timeBeside } from "../../../packages/core-lib/src/locks.mjs";
import { isPidAlive } from "../pack-services.mjs";
import { leftWebRecord, lockHolderGone, ownBirth } from "./dashboard-ownership.mjs";

/** Ports the real installation uses (dashboard, staging, MCP, MCP bridge). */
export const RESERVED_PORTS = Object.freeze([38472, 38473, 38474, 38475]);
export const LOOPBACK_HOST = "127.0.0.1";
/** Exit codes a role uses to say "I will not run here": no restart follows. */
export const EXIT_REFUSED_OWNED = 75;
export const EXIT_REFUSED_LIVE_JOBS = 78;

function isSupervisorLockRecord(owner) {
  return !!owner && typeof owner === "object" && !Array.isArray(owner) &&
    Number.isInteger(owner.pid) && owner.pid > 0 && owner.pid <= 0x7fffffff &&
    typeof owner.instanceId === "string" && owner.instanceId.trim() !== "" &&
    [owner.startedAt, owner.heartbeatAt].every((at) => typeof at === "string" && new Date(at).toJSON() === at);
}

/** A supervisor that lives writes its heartbeat once a second. */
const SILENT_MS = 5000;

/** What gives a role another port. */
const PORT_SETTING = {
  web: ". Another port: dodd start --port <n>, or DODD_DASHBOARD_PORT",
  mcp: ". Another port: DODD_MCP_PORT",
};

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------- files ----

// Atomic JSON writes and the scheduler lease live in @dodd/core-lib so the dashboard's
// embedded scheduler and the supervised role share one implementation and one Map
// of held locks (scheduler-lease.mjs). Re-exported here for existing callers.
export {
  writeJsonAtomic,
  readJson,
  acquireSchedulerLease,
  refreshSchedulerLease,
  releaseSchedulerLease,
  schedulerLeaseFile,
} from "../../../packages/core-lib/src/scheduler-lease.mjs";
import { writeJsonAtomic, readJson } from "../../../packages/core-lib/src/scheduler-lease.mjs";

export function runDirOf(workspace) {
  return path.join(workspace, ".dodd", "run");
}
export function logDirOf(workspace) {
  return path.join(workspace, ".dodd", "logs");
}

// ------------------------------------------------------------ isolation ----

/** Pure: throw when a fixture/isolated run would touch a production port or host. */
export function assertIsolated({ ports = {}, host = LOOPBACK_HOST } = {}) {
  if (host !== LOOPBACK_HOST) throw new Error(`refused: host ${host} is not loopback (${LOOPBACK_HOST} only)`);
  const seen = new Map();
  for (const [name, port] of Object.entries(ports)) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`refused: ${name} port ${port} is not a valid unprivileged port`);
    if (RESERVED_PORTS.includes(port)) throw new Error(`refused: ${name} port ${port} is a reserved production port`);
    if (seen.has(port)) throw new Error(`refused: ${name} and ${seen.get(port)} share port ${port}`);
    seen.set(port, name);
  }
}

/** Ask the OS for free loopback ports (distinct, outside the reserved set). */
export async function freePorts(count) {
  const out = [];
  const servers = [];
  while (out.length < count) {
    const srv = net.createServer();
    await new Promise((resolve, reject) => {
      srv.once("error", reject);
      srv.listen(0, LOOPBACK_HOST, resolve);
    });
    const { port } = srv.address();
    if (RESERVED_PORTS.includes(port) || out.includes(port)) {
      srv.close();
      continue;
    }
    servers.push(srv);
    out.push(port);
  }
  await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  return out;
}

async function portIsFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, LOOPBACK_HOST, () => srv.close(() => resolve(true)));
  });
}

/**
 * Environment for a role. An allowlist, not a copy: provider keys, tokens and
 * bridge credentials in the supervisor's own environment never reach a role.
 * `extra` carries the role's own settings.
 */
const ENV_ALLOW = new Set(
  ["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "APPDATA", "PROGRAMDATA", "USERNAME", "LANG", "LC_ALL", "TZ"],
);
export function childEnv(extra = {}, source = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(withoutMcpBridgeCredentials(source))) {
    if (ENV_ALLOW.has(key.toUpperCase()) && value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

// -------------------------------------------------------------- logging ----

// A log line takes shorter tokens than a page, any value after "Bearer" and the whole value behind a name. The rest
// is the shared masker's work. Keys by prefix are found in the same pass as the JWT and GitHub shapes: they may
// touch or hold one another.
const KEYS = [{ id: "key", re: /\b(?:sk|pk|ghp|gho|ghs|github_pat|xox[abp])[-_][A-Za-z0-9_-]{8,}/g }];
const SECRET_PATTERNS = [
  [(s) => replaceTokens(s, (id) => (id === "token-jwt" ? "<redacted-jwt>" : "<redacted-key>"), { loose: true, also: KEYS })],
  // Before the two below, which take only the first word of a value.
  [(s) => maskSecrets(s, () => "<redacted>")],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{6,}/gi, "$1 <redacted>"],
  [/((?:token|secret|password|passwd|api[_-]?key|authorization|credential)[A-Za-z0-9_]*["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1<redacted>"],
];
export const MAX_LINE = 1000;

/** Redact secrets and this machine's paths, and cap the line length. */
export function redactLine(line, { secrets = [], roots = [] } = {}) {
  let out = String(line);
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join("<redacted>");
  for (const [re, to] of SECRET_PATTERNS) out = typeof re === "function" ? re(out) : out.replace(re, to);
  out = redactLocal(out, { roots });
  return out.length > MAX_LINE ? out.slice(0, MAX_LINE) + "…" : out;
}

/** Size-capped log with one rotation: the pair never exceeds 2 x cap. */
export class BoundedLog {
  constructor(file, capBytes) {
    this.file = file;
    this.cap = Math.max(capBytes, MAX_LINE * 2 + 64);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      this.size = fs.statSync(file).size;
    } catch {
      this.size = 0;
    }
  }
  write(line) {
    const text = line + "\n";
    const bytes = Buffer.byteLength(text);
    try {
      if (this.size + bytes > this.cap) {
        fs.rmSync(this.file + ".1", { force: true });
        fs.renameSync(this.file, this.file + ".1");
        this.size = 0;
      }
      fs.appendFileSync(this.file, text);
      this.size += bytes;
    } catch {
      /* logging must never take a role or the supervisor down */
    }
  }
}

// -------------------------------------------------------------- probing ----

export function httpJson(port, urlPath, { timeoutMs = 800, headers = {}, method = "GET" } = {}) {
  return new Promise((resolve) => {
    // agent: false (one connection per probe): the global agent keeps connections alive, and a probe that reached a
    // squatter on all addresses before the daemon bound 127.0.0.1 would keep reaching it afterwards.
    const req = http.request({ host: LOOPBACK_HOST, port, path: urlPath, method, headers, timeout: timeoutMs, agent: false }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        let body = null;
        try {
          body = JSON.parse(data);
        } catch {
          /* not JSON */
        }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
    req.end();
  });
}

/** Stand-in and MCP-style health probe; `identity` says how pid/token must match. */
export async function probeHealth({ port, pid, token, expectService, expectWorkspace }) {
  const res = await httpJson(port, "/health");
  if (!res || res.status !== 200 || !res.body) return { ok: false, detail: res ? `status ${res.status}` : "no answer" };
  const b = res.body;
  if (expectService && b.service !== expectService) return { ok: false, detail: `service ${b.service}` };
  if (token !== undefined && b.token !== token) return { ok: false, detail: "token mismatch" };
  if (pid !== undefined && b.pid !== pid) return { ok: false, detail: "pid mismatch" };
  if (expectWorkspace && !sameDir(b.workspace, expectWorkspace)) return { ok: false, detail: "workspace mismatch" };
  return { ok: true, detail: "healthy", body: b };
}

export function sameDir(a, b) {
  const norm = (p) => (p ? path.resolve(String(p)).replace(/[\\/]+$/, "").toLowerCase() : "");
  return norm(a) !== "" && norm(a) === norm(b);
}

/** The scheduler publishes a heartbeat file; ready means a fresh beat from this launch. */
export function probeHeartbeat({ runDir, pid, token, maxAgeMs, file = "scheduler.heartbeat.json" }) {
  const hb = readJson(path.join(runDir, file));
  if (!hb) return { ok: false, detail: "no heartbeat" };
  if (hb.pid !== pid || hb.token !== token) return { ok: false, detail: "heartbeat belongs to another process" };
  if (!hb.ready) return { ok: false, detail: "not ready" };
  const age = Date.now() - Date.parse(hb.at);
  if (!(age <= maxAgeMs)) return { ok: false, detail: `heartbeat ${age}ms old` };
  return { ok: true, detail: "heartbeat fresh", body: hb };
}

// ------------------------------------------------------- process control ----

/** Forceful stop of one pid and its descendants. Async, so the control server keeps answering. */
export function killTree(pid) {
  return new Promise((resolve) => {
    if (!isPidAlive(pid)) return resolve(true);
    const done = () => resolve(!isPidAlive(pid));
    if (process.platform === "win32") {
      const k = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      k.on("exit", () => setTimeout(done, 50));
      k.on("error", done);
      return;
    }
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* gone */
      }
    }
    setTimeout(done, 100);
  });
}

export function backoffDelay(failures, { baseMs, maxMs }) {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, failures - 1));
}

// ------------------------------------------------------------ supervisor ----

const TAIL_LINES = 20;
const CONTROL_HEADER = "x-dodd-supervisor-token";

/**
 * Role spec:
 *   name, kind               identifiers (kind: web|mcp|scheduler)
 *   port?                    loopback port the role listens on (preflight + probe)
 *   build({token,runDir,workspace,supervisorPid}) -> {command,args,cwd,env,baseEnv?,needs?,program?}
 *                            needs(): the names of variables the role needs of
 *                            baseEnv; program: whose names it gets besides
 *                            (packages/core-lib/src/child-process.mjs)
 *                            baseEnv: the full environment a production role
 *                            starts from; without it, childEnv's allowlist
 *   probe({pid,token,runDir,workspace}) -> {ok,detail}
 *   preflight?() -> null | {code,message}      refuse before spawning
 *   refuseExitCodes?                           {exitCode: reasonCode}
 *   stop: 'ipc' | 'kill'                       graceful path for this role
 *   verifiable: boolean                        whether a probe proves pid ownership
 *   readyTimeoutMs?                            this role's readiness budget
 *   deferred?                                  start() leaves it idle; startRole() launches it
 *   reclaimOrphans?({rec,runDir,workspace,kill}) -> string|null
 *                                              at start, for this role's stale record: end processes the role
 *                                              started that outlive it (a pack service after a hard kill of its
 *                                              wrapper); returns what it did, for the reclaim report
 *
 * echo(roleName, line), when given, receives every redacted role line, so a
 * launcher can show the roles' output in its window.
 */
export function createSupervisor(options) {
  const {
    workspace,
    roles: specs,
    logCapBytes = 256 * 1024,
    backoff = { baseMs: 500, maxMs: 8000, maxFailures: 5, stableMs: 10000 },
    readyTimeoutMs = 20000,
    readyPollMs = 100,
    stopGraceMs = 5000,
    healthIntervalMs = 2000,
    heartbeatMs = 1000,
    redactRoots = [],
    echo = null,
  } = options;
  const runDir = runDirOf(workspace);
  const logDir = logDirOf(workspace);
  const instanceId = crypto.randomBytes(8).toString("hex");
  const startedAt = new Date().toISOString();
  const lockFile = path.join(runDir, "supervisor.lock.json");
  const statusFile = path.join(runDir, "status.json");
  const tokenFile = path.join(runDir, "control-token");
  const controlToken = crypto.randomBytes(24).toString("hex");

  const roles = new Map();
  for (const spec of specs) {
    roles.set(spec.name, {
      spec,
      log: new BoundedLog(path.join(logDir, `${spec.name}.log`), logCapBytes),
      state: "idle",
      child: null,
      pid: null,
      token: null,
      startedAt: null,
      readyAt: null,
      restarts: 0,
      crashes: 0,
      failures: 0,
      lastExit: null,
      nextRestartAt: null,
      refused: null,
      stopPath: null,
      unhealthy: null,
      tail: [],
      restartTimer: null,
      stopRequested: false,
      launching: null,
    });
  }

  let control = null;
  let controlPort = null;
  let heartbeatTimer = null;
  let healthTimer = null;
  let stopping = false;
  let stopPromise = null;
  let started = false;

  const recordFile = (name) => path.join(runDir, `role-${name}.json`);

  /** The environment of a production role. What is taken out stands in its log, and the role learns the names for its own. */
  function roleEnv(r, plan) {
    const made = programEnv({ env: { ...plan.baseEnv, ...plan.env }, program: plan.program ?? "", needs: plan.needs?.() ?? [], cwd: plan.cwd, inherited: plan.baseEnv });
    for (const line of settingsNotes(r.spec.name, made, "nothing installed names them")) note(r, `[supervisor] ${line}`);
    return withWithheld(made.env, made.removed);
  }

  function note(r, line, secrets = []) {
    const text = redactLine(line, { secrets: [r.token, ...secrets], roots: redactRoots });
    r.log.write(`${new Date().toISOString()} ${text}`);
    if (echo) {
      try {
        echo(r.spec.name, text);
      } catch {
        /* echoing is a convenience; it never takes a role down */
      }
    }
    r.tail.push(text.length > 300 ? text.slice(0, 300) + "…" : text);
    if (r.tail.length > TAIL_LINES) r.tail.shift();
  }

  function attachOutput(r, stream, label) {
    if (!stream) return;
    let buf = "";
    let midWord = false; // the text before buf was dropped inside a word that has not ended yet
    stream.setEncoding("utf8");
    const flush = (final) => {
      for (;;) {
        const nl = buf.indexOf("\n");
        if (nl < 0) break;
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (line) note(r, `[${label}] ${line}`);
      }
      if (final && buf.trim()) note(r, `[${label}] ${buf.trim()}`);
      if (buf.length > MAX_LINE * 4) keepEnd(buf.slice(-MAX_LINE));
    };
    // Of a line that grows too long only the end is kept, from the first space on: the rest of a word
    // cut in two could be the end of a secret, which no mask knows without its start.
    const keepEnd = (text) => {
      const space = text.search(/\s/);
      midWord = space < 0;
      buf = midWord ? "" : "\u2026" + text.slice(space);
    };
    stream.on("data", (c) => {
      if (midWord) keepEnd(c);
      else buf += c;
      flush(false);
    });
    stream.on("end", () => flush(true));
  }

  function status() {
    const out = {};
    for (const [name, r] of roles) {
      out[name] = {
        kind: r.spec.kind,
        state: r.state,
        pid: r.pid,
        port: r.spec.port ?? null,
        startedAt: r.startedAt,
        readyAt: r.readyAt,
        uptimeMs: r.readyAt && r.state === "ready" ? Date.now() - Date.parse(r.startedAt) : null,
        restarts: r.restarts,
        crashes: r.crashes,
        consecutiveFailures: r.failures,
        lastExit: r.lastExit,
        nextRestartAt: r.nextRestartAt,
        refused: r.refused,
        unhealthy: r.unhealthy,
        lastStopPath: r.stopPath,
        logTail: r.tail.slice(),
      };
    }
    return {
      schema: "dodd.supervisor.status/1",
      supervisor: { pid: process.pid, instanceId, startedAt, host: LOOPBACK_HOST, controlPort },
      updatedAt: new Date().toISOString(),
      roles: out,
    };
  }

  function publish() {
    try {
      writeJsonAtomic(statusFile, status());
    } catch {
      /* the status file is diagnostics, never a reason to stop a service */
    }
  }

  function removeRecord(name, pid) {
    const rec = readJson(recordFile(name));
    if (rec && (pid === undefined || rec.pid === pid)) fs.rmSync(recordFile(name), { force: true });
  }

  async function waitReady(r, child) {
    const deadline = Date.now() + (r.spec.readyTimeoutMs ?? readyTimeoutMs);
    while (Date.now() < deadline) {
      if (r.child !== child || stopping || r.stopRequested) return false;
      const res = await r.spec.probe({ pid: child.pid, token: r.token, runDir, workspace });
      if (res.ok) return true;
      await sleep(readyPollMs);
    }
    return false;
  }

  async function launch(r) {
    if (stopping || r.child) return;
    r.stopRequested = false;
    r.nextRestartAt = null;
    r.state = "starting";
    r.refused = null;
    publish();
    const refusal = r.spec.preflight ? await r.spec.preflight() : null;
    if (refusal) return refuse(r, refusal.code, refusal.message);
    if (r.spec.port !== undefined) {
      let free = await portIsFree(r.spec.port);
      for (let i = 0; !free && i < 10 && r.restarts > 0; i++) {
        await sleep(100); // our own previous child may still be releasing the port
        free = await portIsFree(r.spec.port);
      }
      if (!free) return refuse(r, "port-in-use", `port ${r.spec.port}, which ${r.spec.name} needs, ${portUser(r)}; left alone${PORT_SETTING[r.spec.kind] ?? ""}`);
    }
    const token = crypto.randomBytes(16).toString("hex");
    r.token = token;
    let plan;
    try {
      plan = r.spec.build({ token, runDir, workspace, supervisorPid: process.pid });
    } catch (e) {
      return refuse(r, "invalid-plan", e.message);
    }
    // A stop may have landed during the awaits above (preflight, the port checks): the
    // role was marked stopped with no child, so spawning now would leave an orphan.
    if (stopping || r.stopRequested) {
      r.state = "stopped";
      publish();
      return;
    }
    // An isolated role starts from the allowlist; a production plan names the
    // launcher environment it starts from (baseEnv) and the names it needs of it.
    const env = plan.baseEnv ? roleEnv(r, plan) : childEnv(plan.env);
    const child = spawn(plan.command, plan.args, {
      cwd: plan.cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    r.child = child;
    r.pid = child.pid ?? null;
    r.startedAt = new Date().toISOString();
    r.readyAt = null;
    r.unhealthy = null;
    attachOutput(r, child.stdout, "out");
    attachOutput(r, child.stderr, "err");
    child.on("error", (e) => note(r, `[supervisor] spawn error: ${e.message}`));
    child.on("exit", (code, signal) => onExit(r, child, code, signal));
    if (child.pid) {
      writeJsonAtomic(recordFile(r.spec.name), {
        role: r.spec.name,
        kind: r.spec.kind,
        pid: child.pid,
        token,
        port: r.spec.port ?? null,
        startedAt: r.startedAt,
        supervisorPid: process.pid,
        verifiable: r.spec.verifiable !== false,
        ...(r.spec.kind === "web" && leftWebRecord(workspace, child.pid)),
      });
    }
    note(r, `[supervisor] started pid ${child.pid}`);
    publish();
    const ok = await waitReady(r, child);
    if (r.child !== child) return; // exited or stopped meanwhile; onExit decided the state
    if (ok) {
      r.state = "ready";
      r.readyAt = new Date().toISOString();
      note(r, "[supervisor] ready");
    } else if (!stopping && !r.stopRequested) {
      note(r, `[supervisor] not ready within ${r.spec.readyTimeoutMs ?? readyTimeoutMs}ms; stopping it`);
      await terminate(r, child);
    }
    publish();
  }

  /** Who has the port that role `r` wants: another role of this supervisor, or a stranger. */
  function portUser(r) {
    const other = [...roles.values()].find((o) => o !== r && o.child && o.spec.port === r.spec.port);
    return other ? `is the port of ${other.spec.name} too` : "is held by a process this supervisor did not start";
  }

  function refuse(r, code, message) {
    r.state = "refused";
    r.refused = { code, message };
    note(r, `[supervisor] refused (${code}): ${message}`);
    publish();
  }

  function onExit(r, child, code, signal) {
    if (r.child !== child) return;
    r.child = null;
    removeRecord(r.spec.name, child.pid);
    r.lastExit = { code, signal, at: new Date().toISOString() };
    note(r, `[supervisor] exited code=${code} signal=${signal}`);
    if (r.stopRequested || stopping) {
      r.state = "stopped";
      r.pid = null;
      publish();
      return;
    }
    const reason = r.spec.refuseExitCodes?.[code];
    if (reason) {
      r.pid = null;
      return refuse(r, reason, `role exited ${code}; not restarted`);
    }
    r.crashes++;
    const lived = Date.now() - Date.parse(r.startedAt);
    if (lived > backoff.stableMs) r.failures = 0;
    r.failures++;
    r.pid = null;
    if (r.failures > backoff.maxFailures) {
      r.state = "failed";
      note(r, `[supervisor] gave up after ${r.failures} consecutive failures; use restart to try again`);
      publish();
      return;
    }
    const delay = backoffDelay(r.failures, backoff);
    r.state = "backoff";
    r.nextRestartAt = new Date(Date.now() + delay).toISOString();
    note(r, `[supervisor] restarting in ${delay}ms (failure ${r.failures}/${backoff.maxFailures})`);
    publish();
    r.restartTimer = setTimeout(() => {
      r.restartTimer = null;
      r.restarts++;
      r.launching = launch(r).catch((e) => note(r, `[supervisor] launch error: ${e.message}`));
    }, delay);
  }

  /** Graceful when the role supports it, forced tree kill after the grace period.
   *  Records which path was taken: ipc-graceful, signal, terminate-tree or forced-tree-kill. */
  async function terminate(r, child) {
    const exited = new Promise((resolve) => child.once('exit', () => resolve(true)));
    let how = null;
    if (r.spec.stop === 'ipc' && child.connected) {
      try {
        child.send({ type: 'shutdown' });
        how = 'ipc-graceful';
      } catch {
        /* fall through */
      }
    }
    if (!how && process.platform === 'win32') {
      // No graceful signal exists on Windows; end the role and its descendants together.
      await killTree(child.pid);
      await Promise.race([exited, sleep(2000)]);
      r.stopPath = 'terminate-tree';
      return;
    }
    if (!how) {
      try {
        process.kill(-child.pid, 'SIGTERM');
        how = 'signal';
      } catch {
        /* forced below */
      }
    }
    const graceful = how ? await Promise.race([exited, sleep(stopGraceMs).then(() => false)]) : false;
    if (!graceful) {
      await killTree(child.pid);
      await Promise.race([exited, sleep(2000)]);
      how = 'forced-tree-kill';
    }
    r.stopPath = how;
  }

  async function stopRole(r) {
    if (r.restartTimer) {
      clearTimeout(r.restartTimer);
      r.restartTimer = null;
    }
    r.stopRequested = true;
    const child = r.child;
    if (!child) {
      if (r.state !== "refused" && r.state !== "failed") r.state = "stopped";
      return;
    }
    r.state = "stopping";
    publish();
    await terminate(r, child);
    if (r.child === child) onExit(r, child, null, null);
    r.state = "stopped";
    publish();
  }

  async function restartRole(name) {
    const r = roles.get(name);
    if (!r) throw new Error(`unknown role: ${name}`);
    if (r.launching) await r.launching.catch(() => {});
    await stopRole(r);
    r.failures = 0;
    r.restarts++;
    r.launching = launch(r);
    await r.launching;
    return status().roles[name];
  }

  function startHeartbeat() {
    heartbeatTimer = setInterval(() => {
      try {
        const cur = readJson(lockFile);
        if (cur?.instanceId === instanceId) writeJsonAtomic(lockFile, { ...cur, heartbeatAt: new Date().toISOString() });
      } catch {
        /* retry next beat */
      }
      publish();
    }, heartbeatMs);
    heartbeatTimer.unref?.();
    healthTimer = setInterval(async () => {
      for (const r of roles.values()) {
        if (r.state !== "ready" || !r.child) continue;
        const res = await r.spec.probe({ pid: r.child.pid, token: r.token, runDir, workspace });
        const was = r.unhealthy;
        r.unhealthy = res.ok ? null : { detail: res.detail, since: was?.since ?? new Date().toISOString() };
        if (!res.ok && !was) note(r, `[supervisor] unhealthy: ${res.detail}`);
        if (res.ok && was) note(r, "[supervisor] healthy again");
      }
    }, healthIntervalMs);
    healthTimer.unref?.();
  }

  /**
   * Whether somebody still writes the heartbeat into the lock, once a second: then its holder lives, in another container or on
   * another computer. Five silent seconds since the last beat count as no; that is also the longest this takes.
   */
  function stillBeats() {
    try {
      // readLock tries again when a file that is just being replaced can't be read (Windows): that isn't a lock given back.
      const last = readLock(lockFile)?.heartbeatAt;
      const until = Date.now() + SILENT_MS - Math.abs(timeBeside(lockFile) - fs.statSync(lockFile).mtimeMs);
      while (Date.now() < until) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
        const now = readLock(lockFile);
        if (now?.heartbeatAt !== last) return !!now; // no lock any more: it was given back
      }
      return false;
    } catch (e) {
      return e?.code !== "ENOENT";
    }
  }

  /** A number that is free in the very place of the holder settles it; in every other case a heartbeat keeps the lock. */
  function holderEnded(owner) {
    if (isPidAlive(owner.pid)) return lockHolderGone(owner) && !stillBeats();
    return pidHere(owner) !== null || !stillBeats();
  }

  function acquireLock() {
    fs.mkdirSync(runDir, { recursive: true });
    // The start of this process tells it from a later one with its number (a container starts again with the same ones).
    const record = { pid: process.pid, birth: ownBirth(), at: place(), instanceId, startedAt, heartbeatAt: startedAt };
    const result = takeLock(lockFile, record, {
      // A live process remains the owner even when its heartbeat is old. The
      // heartbeat can only keep a lock, never give permission for a second supervisor.
      // Structural validation is required before a missing or invalid PID can
      // be interpreted as a dead owner.
      isStale: (owner) => isSupervisorLockRecord(owner) && holderEnded(owner),
    });
    if (result.ok) return;
    // Read again: another start can have taken the lock while this one waited for a heartbeat, and the advice is about that one.
    const owner = readLock(lockFile) ?? result.holder;
    const pid = owner && !owner.unreadable ? owner.pid : "unknown";
    const err = new Error(owner?.unreadable || !isSupervisorLockRecord(owner)
      ? `the lock of the supervisor can't be read, so it can't be told whether one runs. If no Dodd runs here, ${ELSEWHERE}, it is safe to delete ${lockFile}`
      : `another supervisor (pid ${pid}, since ${owner.startedAt}) owns this workspace. If that process isn't Dodd, and no Dodd runs ${ELSEWHERE}, it is safe to delete ${lockFile}`);
    err.code = "supervisor-already-running";
    throw err;
  }

  function startControl() {
    return new Promise((resolve, reject) => {
      control = http.createServer((req, res) => {
        const send = (code, body) => {
          res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store", Connection: "close" });
          res.end(JSON.stringify(body));
        };
        const host = String(req.headers.host ?? "").split(":")[0];
        if (host !== LOOPBACK_HOST && host !== "localhost") return send(403, { error: "loopback only" });
        if (req.headers.origin) return send(403, { error: "no cross-origin requests" });
        const given = Buffer.from(String(req.headers[CONTROL_HEADER] ?? ""));
        const want = Buffer.from(controlToken);
        if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return send(401, { error: "token required" });
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "GET" && url.pathname === "/status") return send(200, status());
        const m = /^\/restart\/([a-z][a-z0-9-]*)$/.exec(url.pathname);
        if (req.method === "POST" && m) {
          if (!roles.has(m[1])) return send(404, { error: "unknown role" });
          restartRole(m[1]).then((s) => send(200, s), (e) => send(500, { error: e.message }));
          return;
        }
        if (req.method === "POST" && url.pathname === "/stop") {
          send(202, { stopping: true });
          setImmediate(() => api.emit?.("stop-requested"));
          return;
        }
        send(404, { error: "not found" });
      });
      control.once("error", reject);
      control.listen(0, LOOPBACK_HOST, () => {
        controlPort = control.address().port;
        fs.writeFileSync(tokenFile, controlToken, { mode: 0o600 });
        resolve();
      });
    });
  }

  const listeners = new Map();
  const api = {
    instanceId,
    runDir,
    logDir,
    status,
    on(event, fn) {
      listeners.set(event, fn);
    },
    emit(event) {
      listeners.get(event)?.();
    },
    async start() {
      if (started) throw new Error("already started");
      started = true;
      acquireLock();
      try {
        const reclaimed = await reclaimStale({ workspace, specs });
        for (const x of reclaimed) if (x.action) console.error(`[supervisor] stale record ${x.role}: ${x.action}`);
        await startControl();
        if (stopping) {
          // A stop arrived while starting: it may have run before the control server existed.
          await new Promise((resolve) => control.close(resolve));
          control.closeAllConnections?.();
          fs.rmSync(tokenFile, { force: true });
          return status();
        }
        startHeartbeat();
        publish();
        // A deferred role stays idle until startRole() asks for it.
        await Promise.all([...roles.values()].filter((r) => !r.spec.deferred).map((r) => (r.launching = launch(r).catch((e) => note(r, `[supervisor] launch error: ${e.message}`)))));
      } catch (e) {
        await api.stop();
        throw e;
      }
      publish();
      return status();
    },
    restartRole,
    /** Launch a role that start() left idle (deferred: true); a running role is left as it is. */
    async startRole(name) {
      const r = roles.get(name);
      if (!r) throw new Error(`unknown role: ${name}`);
      if (stopping) throw new Error("the supervisor is stopping");
      if (r.launching) await r.launching.catch(() => {});
      if (!r.child && r.state === "idle") {
        r.launching = launch(r).catch((e) => note(r, `[supervisor] launch error: ${e.message}`));
        await r.launching;
      }
      return status().roles[name];
    },
    /** Stop one role and leave it stopped (the others are untouched). */
    async stopRole(name) {
      const r = roles.get(name);
      if (!r) throw new Error(`unknown role: ${name}`);
      if (r.launching) await r.launching.catch(() => {});
      await stopRole(r);
      return status().roles[name];
    },
    /** Stop every role and the control server. Every caller awaits the same stop. */
    stop() {
      return (stopPromise ??= stopAll());
    },
  };
  async function stopAll() {
      stopping = true;
      clearInterval(heartbeatTimer);
      clearInterval(healthTimer);
      await Promise.all([...roles.values()].map((r) => stopRole(r).catch(() => {})));
      // A control server still coming up is closed by start() once it listens: closing it
      // mid-listen would drop its listen callback and leave start() waiting forever.
      await new Promise((resolve) => (control?.listening ? control.close(resolve) : resolve()));
      control?.closeAllConnections?.();
      for (const name of roles.keys()) fs.rmSync(recordFile(name), { force: true });
      fs.rmSync(tokenFile, { force: true });
      publish();
      const cur = readJson(lockFile);
      if (cur?.instanceId === instanceId) fs.rmSync(lockFile, { force: true });
  }
  return api;
}

/**
 * Records left by a supervisor that died. A live pid is stopped only when the
 * role's own probe proves it holds the recorded token (or MCP /health pid); an
 * unverifiable or unrelated live pid is never touched and the record is dropped.
 */
export async function reclaimStale({ workspace, specs, kill = killTree }) {
  const runDir = runDirOf(workspace);
  const out = [];
  let files = [];
  try {
    files = fs.readdirSync(runDir).filter((f) => /^role-[a-z][a-z0-9-]*\.json$/.test(f));
  } catch {
    return out;
  }
  for (const f of files) {
    const file = path.join(runDir, f);
    const rec = readJson(file);
    const spec = specs.find((s) => s.name === rec?.role);
    if (!rec || !spec) {
      fs.rmSync(file, { force: true });
      out.push({ role: f, action: "dropped (unreadable or unknown role)" });
      continue;
    }
    // Processes the role started can outlive it (a hard-killed wrapper leaves its service): the role's own hook
    // ends them when it can prove they are its own, before the record goes.
    const orphans = spec.reclaimOrphans ? await spec.reclaimOrphans({ rec, runDir, workspace, kill }).catch(() => null) : null;
    if (!isPidAlive(rec.pid)) {
      fs.rmSync(file, { force: true });
      out.push({ role: rec.role, pid: rec.pid, action: `dropped (process gone)${orphans ? `; ${orphans}` : ""}` });
      continue;
    }
    const proof = spec.verifiable === false ? { ok: false } : await spec.probe({ pid: rec.pid, token: rec.token, runDir, workspace, port: rec.port ?? undefined });
    if (proof.ok) {
      await kill(rec.pid);
      fs.rmSync(file, { force: true });
      out.push({ role: rec.role, pid: rec.pid, action: `stopped (verified orphan)${orphans ? `; ${orphans}` : ""}` });
    } else {
      fs.rmSync(file, { force: true });
      out.push({ role: rec.role, pid: rec.pid, action: "left running (ownership not proven)" });
    }
  }
  return out;
}

/** Read the running supervisor's status through its token-protected control port. */
export async function controlRequest(workspace, method, urlPath, { timeoutMs = 15000 } = {}) {
  const runDir = runDirOf(workspace);
  const status = readJson(path.join(runDir, "status.json"));
  const port = status?.supervisor?.controlPort;
  let token;
  try {
    token = fs.readFileSync(path.join(runDir, "control-token"), "utf8").trim();
  } catch {
    return null;
  }
  if (!port || !token) return null;
  return httpJson(port, urlPath, { method, headers: { [CONTROL_HEADER]: token }, timeoutMs });
}

/** Status for a workspace: live through the control path, else the last file (marked stale). */
export async function readStatus(workspace) {
  const live = await controlRequest(workspace, "GET", "/status");
  if (live?.status === 200 && live.body) return { source: "control", stale: false, ...live.body };
  const file = readJson(path.join(runDirOf(workspace), "status.json"));
  if (!file) return null;
  const lock = readJson(path.join(runDirOf(workspace), "supervisor.lock.json"));
  const alive = lock && isPidAlive(lock.pid);
  return { source: "file", stale: !alive, ...file };
}
