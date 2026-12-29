// Selftest for ops/scripts/pack-services.mjs:
//   node ops/scripts/pack-services.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { discoverServices, fallbackHeldRoots, isPidAlive, prepareServices, serviceStatePath, startServices, stopServices } from "./pack-services.mjs";
import { installContractPack } from "../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";
import { check, pass, total } from "../../packages/core-lib/src/selftest-check.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-svc-")));
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
const launcher = fileURLToPath(new URL("./pack-services.mjs", import.meta.url));

function fixturePids() {
  if (process.platform === "win32") {
    const output = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
      $ErrorActionPreference = 'Stop'
      $fixture = $env:DODD_PACK_SERVICE_TEST_DIR.Replace([char]92, [char]47)
      Get-CimInstance Win32_Process -Property ProcessId,CommandLine |
        Where-Object { $_.CommandLine -and $_.CommandLine.Replace([char]92, [char]47).IndexOf($fixture, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
        ForEach-Object { $_.ProcessId }
    `], { windowsHide: true, encoding: "utf8", env: { ...process.env, DODD_PACK_SERVICE_TEST_DIR: tmp } });
    return output.trim().split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0);
  }
  const output = execFileSync("ps", ["-axww", "-o", "pid=,stat=,command="], { encoding: "utf8" });
  return output.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    return match && !match[2].startsWith("Z") && match[3].includes(tmp) ? [Number(match[1])] : [];
  });
}

function waitForMarker(file) {
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) pause();
  return fs.existsSync(file);
}

function cleanFixture(pids) {
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
  for (let i = 0; i < 40 && pids.some(isPidAlive); i++) pause();
  const remaining = fixturePids();
  if (remaining.length) throw new Error(`fixture cleanup left processes alive: ${remaining.join(", ")}`);
}

try {
  const ws = path.join(tmp, "ws");
  const core = path.join(tmp, "core");
  const packRoot = path.join(tmp, "packs");
  const modDir = path.join(packRoot, "demo-svc");
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.mkdirSync(path.join(core, "modules"), { recursive: true });
  fs.mkdirSync(modDir, { recursive: true });

  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n  - ${packRoot.replace(/\\/g, "/")}\n`);
  fs.writeFileSync(
    path.join(modDir, "svc.mjs"),
    `import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));
spawn(process.execPath, [worker, process.argv[2]], { stdio: "ignore", windowsHide: true });
setTimeout(() => {}, 60_000);
`,
  );
  fs.writeFileSync(
    path.join(modDir, "worker.mjs"),
    `import fs from "node:fs";
if (process.platform !== "win32") process.on("SIGTERM", () => {});
const marker = process.argv[2];
fs.writeFileSync(marker + ".tmp", String(process.pid));
fs.renameSync(marker + ".tmp", marker);
setTimeout(() => {}, 60_000);
`,
  );
  fs.writeFileSync(
    path.join(modDir, "prep.mjs"),
    "import fs from 'node:fs'; fs.writeFileSync(process.argv[2], 'ready');\n",
  );
  fs.writeFileSync(
    path.join(modDir, "chk.mjs"),
    "import fs from 'node:fs'; process.exit(fs.existsSync(process.argv[2]) ? 0 : 1);\n",
  );

  const marker = path.join(tmp, "prepared.txt");
  const startedMarker = path.join(tmp, "started.txt");
  const q = (p) => `"${p.replace(/\\/g, "/")}"`;
  const nodeBin = q(process.execPath);

  fs.writeFileSync(
    path.join(modDir, "dodd.module.yaml"),
    [
      "name: demo-svc",
      "contributes:",
      "  services:",
      "    - id: demo-tunnel",
      "      label: Demo Tunnel",
      `      check: '${nodeBin} ${q(path.join(modDir, "chk.mjs"))} ${q(marker)}'`,
      `      prepare: '${nodeBin} ${q(path.join(modDir, "prep.mjs"))} ${q(marker)}'`,
      `      start: '${nodeBin} ${q(path.join(modDir, "svc.mjs"))} ${q(startedMarker)}'`,
    ].join("\n") + "\n",
  );

  const found = discoverServices({ ws, core, port: 38472 });
  if (process.platform !== "win32") {
    // A small container has no ps, or busybox's, which knows no -p: that says nothing about the process.
    const bin = path.join(tmp, "busybox-bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "ps"), "#!/bin/sh\necho 'ps: unrecognized option: p' >&2\nexit 1\n", { mode: 0o755 });
    const PATH = process.env.PATH, seen = [path.join(tmp, "no-bin"), bin].map((dir) => { process.env.PATH = dir; try { return isPidAlive(process.pid); } finally { process.env.PATH = PATH; } });
    check("isPidAlive: a living process counts as alive without a usable ps", seen.every(Boolean), seen);
    if (process.platform === "linux") {
      // The program that takes the shell's place never asks for the child that ended.
      const parent = spawn("sh", ["-c", "sleep 0 & echo $!; exec sleep 60"], { stdio: ["ignore", "pipe", "ignore"] });
      const ended = Number(await new Promise((resolve) => parent.stdout.once("data", resolve)));
      for (let i = 0; i < 100 && !/^State:\s*Z/m.test(fs.readFileSync(`/proc/${ended}/status`, "utf8")); i++) pause();
      const dead = [PATH, path.join(tmp, "no-bin"), bin].map((dir) => { process.env.PATH = dir; try { return isPidAlive(ended); } finally { process.env.PATH = PATH; } });
      parent.kill("SIGKILL");
      check("isPidAlive: one that ended and that nobody asked for doesn't, with ps or without", !dead.some(Boolean), dead);
    }
  }
  check("discoverServices: finds service from moduleRoots", found.length === 1 && found[0].id === "demo-tunnel" && found[0].module === "demo-svc", found);

  const p1 = prepareServices({ ws, core, port: 38472 });
  check("prepareServices: runs prepare when check fails", p1[0]?.action === "prepared" && fs.existsSync(marker), p1);
  const p2 = prepareServices({ ws, core, port: 38472 });
  check("prepareServices: skips prepare when check passes", p2[0]?.action === "skipped", p2);

  const s1 = JSON.parse(execFileSync(process.execPath, [launcher, "start", "--ws", ws, "--core", core], {
    encoding: "utf8", windowsHide: true, timeout: 30_000,
  }));
  const pid = s1[0]?.pid;
  const stateFile = serviceStatePath(ws, "demo-tunnel");
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  check("startServices: records the PID and creation time of a service that outlives its launcher", s1[0]?.action === "started" && isPidAlive(pid) && state.pid === pid && Boolean(state.creationTime), s1);
  const started = waitForMarker(startedMarker);
  const workerPid = started ? Number(fs.readFileSync(startedMarker, "utf8")) : null;
  check("startServices: the worker is running in the service tree", isPidAlive(workerPid));

  const s2 = startServices({ ws, core, port: 38472 });
  check("startServices: idempotent while service PID is alive", s2[0]?.action === "already-running" && s2[0]?.pid === pid, s2);

  const stopped = JSON.parse(execFileSync(process.execPath, [launcher, "stop", "--ws", ws], {
    encoding: "utf8", windowsHide: true, timeout: 30_000,
  }));
  check("stopServices: stops the verified service and removes state file", stopped[0]?.killed === true && stopped[0]?.stillAlive === false && !fs.existsSync(stateFile), stopped);
  const afterStop = fixturePids();
  check("stopServices: no fixture process survives", afterStop.length === 0, afterStop);

  const sleeperScript = path.join(tmp, "sleeper.mjs");
  const sleeperMarker = path.join(tmp, "sleeper-ready.txt");
  fs.writeFileSync(sleeperScript, `import fs from "node:fs";
fs.writeFileSync(process.argv[2], "ready");
setTimeout(() => {}, 60_000);
`);
  const sleeper = spawn(process.execPath, [sleeperScript, sleeperMarker], {
    detached: process.platform !== "win32", windowsHide: true, stdio: "ignore",
  });
  try {
    if (!waitForMarker(sleeperMarker)) throw new Error("unrelated fixture did not become ready");
    const { creationTime, ...legacy } = state;
    fs.writeFileSync(stateFile, JSON.stringify({ ...legacy, pid: sleeper.pid }));
    const [unverified] = stopServices(ws);
    check("stopServices: keeps legacy state and leaves its live PID untouched", unverified?.action === "unverified" && !unverified.killed && fs.existsSync(stateFile) && isPidAlive(sleeper.pid), unverified);

    // Reuse the PID in a receipt from a different process. This also gives the
    // POSIX fixture its own group so a broken check would actually signal it.
    const staleCreationTime = creationTime.replace(/\d(?=\D*$)/, (digit) => digit === "0" ? "1" : "0");
    fs.writeFileSync(stateFile, JSON.stringify({ ...state, pid: sleeper.pid, creationTime: staleCreationTime }));
    check("discoverServices: ignores a reused PID", discoverServices({ ws, core })[0]?.runningPid === null);
    const [stale] = stopServices(ws);
    check("stopServices: removes stale state and leaves a reused PID alive", stale?.action === "stale" && !stale.killed && !fs.existsSync(stateFile) && isPidAlive(sleeper.pid), stale);
  } finally {
    cleanFixture(isPidAlive(sleeper.pid) ? [sleeper.pid] : []);
  }

  fs.rmSync(startedMarker, { force: true });
  const [restarted] = startServices({ ws, core });
  if (!waitForMarker(startedMarker)) throw new Error("restarted fixture did not become ready");
  process.kill(restarted.pid, "SIGKILL"); // Kill only the recorded root.
  for (let i = 0; i < 40 && isPidAlive(restarted.pid); i++) pause();
  check("stopServices: orphan fixture has a live worker and a dead root", !isPidAlive(restarted.pid) && isPidAlive(Number(fs.readFileSync(startedMarker, "utf8"))));
  const [orphanStop] = stopServices(ws);
  const orphanPids = fixturePids();
  check("stopServices: removes stale state when the recorded root has already exited", orphanStop?.action === "stale" && !orphanStop.killed && !fs.existsSync(stateFile) && orphanPids.includes(Number(fs.readFileSync(startedMarker, "utf8"))), orphanStop);
  cleanFixture(orphanPids);

  // The demo starts first. A later failure must roll back that launch too.
  fs.rmSync(startedMarker, { force: true });
  const failMod = path.join(packRoot, "fail-svc");
  fs.mkdirSync(failMod, { recursive: true });
  fs.writeFileSync(path.join(failMod, "die.mjs"), "process.exit(1);\n");
  fs.writeFileSync(
    path.join(failMod, "dodd.module.yaml"),
    ["name: fail-svc", "contributes:", "  services:", "    - id: die-fast", "      label: Die Fast", `      start: '${nodeBin} ${q(path.join(failMod, "die.mjs"))}'`].join("\n") + "\n",
  );
  let threw = false;
  try {
    startServices({ ws, core, port: 38472, verifyMs: 1000 });
  } catch (e) {
    threw = /exited immediately/.test(e.message);
  }
  check("startServices: refuses service that exits immediately and writes no state", threw && !fs.existsSync(serviceStatePath(ws, "die-fast")));
  const afterFailedStart = fixturePids();
  check("startServices: rolls back the demo when the next service fails", fs.existsSync(startedMarker) && !fs.existsSync(serviceStatePath(ws, "demo-tunnel")) && afterFailedStart.length === 0, afterFailedStart);

  // A contract pack (dodd.pack.yaml with schema dodd.pack/1) registers services only while the pack host
  // resolves it active: the private override, and a damaged manifest, keep prepare and start away from it.
  fs.rmSync(failMod, { recursive: true, force: true });
  const contract = path.join(tmp, "contract");
  fs.mkdirSync(path.join(contract, "modules", "acme-svc"), { recursive: true });
  fs.writeFileSync(path.join(core, "package.json"), JSON.stringify({ name: "core", version: "0.41.1" }));
  fs.writeFileSync(path.join(contract, "package.json"), JSON.stringify({ name: "contract" }));
  const manifest = ["schema: dodd.pack/1", "id: acme-svc", "version: 1.0.0", "packApi: 1", 'host: { core: ">=0.41.0 <1.0.0" }',
    "contributions:", "  - { id: acme-tunnel, type: service, entry: modules/acme-svc/dodd.module.yaml }", ""].join("\n");
  fs.writeFileSync(path.join(contract, "dodd.pack.yaml"), manifest);
  fs.writeFileSync(path.join(contract, "modules", "acme-svc", "dodd.module.yaml"),
    ["name: acme-svc", "contributes:", "  services:", "    - id: acme-tunnel", `      start: '${nodeBin} -e 0'`, "    - id: acme-stray", `      start: '${nodeBin} -e 0'`].join("\n") + "\n");
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n  - ${packRoot.replace(/\\/g, "/")}\n  - ${path.join(contract, "modules").replace(/\\/g, "/")}\n`);
  const ids = () => discoverServices({ ws, core }).map((s) => s.id).sort().join(",");
  check("contract pack, active: its service is registered", ids() === "acme-tunnel,demo-tunnel", ids());
  check("contract pack, active: a service its manifest does not declare is not registered", !ids().includes("acme-stray"), ids());
  fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
  fs.writeFileSync(path.join(ws, ".dodd", "machine.yaml"), "version: 1\npackOverrides:\n  acme-svc: { enabled: false }\n");
  check("contract pack turned off by packOverrides: no service, others unaffected", ids() === "demo-tunnel", ids());
  fs.writeFileSync(path.join(contract, "dodd.pack.yaml"), "");
  check("contract pack with an emptied manifest stays off; manifest-less packs wait while its overridden id is unclaimed", ids() === "", ids());
  fs.writeFileSync(path.join(contract, "dodd.pack.yaml"), manifest);
  fs.rmSync(path.join(ws, ".dodd", "machine.yaml"));
  check("contract pack re-enabled: service back", ids() === "acme-tunnel,demo-tunnel", ids());
  // Without the gate module (dependencies missing), contract-looking folders are held and others are not.
  const roots = [path.join(core, "modules"), packRoot, path.join(contract, "modules")];
  const fallback = fallbackHeldRoots(ws, core, roots);
  check("gate unavailable: a contract pack's root is held, other roots are not", fallback.size === 1 && fallback.has(path.join(contract, "modules")), [...fallback]);
  // S1: a deleted manifest whose id the lock pins keeps the pack's services off (same rule as module discovery).
  const lockFile = path.join(ws, "dodd.packs.lock.json");
  fs.writeFileSync(lockFile, JSON.stringify({ schema: "dodd.packs.lock/1", packs: {
    "acme-svc": { version: "1.0.0", source: "synthetic", artifact: { algorithm: "sha256", digest: "0".repeat(64), bytes: 1 } },
  } }));
  fs.rmSync(path.join(contract, "dodd.pack.yaml"));
  check("S1 manifest deleted while the lock pins the id: no service", !ids().includes("acme-tunnel"), ids());
  // Fallback without the gate module: fail closed for every root with any dodd.pack.yaml entry, and for
  // every non-core root once a lock or packOverrides exists.
  const coreRootOnly = (held) => !held.has(path.join(core, "modules"));
  fs.writeFileSync(path.join(contract, "dodd.pack.yaml"), "﻿" + manifest);
  fs.rmSync(lockFile);
  let held = fallbackHeldRoots(ws, core, roots);
  check("S2 gate unavailable: a manifest with a BOM is held", held.has(path.join(contract, "modules")) && coreRootOnly(held), [...held]);
  fs.rmSync(path.join(contract, "dodd.pack.yaml"));
  fs.mkdirSync(path.join(contract, "dodd.pack.yaml"));
  held = fallbackHeldRoots(ws, core, roots);
  check("S3 gate unavailable: a dodd.pack.yaml directory is held", held.has(path.join(contract, "modules")) && coreRootOnly(held), [...held]);
  fs.rmdirSync(path.join(contract, "dodd.pack.yaml"));
  fs.writeFileSync(path.join(contract, "dodd.pack.yaml"), manifest);
  fs.writeFileSync(lockFile, JSON.stringify({ schema: "dodd.packs.lock/1", packs: {} }));
  held = fallbackHeldRoots(ws, core, roots);
  check("S4 gate unavailable: with a lock, every non-core root is held", held.has(packRoot) && held.has(path.join(contract, "modules")) && coreRootOnly(held), [...held]);
  fs.rmSync(lockFile);
  fs.writeFileSync(path.join(ws, ".dodd", "machine.yaml"), "version: 1\npackOverrides:\n  acme-svc: { enabled: true }\n");
  held = fallbackHeldRoots(ws, core, roots);
  check("S5 gate unavailable: with packOverrides, every non-core root is held", held.has(packRoot) && coreRootOnly(held), [...held]);
  fs.rmSync(path.join(ws, ".dodd", "machine.yaml"));
  // N1: a lock entry for a pack installed on another machine. With its modules recorded, nothing else is held;
  // with nothing recorded, folders without a manifest are held (fail closed).
  const otherArtifact = { algorithm: "sha256", digest: "0".repeat(64), bytes: 1 };
  const lockOther = (modules) => fs.writeFileSync(lockFile, JSON.stringify({ schema: "dodd.packs.lock/1", packs: {
    "other-machine-pack": { version: "1.0.0", source: "synthetic", ...(modules ? { modules } : {}), artifact: otherArtifact },
  } }));
  lockOther(["omp"]);
  check("N1 lock pins a pack installed elsewhere (modules recorded): this machine's other services stay", ids() === "demo-tunnel", ids());
  lockOther(null);
  check("N1 lock pins a pack with no modules recorded: manifest-less packs are held", ids() === "", ids());
  fs.rmSync(lockFile);

  // Round 4: services use the same module identity as discovery. A recorded module name is matched against the
  // folder name and the manifest name, case-insensitively, and a held pack's module name is held in other folders.
  const svcModule = (root, folder, name, serviceId) => {
    fs.mkdirSync(path.join(root, "modules", folder), { recursive: true });
    fs.writeFileSync(path.join(root, "modules", folder, "dodd.module.yaml"),
      [`name: ${name}`, "contributes:", "  services:", `    - id: ${serviceId}`, `      start: '${nodeBin} -e 0'`].join("\n") + "\n");
  };
  const lost = path.join(tmp, "lost");
  fs.mkdirSync(lost, { recursive: true });
  fs.writeFileSync(path.join(lost, "package.json"), "{}");
  svcModule(lost, "baz", "Bar", "bar-svc");
  svcModule(lost, "qux", "qux", "qux-svc");
  const configWith = (...more) => `moduleRoots:\n${[packRoot, path.join(contract, "modules"), ...more].map((r) => `  - ${r.replace(/\\/g, "/")}`).join("\n")}\n`;
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), configWith(path.join(lost, "modules")));
  lockOther(["bar"]);
  check("S6 lost-manifest folder: a module whose manifest name is the recorded one (case-insensitive) holds the folder", !ids().includes("bar-svc") && !ids().includes("qux-svc") && ids().includes("demo-tunnel"), ids());
  fs.rmSync(lockFile);
  fs.rmSync(lost, { recursive: true, force: true });
  const copy = path.join(tmp, "copy");
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, "package.json"), "{}");
  svcModule(copy, "acme-svc", "Acme-Svc", "copy-svc");
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), configWith(path.join(copy, "modules")));
  check("S7 copy of an active pack's module name: both register while the pack runs", ids().includes("acme-tunnel") && ids().includes("copy-svc"), ids());
  fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
  fs.writeFileSync(path.join(ws, ".dodd", "machine.yaml"), "version: 1\npackOverrides:\n  acme-svc: { enabled: false }\n");
  check("S7 pack turned off: a copy of its module name in another folder is held too", !ids().includes("acme-tunnel") && !ids().includes("copy-svc") && ids().includes("demo-tunnel"), ids());
  fs.rmSync(path.join(ws, ".dodd", "machine.yaml"));
  fs.rmSync(copy, { recursive: true, force: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), configWith());

  // Under a running supervisor, a service counts as supervised only when the supervisor has a running role for it.
  {
    const run = path.join(ws, ".dodd", "run");
    fs.mkdirSync(run, { recursive: true });
    fs.writeFileSync(path.join(run, "supervisor.lock.json"), JSON.stringify({ pid: process.pid, heartbeatAt: new Date().toISOString() }));
    const declared = discoverServices({ ws, core }).map((s) => s.id);
    const under = (roles) => {
      fs.writeFileSync(path.join(run, "status.json"), JSON.stringify({ roles }));
      return startServices({ ws, core });
    };
    const ready = under(Object.fromEntries(declared.map((id) => [`pack-${id}`, { state: "ready" }])));
    check("startServices under a supervisor: a service with a running role is supervised", declared.length > 0 && ready.every((r) => r.action === "supervised"), ready);
    const missing = under({});
    check("startServices under a supervisor: a service without a role is not called supervised, with what to do", missing.every((r) => r.action === "not-running" && r.state === "no role" && /restart Dodd/.test(r.todo)), missing);
    const refused = under(Object.fromEntries(declared.map((id) => [`pack-${id}`, { state: "refused" }])));
    check("startServices under a supervisor: a refused role is not called supervised", refused.every((r) => r.action === "not-running" && r.state === "refused"), refused);
    const idle = under(Object.fromEntries(declared.map((id) => [`pack-${id}`, { state: "idle" }])));
    check("startServices under a supervisor: a role that waits its turn is not called one that the supervisor does not run", idle.every((r) => r.action === "not-started-yet" && !/restart/.test(r.todo)), idle);
    fs.rmSync(run, { recursive: true, force: true });
  }

  // The contract pack fixture through the real registrar: its manifest uses YAML flow mappings, which the
  // simple reader turns into strings. Only the declared service registers; the undeclared one is reported.
  {
    const fx = installContractPack("dodd-pack-svc-fixture-");
    try {
      fs.writeFileSync(path.join(fx.ws, "dodd.config.yaml"), `moduleRoots:\n  - ${fx.moduleRoot.replace(/\\/g, "/")}\n`);
      const problems = [];
      const found = discoverServices({ ws: fx.ws, core, problems });
      check("fixture pack: the declared flow-style service registers", found.map((s) => s.id).join(",") === "notes-sync" && /dist[\\/]service\.mjs/.test(found[0]?.start ?? ""), JSON.stringify(found.map((s) => [s.id, s.start])));
      check("fixture pack: the undeclared service is reported, not silently dropped", problems.some((p) => /service 'notes-stray' is not a service contribution/.test(p)), problems.join(" | "));
      const cli = execFileSync(process.execPath, [launcher, "list", "--ws", fx.ws, "--core", core], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      check("fixture pack: list shows the declared service", /^notes-sync \(fx-notes\): stopped/m.test(cli), cli);
      // A block scalar is read as YAML, not as its literal indicator.
      const folded = path.join(fx.ws, "plain", "modules", "folded");
      fs.mkdirSync(folded, { recursive: true });
      fs.writeFileSync(path.join(folded, "dodd.module.yaml"), "name: folded\ncontributes:\n  services:\n    - id: folded-svc\n      start: >-\n        node -e 0\n    - not-a-mapping\n");
      fs.writeFileSync(path.join(fx.ws, "dodd.config.yaml"), `moduleRoots:\n  - ${path.join(fx.ws, "plain", "modules").replace(/\\/g, "/")}\n`);
      const more = [];
      const plain = discoverServices({ ws: fx.ws, core, problems: more });
      check("a folded block scalar start command is read as its text", plain.find((s) => s.id === "folded-svc")?.start === "node -e 0", JSON.stringify(plain.map((s) => s.start)));
      check("an entry that is not a mapping is reported", more.some((p) => /module 'folded': a contributes.services entry is not a mapping/.test(p)), more.join(" | "));
    } finally {
      fx.cleanup();
    }
  }
} finally {
  try {
    const leftovers = fixturePids();
    if (leftovers.length) {
      cleanFixture(leftovers);
      check("fixture required no emergency process cleanup", false, leftovers);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
