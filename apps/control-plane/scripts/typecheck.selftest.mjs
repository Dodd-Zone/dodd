// @selftest slow
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const app = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const typecheck = path.join(app, "scripts", "typecheck.mjs");
const outputs = [".next", ".next-ui", ".next-build"];
const route = "export default function Page() { return null; }\n";
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", DODD_DIST_DIR: ".next-build" };
const baseConfig = fs.readFileSync(path.join(app, "tsconfig.json"), "utf8");
const nextConfigBody = `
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
};
`;

function createFixture(prefix) {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const write = (relative, content) => {
    const file = path.join(fixture, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  fs.symlinkSync(path.join(app, "node_modules"), path.join(fixture, "node_modules"), "junction");
  write("tsconfig.json", baseConfig);
  write("tsconfig.build.json", baseConfig);
  write("next.config.mjs", nextConfigBody);

  const runAsync = (script, args = [], overrides = {}) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: fixture, env: { ...env, ...overrides }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, output }));
  });

  const pass = (result) => assert.equal(result.status, 0, result.output);
  const snapshot = (paths) => paths.map((relative) => {
    const file = path.join(fixture, relative);
    return [fs.statSync(file).mtimeMs, fs.readFileSync(file, "utf8")];
  });
  const scratchDirs = () => fs.readdirSync(fixture).filter((name) => name.startsWith(".typecheck-")).sort();

  const startTypecheck = (overrides = {}, { grouped = false, ipc = false } = {}) => {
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
  };

  return { fixture, write, runAsync, pass, snapshot, scratchDirs, startTypecheck };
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

async function runCleanAndStale() {
  const { fixture, write, runAsync, pass, snapshot, startTypecheck } = createFixture("dodd-next-types-a-");
  try {
    write("app/page.tsx", route);
    pass(await runAsync(typecheck));
    assert.ok(!fs.existsSync(path.join(fixture, "next-env.d.ts")));
    console.log("clean checkout generates and validates types without creating a dashboard next-env.d.ts");

    const next = require.resolve("next/dist/bin/next");
    const tsc = require.resolve("typescript/bin/tsc");
    const typegen = (distDir) => runAsync(next, ["typegen"], { DODD_DIST_DIR: distDir });
    for (const distDir of outputs) pass(await typegen(distDir));
    const oldEnv = fs.readFileSync(path.join(fixture, "next-env.d.ts"), "utf8");
    fs.mkdirSync(path.join(fixture, "app", "(today)"));
    fs.renameSync(path.join(fixture, "app", "page.tsx"), path.join(fixture, "app", "(today)", "page.tsx"));
    const validators = outputs.map((dir) => `${dir}/types/validator.ts`);
    const paths = ["tsconfig.json", "tsconfig.build.json", "next-env.d.ts", ...validators];
    const stale = snapshot(paths);
    assert.match((await runAsync(tsc, ["--noEmit"])).output, /\.next\/types\/validator\.ts.*TS2307/);
    pass(await runAsync(typecheck));
    assert.deepEqual(snapshot(paths), stale);

    pass(await typegen(".next"));
    write("next-env.d.ts", oldEnv);
    const alternate = snapshot(paths);
    const plain = (await runAsync(tsc, ["--noEmit"])).output;
    assert.match(plain, /\.next-ui\/types\/validator\.ts.*TS2307/);
    assert.match(plain, /\.next-build\/types\/validator\.ts.*TS2307/);
    const simultaneous = await Promise.all([startTypecheck().done, startTypecheck().done]);
    assert.deepEqual(simultaneous, [{ code: 0, signal: null }, { code: 0, signal: null }]);
    assert.deepEqual(snapshot(paths), alternate);
    console.log("stale default and alternate validators fail plain tsc and are ignored by standalone typecheck");
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}

async function runErrorsAndCancellation() {
  const { fixture, write, runAsync, pass, snapshot, scratchDirs, startTypecheck } = createFixture("dodd-next-types-b-");
  try {
    write("app/(today)/page.tsx", route);
    // Placeholders the error and cancellation paths must leave untouched, as on a
    // developer checkout: the dashboard's next-env.d.ts and each output's validator.
    write("next-env.d.ts", '/// <reference types="next" />\n// dodd typecheck selftest placeholder\n');
    const validators = outputs.map((dir) => `${dir}/types/validator.ts`);
    for (const file of validators) write(file, "// dodd typecheck selftest placeholder\nexport {};\n");
    const paths = ["tsconfig.json", "tsconfig.build.json", "next-env.d.ts", ...validators];
    const before = snapshot(paths);

    write("lib/source-error.ts", "export const value: string = 1;\n");
    const source = await runAsync(typecheck);
    assert.notEqual(source.status, 0);
    assert.match(source.output, /source-error\.ts.*TS2322/);
    fs.unlinkSync(path.join(fixture, "lib", "source-error.ts"));

    write("app/route-contract/page.tsx", route + 'export function generateStaticParams() { return "invalid"; }\n');
    const contract = await runAsync(typecheck);
    assert.notEqual(contract.status, 0);
    assert.match(contract.output, /types[\\/]validator\.ts.*TS2344.*route-contract/);
    assert.deepEqual(snapshot(paths), before);
    assert.deepEqual(scratchDirs(), []);
    console.log("standalone typecheck still rejects current source and route-contract errors");

    const failed = await runAsync(typecheck, [], { DODD_TYPECHECK_TEST_FAIL: "1" });
    assert.equal(failed.status, 17, failed.output);
    assert.deepEqual(scratchDirs(), []);
    fs.unlinkSync(path.join(fixture, "app", "route-contract", "page.tsx"));
    write(".typecheck-unrelated/marker", "another invocation's output");
    if (process.platform === "win32") {
      write("console-signal.mjs", `process.on("message", (signal) => process.emit(signal)); process.channel.unref();\n`);
    }

    const cancel = async (signal, grouped = false) => {
      const ipc = process.platform === "win32";
      const marker = path.join(fixture, `ready-${signal}`);
      const beforeDirs = scratchDirs();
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
        assert.equal(scratchDirs().length, beforeDirs.length + 1);
        if (ipc) child.send(signal); // Windows child.kill() force-kills instead of delivering a console Ctrl+C.
        else if (grouped) process.kill(-child.pid, signal);
        else child.kill(signal);
        const result = await bounded(done);
        const childAlive = alive(pid);
        const keptScratchUntilExit = fs.existsSync(`${marker}.exit`) && fs.readFileSync(`${marker}.exit`, "utf8") === "true";
        return { result, childAlive, keptScratchUntilExit, before: beforeDirs, after: scratchDirs() };
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        if (pid && alive(pid)) process.kill(pid, "SIGKILL");
        await done;
      }
    };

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
    assert.deepEqual(snapshot(paths), before);
    assert.equal(fs.readFileSync(path.join(fixture, "app", "(today)", "page.tsx"), "utf8"), route);
    assert.equal(fs.readFileSync(path.join(fixture, ".typecheck-unrelated", "marker"), "utf8"), "another invocation's output");
    pass(await runAsync(typecheck));
    assert.deepEqual(scratchDirs(), [".typecheck-unrelated"]);
    console.log(process.platform === "win32" ? "simulated console SIGINT cleans the invocation before exit" : "group SIGINT and wrapper SIGTERM wait for Next and clean the invocation before exit");
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}

await Promise.all([runCleanAndStale(), runErrorsAndCancellation()]);
