#!/usr/bin/env node
// Manage background services registered by Dodd modules and packs in
// dodd.module.yaml (`contributes.services`).
//
//   node ops/scripts/pack-services.mjs list    --ws <ws> [--core <core>] [--port 38472] [--json]
//   node ops/scripts/pack-services.mjs prepare --ws <ws> [--core <core>] [--port 38472]
//   node ops/scripts/pack-services.mjs start   --ws <ws> [--core <core>] [--port 38472]
//   node ops/scripts/pack-services.mjs stop    --ws <ws>

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { childEnv, moduleNeeds, settingsNotes, spawn, spawnSync } from "../../packages/core-lib/src/child-process.mjs";
import { windowsPowerShell } from "../../packages/core-lib/src/program-paths.mjs";
import { fileURLToPath } from "node:url";
import { isMainModule } from "../../packages/core-lib/src/is-main.mjs";
import { parseSimpleYaml } from "../../packages/core-lib/src/models.mjs";
import { fallbackHeldRoots } from "../../packages/core-lib/src/pack-gate-fallback.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CORE = path.resolve(HERE, "..", "..");

function writeAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n");
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // ignore
    }
    throw e;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function validPid(pid) {
  return Number.isInteger(pid) && pid > 0;
}

/** Linux: ended, but its parent hasn't asked for it; in a container whose first program never does, it stays so. */
function isZombie(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z");
  } catch {
    return false;
  }
}

export function isPidAlive(pid) {
  if (!validPid(pid)) return false;
  try {
    process.kill(pid, 0);
  } catch (e) {
    return e?.code === "EPERM";
  }
  if (process.platform !== "win32") {
    const r = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (r.error || r.stderr?.trim()) return !isZombie(pid); // no ps, or one without -p (a small container)
    const stat = (r.stdout || "").trim();
    if (!stat || stat.startsWith("Z")) return false;
  }
  return true;
}

function powershell(script, options = {}) {
  return spawnSync(windowsPowerShell(), ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; ${script}`], {
    windowsHide: true,
    encoding: "utf8",
    ...options,
  });
}

// CIM timestamps have microsecond precision. Use the same UTC representation
// when reading the creation time from a Windows process handle.
const windowsTimeFormat = "'yyyy-MM-ddTHH:mm:ss.ffffffZ', [Globalization.CultureInfo]::InvariantCulture";

function windowsProcesses(pid) {
  const filter = pid === undefined ? "" : `-Filter "ProcessId = ${pid}"`;
  const snapshot = powershell(
    `Get-CimInstance Win32_Process ${filter} -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object {
      $created = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString(${windowsTimeFormat}) }
      "$($_.ProcessId) $($_.ParentProcessId) $created"
    }`,
  );
  if (snapshot.status !== 0) {
    throw new Error("could not enumerate Windows service processes", { cause: snapshot.error ?? snapshot.stderr.trim() });
  }
  const processes = new Map();
  for (const line of snapshot.stdout.trim().split(/\r?\n/)) {
    const [pidText, parent, creationTime] = line.split(" ");
    const pid = Number(pidText);
    if (validPid(pid)) processes.set(pid, { pid, parent: Number(parent), creationTime });
  }
  return processes;
}

function windowsTree(processes, tracked) {
  const children = new Map();
  for (const child of processes.values()) {
    if (!child.creationTime || child.pid === child.parent) continue;
    if (!children.has(child.parent)) children.set(child.parent, []);
    children.get(child.parent).push(child);
  }
  const live = new Map();
  for (const [pid, creationTime] of tracked) {
    const current = processes.get(pid);
    if (current && current.creationTime !== creationTime) continue;
    if (current) live.set(pid, creationTime);
    // Windows retains a child's parent PID after exit. Older children of a
    // reused PID belong to its previous incarnation.
    for (const child of children.get(pid) ?? []) {
      if (child.creationTime >= creationTime && !tracked.has(child.pid)) {
        tracked.set(child.pid, child.creationTime);
      }
    }
  }
  return live;
}

function killWindowsMembers(members) {
  // Verify the snapshot identity on an open handle and kill through that same
  // handle. A recursive PID-based kill would follow unverified parent links.
  const result = powershell(`
    foreach ($member in ([Console]::In.ReadToEnd() -split [char]10)) {
      $memberId, $creationTime = $member -split ' ', 2
      $process = $null
      try {
        $process = [Diagnostics.Process]::GetProcessById([int]$memberId)
        $null = $process.Handle
        if ($process.StartTime.ToUniversalTime().ToString(${windowsTimeFormat}) -eq $creationTime) {
          $process.Kill()
        }
      } catch {
        # The next snapshot checks members that exited or could not be killed.
      } finally {
        if ($process) { $process.Dispose() }
      }
    }
  `, { input: [...members].map(([pid, creationTime]) => `${pid} ${creationTime}`).join("\n") });
  if (result.status !== 0) {
    throw new Error("could not stop Windows service processes", { cause: result.error ?? result.stderr.trim() });
  }
}

function stopWindowsTree(pid, creationTime) {
  let processes = windowsProcesses();
  const root = processes.get(pid);
  const skip = skipStop(root, creationTime);
  if (skip) return skip;

  const tracked = new Map([[pid, root.creationTime]]);
  let live = windowsTree(processes, tracked);
  // Refresh the snapshot after signalling to catch children created during shutdown.
  for (let attempt = 0; attempt < 2 && live.size; attempt++) {
    killWindowsMembers(live);
    processes = windowsProcesses();
    live = windowsTree(processes, tracked);
  }
  const stillAlive = live.size > 0;
  return { killed: !stillAlive, stillAlive };
}

let linuxBootId;
function posixProcess(pid) {
  if (process.platform === "linux") {
    let stat;
    try {
      stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ESRCH") return null;
      throw error;
    }
    // The command name in field 2 can contain spaces and closing parentheses.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
    // Field 22 counts clock ticks since boot, so include the boot identity.
    linuxBootId ??= fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    return { group: Number(fields[2]), zombie: fields[0] === "Z", creationTime: `${linuxBootId}:${fields[19]}` };
  }

  const result = spawnSync("ps", ["-o", "pgid=,stat=,lstart=", "-p", String(pid)], {
    encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  if (result.status === 1 && !result.stdout && !result.stderr) return null;
  if (result.status !== 0) throw new Error("could not read service process start time", { cause: result.error ?? result.stderr.trim() });
  const [group, stat, ...start] = result.stdout.trim().split(/\s+/);
  return { group: Number(group), zombie: stat?.startsWith("Z"), creationTime: start.join(" ") };
}

/** { creationTime } of a live process, or null: what proves a recorded pid is still the same process. */
export function processIdentity(pid) {
  const p = currentProcess(pid);
  return p && !p.zombie ? { creationTime: p.creationTime ?? null } : null;
}

function currentProcess(pid) {
  if (!validPid(pid)) return null;
  return process.platform === "win32" ? windowsProcesses(pid).get(pid) : posixProcess(pid);
}

function stopSkipped(action) {
  return { killed: false, stillAlive: action === "unverified", action };
}

function skipStop(root, creationTime) {
  if (!root || root.zombie) return stopSkipped("stale");
  if (!creationTime || !root.creationTime) return stopSkipped("unverified");
  if (root.creationTime !== creationTime) return stopSkipped("stale");
  return null;
}

function posixTreeAlive(pid, creationTime) {
  const root = posixProcess(pid);
  if (root && (root.creationTime !== creationTime || root.group !== pid)) return false;
  if (root && !root.zombie) return true;
  try {
    process.kill(-pid, 0);
  } catch (e) {
    if (e?.code !== "EPERM") return false;
  }
  const snapshot = spawnSync("ps", ["-ax", "-o", "pgid=,stat="], { encoding: "utf8" });
  if (snapshot.status !== 0) throw new Error("could not enumerate service process group");
  return snapshot.stdout.split(/\r?\n/).some((line) => {
    const [group, stat] = line.trim().split(/\s+/);
    return Number(group) === pid && stat && !stat.startsWith("Z");
  });
}

function stopProcessTree(pid, creationTime) {
  if (!validPid(pid)) return stopSkipped("stale");
  if (process.platform === "win32") return stopWindowsTree(pid, creationTime);
  const root = posixProcess(pid);
  const skip = skipStop(root, creationTime);
  if (skip) return skip;
  if (root.group !== pid) return stopSkipped("unverified");

  const send = (sig) => {
    try {
      process.kill(-pid, sig);
    } catch (error) {
      if (error.code !== "ESRCH" && error.code !== "EPERM") throw error;
    }
  };
  send("SIGTERM");
  for (let i = 0; i < 30 && posixTreeAlive(pid, root.creationTime); i++) sleepSync(50);
  // Once shutdown starts, the verified group can outlive its leader.
  if (posixTreeAlive(pid, root.creationTime)) {
    send("SIGKILL");
    for (let i = 0; i < 10 && posixTreeAlive(pid, root.creationTime); i++) sleepSync(50);
  }
  const stillAlive = posixTreeAlive(pid, root.creationTime);
  return { killed: !stillAlive, stillAlive };
}

/**
 * End a recorded process tree whose root may already be gone: on Windows an orphan keeps its dead parent's pid,
 * so the tree is followed from the recorded root by creation time (windowsTree; a reused root pid with another
 * creation time is skipped). On POSIX only a live root with the recorded creation time is stopped (its group).
 */
export function stopRecordedTree(pid, creationTime) {
  if (!validPid(pid) || !creationTime) return stopSkipped("unverified");
  if (process.platform !== "win32") {
    const root = posixProcess(pid);
    return root && !root.zombie && root.creationTime === creationTime ? stopProcessTree(pid, creationTime) : stopSkipped("stale");
  }
  const tracked = new Map([[pid, creationTime]]);
  let live = windowsTree(windowsProcesses(), tracked);
  for (let attempt = 0; attempt < 3 && live.size; attempt++) {
    killWindowsMembers(live);
    live = windowsTree(windowsProcesses(), tracked);
  }
  return { killed: live.size === 0, stillAlive: live.size > 0, ended: [...tracked.keys()].filter((p) => p !== pid) };
}

export function stopPidTree(pid) {
  return stopProcessTree(pid, currentProcess(pid)?.creationTime).killed;
}

export function servicesStateDir(ws) {
  return path.join(ws, ".dodd", "services");
}

export function serviceStatePath(ws, id) {
  return path.join(servicesStateDir(ws), `${id}.json`);
}

export function readModuleRoots(ws, core) {
  const roots = [path.join(core, "modules")];
  const file = path.join(ws, "dodd.config.yaml");
  if (fs.existsSync(file)) {
    try {
      const cfg = parseSimpleYaml(fs.readFileSync(file, "utf8"));
      if (Array.isArray(cfg?.moduleRoots)) {
        for (const r of cfg.moduleRoots) {
          if (typeof r === "string" && r.trim()) roots.push(path.resolve(ws, r.trim()));
        }
      }
    } catch {
      // ignore malformed config
    }
  }
  return [...new Set(roots)];
}

export function expandTemplate(cmd, vars) {
  return String(cmd ?? "")
    .replace(/\{\{workspace\}\}/g, vars.workspace)
    .replace(/\{\{core\}\}/g, vars.core)
    .replace(/\{\{module\}\}/g, vars.module)
    .replace(/\{\{port\}\}/g, String(vars.port));
}

function runningServicePid(state) {
  if (!validPid(state?.pid)) return null;
  if (!state.creationTime) return isPidAlive(state.pid) ? state.pid : null;
  const current = currentProcess(state.pid);
  if (!current || current.zombie) return null;
  return !current.creationTime || current.creationTime === state.creationTime ? state.pid : null;
}

// Pack host gate (v0.50 package 2.4): a module's services register only while the gate lets the module
// load (docs/modules-and-packs.md, "Module discovery uses the pack host"). Loaded lazily so `stop` and
// the supervisor (which import this file) work without dependencies.
let packGate = null;
let packParts = null;
try {
  packGate = await import("../../packages/core-lib/src/pack-gate.mjs");
  packParts = await import("../../packages/core-lib/src/pack-contributions.mjs");
} catch {
  packGate = null;
  packParts = null;
}

export { fallbackHeldRoots };

/**
 * The services of every module the pack host lets load. `problems`, when given, receives one line per
 * service declaration that is left out: an entry that is not a mapping with `id` and `start`, a bad or
 * repeated id, or (in a contract pack) a service the manifest does not declare as an active contribution.
 */
export function discoverServices({ ws, core = DEFAULT_CORE, port = 38472, problems = null } = {}) {
  const skip = (message) => problems?.push(message);
  const out = [];
  const seen = new Set();
  const roots = readModuleRoots(ws, core).filter((root) => fs.existsSync(root));
  const candidates = [];
  for (const root of roots) {
    let entries = [];
    try {
      entries = fs.readdirSync(root).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const dir = path.join(root, entry);
      try {
        if (!fs.statSync(dir).isDirectory()) continue;
      } catch {
        continue;
      }
      const mf = path.join(dir, "dodd.module.yaml");
      if (!fs.existsSync(mf)) continue;
      let manifest = null;
      try {
        // The full YAML parser when dependencies are installed; the simple reader (no flow mappings or
        // block scalars) only as a fallback.
        const text = fs.readFileSync(mf, "utf8");
        manifest = packParts ? packParts.parseModuleManifestText(text) : parseSimpleYaml(text);
      } catch (e) {
        skip(`module folder '${entry}': ${path.basename(mf)} cannot be read (${String(e?.message ?? e).split("\n")[0]}); its services are not registered`);
        continue;
      }
      candidates.push({ root, dir, mf, manifest, entry, name: typeof manifest?.name === "string" ? manifest.name : entry });
    }
  }
  // Every candidate goes through the gate, so module-name and duplicate-pack rules match discovery.
  let allowed;
  // In a contract pack only the services its manifest declares as active `service` contributions register.
  let declared = () => null;
  if (packGate && packParts) {
    const coreVersion = readJson(path.join(core, "package.json"))?.version ?? null;
    const { decisions } = packGate.gatePacks({ workspaceRoot: ws, coreRoot: core, coreVersion, modules: candidates.map((c) => ({ name: c.entry, root: c.root, aliases: c.name === c.entry ? [] : [c.name] })) });
    allowed = (i) => !decisions[i].held;
    declared = (i) => {
      const m = packParts.mapModuleParts({ folder: decisions[i].folder, moduleDir: candidates[i].dir, manifestFile: candidates[i].mf, manifest: candidates[i].manifest });
      for (const pr of m.problems) if (pr.type === "service") skip(pr.message);
      return m.mapped ? new Set(m.services) : null;
    };
  } else {
    const held = fallbackHeldRoots(ws, core, roots);
    allowed = (i) => !held.has(candidates[i].root);
  }
  candidates.forEach(({ dir, manifest, name: modName }, i) => {
    const list = manifest?.contributes?.services;
    if (!allowed(i) || !Array.isArray(list)) return;
    const only = declared(i);
    const vars = { workspace: ws, core, module: dir, port };
    for (const s of list) {
      if (!s || typeof s !== "object" || typeof s.id !== "string" || typeof s.start !== "string") {
        skip(`module '${modName}': a contributes.services entry is not a mapping with id and start; it is not registered`);
        continue;
      }
      if (!/^[a-z][a-z0-9-]*$/.test(s.id)) {
        skip(`module '${modName}': service id '${s.id}' is not lower-case letters, digits and '-'; it is not registered`);
        continue;
      }
      if (seen.has(s.id)) {
        skip(`module '${modName}': service '${s.id}' is already registered by another module; this one is skipped`);
        continue;
      }
      if (only && !only.has(s.id)) continue; // reported by the contribution mapping above
      seen.add(s.id);
      const state = readJson(serviceStatePath(ws, s.id));
      const runningPid = runningServicePid(state);
      out.push({
        id: s.id,
        label: typeof s.label === "string" ? s.label : s.id,
        order: typeof s.order === "number" ? s.order : 100,
        module: modName,
        dir,
        cwd: s.cwd === "workspace" ? ws : dir,
        check: typeof s.check === "string" ? expandTemplate(s.check, vars) : null,
        prepare: typeof s.prepare === "string" ? expandTemplate(s.prepare, vars) : null,
        start: expandTemplate(s.start, vars),
        runningPid,
      });
    }
  });
  return out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}


/** What a service gets of this process's environment: the names its module uses. The rest is said by name. */
function serviceEnv(service, extra = {}) {
  const made = childEnv({ env: { ...process.env, ...extra }, inherited: process.env, needs: moduleNeeds(service.dir, { cwds: [service.cwd], texts: [service.check, service.prepare, service.start].filter(Boolean) }) });
  for (const line of settingsNotes(`service '${service.id}'`, made, "its module does not name them")) console.error(`[dodd] ${line}`);
  return made.env;
}

export function prepareServices(opts) {
  const services = discoverServices(opts);
  const results = [];
  for (const s of services) {
    if (!s.prepare) continue;
    let needsPrepare = true;
    if (s.check) {
      const chk = spawnSync(s.check, { env: serviceEnv(s), cwd: s.cwd, shell: true, windowsHide: true, encoding: "utf8" });
      needsPrepare = chk.status !== 0;
    }
    if (!needsPrepare) {
      results.push({ id: s.id, action: "skipped" });
      continue;
    }
    const prep = spawnSync(s.prepare, { env: serviceEnv(s), cwd: s.cwd, shell: true, windowsHide: true, stdio: "inherit" });
    if (prep.status !== 0) {
      throw new Error(`prepare failed for service '${s.id}' (exit ${prep.status})`);
    }
    results.push({ id: s.id, action: "prepared" });
  }
  return results;
}

function launchWindowsService(service) {
  // Node's detached flag overrides CREATE_NO_WINDOW. A short-lived launcher
  // can start CMD without a console and let it outlive the Node CLI.
  const receiptDir = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-service-launch-"));
  const receipt = path.join(receiptDir, "pid");
  try {
    const result = powershell(`
      try {
        $receipt = $env:DODD_SERVICE_LAUNCH_RECEIPT
        $start = New-Object System.Diagnostics.ProcessStartInfo
        $start.FileName = $env:ComSpec
        if (!$start.FileName) { $start.FileName = 'cmd.exe' }
        $start.Arguments = '/d /s /c "' + $env:DODD_SERVICE_LAUNCH_COMMAND + '"'
        $start.WorkingDirectory = (Get-Location).ProviderPath
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.EnvironmentVariables.Remove('DODD_SERVICE_LAUNCH_RECEIPT')
        $start.EnvironmentVariables.Remove('DODD_SERVICE_LAUNCH_COMMAND')
        $child = [System.Diagnostics.Process]::Start($start)
        $created = $child.StartTime.ToUniversalTime().ToString(${windowsTimeFormat})
        [IO.File]::WriteAllText($receipt, "$($child.Id) $created")
      } catch {
        [IO.File]::WriteAllText($receipt, $_.Exception.Message)
        exit 1
      }
    `, {
      cwd: service.cwd,
      // The service inherits ignored stdio. Return its identity out of band so it
      // does not hold a launcher output pipe open for the life of the service.
      stdio: "ignore",
      env: serviceEnv(service, { DODD_SERVICE_LAUNCH_RECEIPT: receipt, DODD_SERVICE_LAUNCH_COMMAND: service.start }),
    });
    const value = fs.existsSync(receipt) ? fs.readFileSync(receipt, "utf8") : "";
    if (result.status !== 0) throw new Error(`could not launch service '${service.id}'`, { cause: result.error ?? value });
    const [pid, creationTime] = value.trim().split(" ");
    return { pid: Number(pid), creationTime };
  } finally {
    fs.rmSync(receiptDir, { recursive: true, force: true });
  }
}

function launchService(service) {
  if (process.platform === "win32") return launchWindowsService(service);
  const child = spawn(service.start, {
    env: serviceEnv(service),
    cwd: service.cwd,
    shell: true,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return { pid: child.pid, creationTime: currentProcess(child.pid)?.creationTime };
}

/** How recent the supervisor lock's heartbeat must be for the supervisor to count as running. */
const SUPERVISOR_FRESH_MS = 30_000;

/**
 * True while a live supervisor owns the workspace (its lock names a live pid and its heartbeat is fresh).
 * The supervisor runs each active pack service as a role (supervised-start.mjs), so `start` leaves them to it.
 */
export function supervisorOwnsServices(ws, now = Date.now()) {
  const lock = readJson(path.join(ws, ".dodd", "run", "supervisor.lock.json"));
  const beat = Date.parse(lock?.heartbeatAt ?? lock?.startedAt ?? "");
  return validPid(lock?.pid) && isPidAlive(lock.pid) && now - beat <= SUPERVISOR_FRESH_MS;
}

/**
 * What the running supervisor says about each service's role, from its status file. A service it has no
 * running role for (added or switched on after it started, refused, given up) is not called supervised.
 */
function supervisedResults(ws, services) {
  const roles = readJson(path.join(ws, ".dodd", "run", "status.json"))?.roles;
  return services.map((s) => {
    const state = roles ? (roles[`pack-${s.id}`]?.state ?? "no role") : "unknown";
    if (["starting", "ready", "backoff"].includes(state)) return { id: s.id, action: "supervised", state };
    // The supervisor starts the pack services one after another: right after an update one can still wait its turn.
    if (state === "idle") return { id: s.id, action: "not-started-yet", state, todo: "the supervisor has not started it yet: it starts the pack services one after another" };
    return { id: s.id, action: "not-running", state, todo: "the supervisor does not run it: restart Dodd (dodd start --restart), then look at .dodd/logs" };
  });
}

export function startServices(opts) {
  if (!opts.ignoreSupervisor && supervisorOwnsServices(opts.ws)) return supervisedResults(opts.ws, discoverServices(opts));
  prepareServices(opts);
  const services = discoverServices(opts);
  const started = [];
  const launched = [];
  try {
    for (const s of services) {
      if (s.runningPid) {
        started.push({ id: s.id, pid: s.runningPid, action: "already-running" });
        continue;
      }
      const { pid, creationTime } = launchService(s);
      const stateFile = serviceStatePath(opts.ws, s.id);
      const state = {
        id: s.id,
        module: s.module,
        pid,
        creationTime,
        command: s.start,
        cwd: s.cwd,
        startedAt: new Date().toISOString(),
      };
      launched.push({ stateFile, state });
      const verifyMs = typeof opts.verifyMs === "number" ? opts.verifyMs : 250;
      if (verifyMs > 0) sleepSync(verifyMs);
      const current = currentProcess(pid);
      if (!current || current.zombie || current.creationTime !== creationTime) {
        throw new Error(`service '${s.id}' exited immediately after start`);
      }
      if (!creationTime) throw new Error(`could not verify process start time for service '${s.id}'`);
      writeAtomic(stateFile, state);
      started.push({ id: s.id, pid, action: "started" });
    }
    return started;
  } catch (error) {
    const errors = [error];
    for (const { stateFile, state } of launched.reverse()) {
      try {
        const result = stopProcessTree(state.pid, state.creationTime);
        const saved = readJson(stateFile);
        if (result.stillAlive) {
          if (!saved) writeAtomic(stateFile, state);
          throw new Error(`service '${state.id}' survived startup rollback`);
        }
        if (saved?.pid === state.pid && saved?.creationTime === state.creationTime) fs.rmSync(stateFile, { force: true });
      } catch (cleanupError) {
        errors.push(cleanupError);
      }
    }
    if (errors.length > 1) throw new AggregateError(errors, error.message);
    throw error;
  }
}

export function stopServices(ws) {
  const dir = servicesStateDir(ws);
  if (!fs.existsSync(dir)) return [];
  const stopped = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const file = path.join(dir, name);
    const st = readJson(file);
    const result = stopProcessTree(st?.pid, st?.creationTime);
    if (!result.stillAlive) {
      try {
        const saved = readJson(file);
        if (saved?.pid === st?.pid && saved?.creationTime === st?.creationTime) fs.rmSync(file, { force: true });
      } catch {
        // ignore
      }
    }
    stopped.push({ id: st?.id ?? name.replace(/\.json$/, ""), pid: st?.pid ?? null, ...result });
  }
  return stopped;
}

function argVal(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : null;
}

function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0] && !argv[0].startsWith("--") ? argv[0] : "list";
  const ws = path.resolve(argVal(argv, "--ws") || process.env.DODD_HOME || process.cwd());
  const core = path.resolve(argVal(argv, "--core") || DEFAULT_CORE);
  const port = Number(argVal(argv, "--port") || 38472);
  // Declarations left out are reported on stderr, once each (start also prepares, so it discovers twice).
  const problems = [];
  const report = () => {
    for (const line of new Set(problems)) console.error(`skipped: ${line}`);
  };

  if (cmd === "list") {
    const list = discoverServices({ ws, core, port, problems });
    report();
    if (argv.includes("--json")) process.stdout.write(JSON.stringify(list, null, 2) + "\n");
    else console.log(list.length ? list.map((s) => `${s.id} (${s.module}): ${s.runningPid ? `pid ${s.runningPid}` : "stopped"}`).join("\n") : "no pack services registered");
    return;
  }
  if (cmd === "prepare") {
    const res = prepareServices({ ws, core, port, problems });
    report();
    console.log(JSON.stringify(res));
    return;
  }
  if (cmd === "start") {
    const res = startServices({ ws, core, port, problems });
    report();
    console.log(JSON.stringify(res));
    return;
  }
  if (cmd === "stop") {
    const res = stopServices(ws);
    console.log(JSON.stringify(res));
    return;
  }
  console.error(`unknown command: ${cmd}`);
  process.exitCode = 1;
}

if (isMainModule(import.meta.url)) {
  main();
}
