#!/usr/bin/env node
// The dashboard end-to-end suite (docs/dashboard.md, "End-to-end suite"). It builds the control plane
// into .next-e2e, generates three disposable workspaces (two full, one empty), serves each on an
// ephemeral loopback port (never 38472-38475, scheduler and MCP off, no browser opened), and runs the
// specs in e2e/specs with Node's test runner in headless Chrome or Edge, each flow at 390x844 (touch)
// and 1440x900.
//
//   node apps/control-plane/e2e/run.mjs [--skip-build] [--only <substr>] [--serve-only] [--keep]
//     [--out <dir>] [--browser <exe>] [--concurrency <n>]
//   pnpm --filter @dodd/control-plane e2e [-- --skip-build --only system]
//
// --skip-build   reuse .next-e2e from an earlier run (it is kept after a run for that)
// --only <s>     only the spec files whose name contains <s>
// --serve-only   build, generate and serve, print the three addresses, wait for Ctrl-C (to explore)
// --examples     with --serve-only, seed both queues and a sample project app for screenshots
// --keep         keep the workspaces and all output (a failing run always keeps its screenshots)
// Exit code: the test runner's. Known failures (e2e/known-bugs.json) pass; one that starts passing fails.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildDashboard, dashboardEnv, startDashboard } from "../../../ops/scripts/lib/dashboard-harness.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const DIST = ".next-e2e";
// A deliberately long folder name: the pack page shows its checkout folder, and a short path would
// never expose clipping (B05).
const LONG = "e2e-workspace-with-a-deliberately-long-folder-name-for-path-wrapping";

const { values } = parseArgs({
  options: {
    "skip-build": { type: "boolean", default: false }, only: { type: "string" }, "serve-only": { type: "boolean", default: false },
    examples: { type: "boolean", default: false },
    keep: { type: "boolean", default: false }, out: { type: "string" }, browser: { type: "string" },
    // Spec files at once: three on a laptop, two on a small runner (each file drives its own Chrome).
    concurrency: { type: "string", default: String(Math.min(3, Math.max(2, os.cpus().length - 1))) },
  },
});

const specs = fs.readdirSync(path.join(HERE, "specs")).filter((f) => f.endsWith(".spec.mjs") && (!values.only || f.includes(values.only))).sort();
if (!specs.length) {
  console.error(`e2e: no spec file matches "${values.only}"`);
  process.exit(2);
}
const root = path.join(fs.realpathSync.native(os.tmpdir()), "dodd-e2e");
if (values.examples && !values["serve-only"]) throw new Error("--examples requires --serve-only");
fs.mkdirSync(root, { recursive: true });
if (fs.lstatSync(root).isSymbolicLink() || fs.realpathSync.native(root) !== root) throw new Error("refusing a redirected e2e root");
// A run that was killed hard (a cancelled CI job, a closed terminal) leaves its folder: remove the ones whose process is gone.
for (const d of values.examples ? [] : fs.readdirSync(root)) {
  const pid = /^\d{14}-(\d+)$/.exec(d)?.[1];
  if (!pid) continue;
  try { process.kill(Number(pid), 0); } catch (e) { if (e.code === "ESRCH") fs.rmSync(path.join(root, d), { recursive: true, force: true, maxRetries: 3 }); }
}
const runDir = path.join(root, new Date().toISOString().replace(/\D/g, "").slice(0, 14) + "-" + process.pid);
fs.mkdirSync(runDir); // Never adopt another run's data, even after PID reuse.
const out = values.out ? path.resolve(values.out) : path.join(runDir, "out");
fs.mkdirSync(out, { recursive: true });

const tsconfig = path.join(APP, "tsconfig.json");
const tsconfigBefore = fs.readFileSync(tsconfig);
const servers = [];
let cleaned = false;
const cleanup = (ok) => {
  if (cleaned) return;
  cleaned = true;
  for (const s of servers) s.stop();
  fs.writeFileSync(tsconfig, tsconfigBefore); // `next build` rewrites it
  if (values.keep) return console.log(`e2e: kept ${runDir}`);
  for (const d of fs.existsSync(runDir) ? fs.readdirSync(runDir) : []) {
    if (path.join(runDir, d) !== out) fs.rmSync(path.join(runDir, d), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  // A green run leaves nothing behind (unless --out named a folder: that is the caller's). A failing run keeps its screenshots and server logs.
  if (ok && !values.out) fs.rmSync(runDir, { recursive: true, force: true });
  else if (fs.existsSync(out) && path.dirname(out) === runDir) console.log(`e2e: screenshots and server logs are in ${out}`);
  if (fs.existsSync(runDir) && !fs.readdirSync(runDir).length) fs.rmdirSync(runDir); // --out kept elsewhere: nothing is left here
};
for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143]]) process.on(sig, () => { cleanup(false); process.exit(code); });

/** Generate a workspace with e2e/fixtures/e2e-workspace.ts; resolves to the env its server needs. */
const generate = (kind, name) => new Promise((resolve, reject) => {
  const ws = path.join(runDir, name, LONG);
  fs.mkdirSync(path.dirname(ws));
  const env = dashboardEnv({});
  delete env.DODD_HOME;
  const child = spawn(process.execPath, ["--import", "tsx", path.join(HERE, "fixtures", "e2e-workspace.ts"), kind, ws], { cwd: APP, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  child.on("exit", (code) => {
    if (code !== 0) return reject(new Error(`fixture ${name} failed:\n${stderr.slice(-2000)}`));
    const info = JSON.parse(stdout.trim().split("\n").pop());
    const homes = path.join(runDir, name, "homes");
    // The empty workspace has no sessions homes of its own; the real ones must stay out of the page.
    const env2 = info.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: info.CLAUDE_CONFIG_DIR, CODEX_HOME: info.CODEX_HOME } : { CLAUDE_CONFIG_DIR: path.join(homes, "claude"), CODEX_HOME: path.join(homes, "codex") };
    const agy = path.join(runDir, name, "agy-home");
    resolve({ ws, extra: { ...env2, AGY_HOME: agy, ANTIGRAVITY_HOME: agy, DODD_WIDGET: "0" } });
  });
});

try {
  if (values["skip-build"] && !fs.existsSync(path.join(APP, DIST, "BUILD_ID"))) throw new Error(`--skip-build needs an earlier build: ${DIST} has none`);
  console.log("e2e: generating workspaces");
  const defs = [[values.examples ? "examples" : "full", "ro", "read-only specs"], ["full", "rw", "write specs"], ["empty", "empty", "the empty workspace"]];
  // Finish the examples before starting the other generators. A seed failure
  // must stop the run before another child can race cleanup.
  const made = [];
  if (values.examples) {
    for (const [kind, name] of defs) made.push(await generate(kind, name));
  } else {
    made.push(...await Promise.all(defs.map(([kind, name]) => generate(kind, name))));
  }
  if (!values["skip-build"]) {
    // Built against the empty workspace, never a live one (the caller's DODD_HOME is dropped).
    console.log(`e2e: building into ${DIST}`);
    buildDashboard({ app: APP, env: dashboardEnv({ home: made[2].ws, dist: DIST }) });
  }
  const bases = {};
  for (const [i, [, name]] of defs.entries()) {
    for (const d of Object.values(made[i].extra).filter((v) => v !== "0")) fs.mkdirSync(d, { recursive: true });
    const s = await startDashboard({ app: APP, env: dashboardEnv({ home: made[i].ws, dist: DIST, extra: made[i].extra }), logFile: path.join(out, `server-${name}.log`) });
    servers.push(s);
    bases[name] = s.base;
  }
  console.log(`e2e: serving ro ${bases.ro}, rw ${bases.rw}, empty ${bases.empty}`);
  if (values["serve-only"]) {
    console.log("e2e: workspaces " + JSON.stringify(Object.fromEntries(defs.map(([, name], i) => [name, made[i].ws]))));
    console.log("e2e: --serve-only: Ctrl-C stops the servers and removes the workspaces");
    await new Promise(() => {});
  }
  // E2E_RW_WS: the write workspace, for a spec that must shape state no page can (a restore request).
  const env = { ...process.env, E2E_RO: bases.ro, E2E_RW: bases.rw, E2E_EMPTY: bases.empty, E2E_RW_WS: made[1].ws, E2E_OUT: out };
  if (values.browser) env.E2E_BROWSER = values.browser;
  const files = specs.map((f) => path.join("e2e", "specs", f));
  // Async, not spawnSync: the servers' output pipes need the event loop to drain.
  const status = await new Promise((resolve) => spawn(process.execPath, ["--test", `--test-concurrency=${values.concurrency}`, ...files], { cwd: APP, env, stdio: "inherit", windowsHide: true }).on("exit", (c) => resolve(c ?? 1)));
  cleanup(status === 0);
  process.exit(status);
} catch (e) {
  console.error(`e2e: ${e.message}`);
  cleanup(false);
  process.exit(1);
}
