import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const app = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-next-types-"));
const typecheck = path.join(app, "scripts", "typecheck.mjs");
const outputs = [".next", ".next-ui", ".next-build"];
const route = "export default function Page() { return null; }\n";
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", DODD_DIST_DIR: ".next-build" };

function write(relative, content) {
  const file = path.join(fixture, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function run(script, args = [], overrides = {}) {
  const child = spawnSync(process.execPath, [script, ...args], {
    cwd: fixture, env: { ...env, ...overrides }, encoding: "utf8", windowsHide: true,
  });
  if (child.error) throw child.error;
  return { status: child.status, output: child.stdout + child.stderr };
}

function pass(result) {
  assert.equal(result.status, 0, result.output);
}

function snapshot(paths) {
  return paths.map((relative) => {
    const file = path.join(fixture, relative);
    return [fs.statSync(file).mtimeMs, fs.readFileSync(file, "utf8")];
  });
}

const scratchDirs = () => fs.readdirSync(fixture).filter((name) => name.startsWith(".typecheck-")).sort();

function startTypecheck(overrides = {}, { grouped = false, ipc = false } = {}) {
  const child = spawn(process.execPath, [
    ...(ipc ? ["--import", pathToFileURL(path.join(fixture, "console-signal.mjs")).href] : []), typecheck,
  ], {
    cwd: fixture, env: { ...env, ...overrides }, detached: grouped, windowsHide: true,
    stdio: ipc ? ["ignore", "ignore", "ignore", "ipc"] : "ignore",
  });
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  return { child, done };
}

async function bounded(done) {
  const timeout = new AbortController();
  try {
    return await Promise.race([done, delay(10_000, null, { signal: timeout.signal })]);
  } finally {
    timeout.abort();
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

async function cancel(signal, grouped = false) {
  const ipc = process.platform === "win32";
  const marker = path.join(fixture, `ready-${signal}`);
  const before = scratchDirs();
  const { child, done } = startTypecheck({ DODD_TYPECHECK_TEST_PAUSE: marker }, { grouped, ipc });
  let pid;
  try {
    const deadline = Date.now() + 10_000;
    while (!fs.existsSync(marker) && child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
      await delay(25);
    }
    assert.ok(fs.existsSync(marker), "the Next fixture did not become ready");
    pid = Number(fs.readFileSync(marker, "utf8"));
    assert.ok(Number.isInteger(pid) && pid > 0);
    assert.equal(scratchDirs().length, before.length + 1);
    if (ipc) child.send(signal); // Windows child.kill() force-kills instead of delivering a console Ctrl+C.
    else if (grouped) process.kill(-child.pid, signal);
    else child.kill(signal);
    const result = await bounded(done);
    const childAlive = alive(pid);
    const keptScratchUntilExit = fs.existsSync(`${marker}.exit`) && fs.readFileSync(`${marker}.exit`, "utf8") === "true";
    return { result, childAlive, keptScratchUntilExit, before, after: scratchDirs() };
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    if (pid && alive(pid)) process.kill(pid, "SIGKILL");
    await done;
  }
}

try {
  fs.symlinkSync(path.join(app, "node_modules"), path.join(fixture, "node_modules"), "junction");
  const config = fs.readFileSync(path.join(app, "tsconfig.json"), "utf8");
  write("tsconfig.json", config);
  write("tsconfig.build.json", config);
  write("next.config.mjs", `
import fs from "node:fs";
const marker = process.env.DODD_TYPECHECK_TEST_PAUSE;
if (marker) {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => {
      fs.writeFileSync(marker + ".exit", String(fs.existsSync(process.cwd())));
      process.exit(0);
    }, 150);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  fs.writeFileSync(marker + ".new", String(process.pid));
  fs.renameSync(marker + ".new", marker);
  await new Promise(() => setInterval(() => {}, 1_000));
}
if (process.env.DODD_TYPECHECK_TEST_FAIL) process.exit(17);
export default {
  distDir: process.env.DODD_DIST_DIR,
  typescript: { tsconfigPath: "tsconfig.build.json" },
};\n`);
  write("app/page.tsx", route);

  pass(run(typecheck));
  assert.ok(!fs.existsSync(path.join(fixture, "next-env.d.ts")));
  console.log("clean checkout generates and validates types without creating a dashboard next-env.d.ts");

  const next = require.resolve("next/dist/bin/next");
  const tsc = require.resolve("typescript/bin/tsc");
  const typegen = (distDir) => run(next, ["typegen"], { DODD_DIST_DIR: distDir });
  for (const distDir of outputs) pass(typegen(distDir));
  const oldEnv = fs.readFileSync(path.join(fixture, "next-env.d.ts"), "utf8");
  fs.mkdirSync(path.join(fixture, "app", "(today)"));
  fs.renameSync(path.join(fixture, "app", "page.tsx"), path.join(fixture, "app", "(today)", "page.tsx"));
  const validators = outputs.map((dir) => `${dir}/types/validator.ts`);
  const paths = ["tsconfig.json", "tsconfig.build.json", "next-env.d.ts", ...validators];
  const stale = snapshot(paths);
  assert.match(run(tsc, ["--noEmit"]).output, /\.next\/types\/validator\.ts.*TS2307/);
  pass(run(typecheck));
  assert.deepEqual(snapshot(paths), stale);

  pass(typegen(".next"));
  write("next-env.d.ts", oldEnv);
  const alternate = snapshot(paths);
  assert.match(run(tsc, ["--noEmit"]).output, /\.next-ui\/types\/validator\.ts.*TS2307/);
  assert.match(run(tsc, ["--noEmit"]).output, /\.next-build\/types\/validator\.ts.*TS2307/);
  const simultaneous = await Promise.all([startTypecheck().done, startTypecheck().done]);
  assert.deepEqual(simultaneous, [{ code: 0, signal: null }, { code: 0, signal: null }]);
  assert.deepEqual(snapshot(paths), alternate);
  console.log("stale default and alternate validators fail plain tsc and are ignored by standalone typecheck");

  write("lib/source-error.ts", "export const value: string = 1;\n");
  const source = run(typecheck);
  assert.notEqual(source.status, 0);
  assert.match(source.output, /source-error\.ts.*TS2322/);
  fs.unlinkSync(path.join(fixture, "lib", "source-error.ts"));

  write("app/route-contract/page.tsx", route + 'export function generateStaticParams() { return "invalid"; }\n');
  const contract = run(typecheck);
  assert.notEqual(contract.status, 0);
  assert.match(contract.output, /types[\\/]validator\.ts.*TS2344.*route-contract/);
  assert.deepEqual(snapshot(paths), alternate);
  assert.deepEqual(scratchDirs(), []);
  console.log("standalone typecheck still rejects current source and route-contract errors");

  const failed = run(typecheck, [], { DODD_TYPECHECK_TEST_FAIL: "1" });
  assert.equal(failed.status, 17, failed.output);
  assert.deepEqual(scratchDirs(), []);
  fs.unlinkSync(path.join(fixture, "app", "route-contract", "page.tsx"));
  write(".typecheck-unrelated/marker", "another invocation's output");
  if (process.platform === "win32") {
    write("console-signal.mjs", `process.on("message", (signal) => process.emit(signal)); process.channel.unref();\n`);
  }
  const interrupted = await cancel("SIGINT", process.platform !== "win32");
  const terminated = process.platform === "win32" ? null : await cancel("SIGTERM");
  const expectedCancel = (code) => ({
    result: { code, signal: null }, childAlive: false, keptScratchUntilExit: process.platform !== "win32",
    before: [".typecheck-unrelated"], after: [".typecheck-unrelated"],
  });
  assert.deepEqual({ interrupted, terminated }, {
    interrupted: expectedCancel(130),
    terminated: process.platform === "win32" ? null : expectedCancel(143),
  });
  assert.deepEqual(snapshot(paths), alternate);
  assert.equal(fs.readFileSync(path.join(fixture, "app", "(today)", "page.tsx"), "utf8"), route);
  assert.equal(fs.readFileSync(path.join(fixture, ".typecheck-unrelated", "marker"), "utf8"), "another invocation's output");
  pass(run(typecheck));
  assert.deepEqual(scratchDirs(), [".typecheck-unrelated"]);
  console.log(process.platform === "win32" ? "simulated console SIGINT cleans the invocation before exit" : "group SIGINT and wrapper SIGTERM wait for Next and clean the invocation before exit");
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
