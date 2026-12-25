#!/usr/bin/env node
// The dashboard end-to-end suite (docs/dashboard/tests.md, "End-to-end suite"). It builds the control plane
// into .next-e2e, generates three disposable workspaces (two full, one empty), serves each on an
// ephemeral loopback port (never 38472-38475, scheduler and MCP off, no browser opened), and runs the
// specs in e2e/specs with Node's test runner in headless Chrome or Edge, each flow at 390x844 (touch)
// and 1440x900.
//
//   node apps/control-plane/e2e/run.mjs [--skip-build] [--only <names>] [--shard <part>/<parts>] [--list]
//     [--serve-only] [--keep] [--out <dir>] [--browser <exe>] [--concurrency <n>]
//   pnpm --filter @dodd/control-plane e2e [--skip-build --only system]
//
// --skip-build   reuse .next-e2e from an earlier run (it is kept after a run for that)
// --only <s>     only the spec files whose name contains <s>, or one of several with commas between them (system,ui-rows)
// --shard 2/4    one of several parts of those files, filled by their known durations (lib/shard.mjs); CI runs the six parts side by side,
//                in a pull request only as many as the specs near the change are worth. A long file is then in pieces (lib/pieces.mjs):
//                "38-review-list.spec.mjs#2/7" is the second of seven. Without --shard every file runs whole
// --list         print the spec files (and pieces) this call would run, and stop
// --serve-only   build, generate and serve, print the three addresses, wait for Ctrl-C (to explore)
// --examples     with --serve-only, seed both queues and a sample project app for screenshots
// --keep         keep the workspaces and all output (a failing run always keeps its screenshots)
// In the merge queue up to three failed spec files run once more (lib/second-try.mjs).
// Exit code: the test runner's. Known failures (e2e/known-bugs.json) pass; one that starts passing fails.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chosenSpecs } from "./lib/chosen.mjs";
import { secondTry, tryAgain } from "./lib/second-try.mjs";
import { pieceOf } from "./lib/shard.mjs";
import { buildDashboardAsync, dashboardEnv, launchBrowserServer, startDashboard } from "../../../ops/scripts/lib/dashboard-harness.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const DIST = ".next-e2e";
// A deliberately long folder name: the pack page shows its checkout folder, and a short path would
// never expose clipping (B05).
const LONG = "e2e-workspace-with-a-deliberately-long-folder-name-for-path-wrapping";

const { values } = parseArgs({
  options: {
    "skip-build": { type: "boolean", default: false }, only: { type: "string", multiple: true }, shard: { type: "string" }, list: { type: "boolean", default: false }, "serve-only": { type: "boolean", default: false },
    examples: { type: "boolean", default: false },
    keep: { type: "boolean", default: false }, out: { type: "string" }, browser: { type: "string" },
    // Spec files at once: up to six on a laptop with pooled servers and browsers, fewer on small runners.
    concurrency: { type: "string", default: String(Math.min(6, Math.max(2, os.cpus().length - 1))) },
  },
});

// The fixtures write dates and the pages count days from them later, so a run that crossed midnight was red (12-inbound, 36-overview).
// The whole run (fixtures, servers, browsers) is therefore put where no day begins for hours and the date is still that of UTC. Not on
// Windows: the browser there takes the computer's zone, whatever TZ says. A spec that gives its server or its page a zone of its own keeps
// that one, and there a day can begin during the run.
if (process.platform !== "win32" && !process.env.TZ) {
  const hour = new Date().getUTCHours();
  process.env.TZ = hour >= 20 ? "Etc/GMT+6" : hour < 4 ? "Etc/GMT-6" : "UTC"; // Etc/GMT+6 is six hours behind UTC
}

// Longest specs first (LPT) so the heaviest suites start at t=0 instead of sitting at the tail.
let specs;
try {
  specs = chosenSpecs({ only: values.only?.join(","), part: values.shard });
} catch (e) {
  console.error(`e2e: ${e.message}`);
  process.exit(2);
}
if (values.list) {
  console.log(specs.join("\n"));
  process.exit(0);
}
if (!specs.length) {
  console.log("e2e: nothing to do in this part");
  process.exit(0);
}
// Loaded only here: a part without work, and --list, need no install.
const { default: playwright } = await import("playwright-core");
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
let browserServers = [];
let cleaned = false;
const cleanup = (ok) => {
  if (cleaned) return;
  cleaned = true;
  for (const bs of browserServers) {
    try { bs.process()?.kill(); } catch { /* already gone */ }
  }
  browserServers = [];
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
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  child.on("close", (code) => {
    if (code !== 0) return reject(new Error(`fixture ${name} failed:\n${stderr.slice(-2000)}`));
    const info = JSON.parse(stdout.trim().split("\n").pop());
    const homes = path.join(runDir, name, "homes");
    // The empty workspace has no sessions homes of its own; the real ones must stay out of the page.
    const env2 = info.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: info.CLAUDE_CONFIG_DIR, CODEX_HOME: info.CODEX_HOME } : { CLAUDE_CONFIG_DIR: path.join(homes, "claude"), CODEX_HOME: path.join(homes, "codex") };
    const agy = path.join(runDir, name, "agy-home");
    resolve({ ws, extra: { ...env2, AGY_HOME: agy, ANTIGRAVITY_HOME: agy, DODD_WIDGET: "0" } });
  });
});

// What the time before the first spec goes into: printed in one line, "e2e: ready after 78 s (first workspace 5 s, …)".
const started = Date.now();
const spent = [];
const seconds = (from) => `${Math.round((Date.now() - from) / 1000)} s`;
const timed = async (name, work) => {
  const from = Date.now();
  const result = await work;
  spent.push(`${name} ${seconds(from)}`);
  return result;
};

try {
  if (values["skip-build"] && !fs.existsSync(path.join(APP, DIST, "BUILD_ID"))) throw new Error(`--skip-build needs an earlier build: ${DIST} has none`);
  console.log("e2e: generating workspaces");
  const defs = [[values.examples ? "examples" : "full", "ro", "read-only specs"], ["full", "rw", "write specs"], ["empty", "empty", "the empty workspace"]];
  const usePools = !values["serve-only"] && !values.examples && specs.length > 1;
  // Finish the examples before starting the other generators. A seed failure
  // must stop the run before another child can race cleanup.
  const made = [];
  let rw2 = null;
  if (values.examples) {
    for (const [kind, name] of defs) made.push(await generate(kind, name));
    if (!values["skip-build"]) {
      console.log(`e2e: building into ${DIST}`);
      await buildDashboardAsync({ app: APP, env: dashboardEnv({ home: made[2].ws, dist: DIST, extra: { DODD_SKIP_BUILD_TYPECHECK: "1", DODD_EXAMPLE_PAGES: "1" } }) });
    }
  } else if (!values["skip-build"]) {
    // Generate the empty workspace first (fast), then build against it while ro, rw (and rw2) generate in parallel.
    const emptyWs = await timed("first workspace", generate("empty", "empty"));
    console.log(`e2e: building into ${DIST}`);
    const [[roWs, rwWs, rw2Ws]] = await Promise.all([
      timed("other workspaces", Promise.all([generate("full", "ro"), generate("full", "rw"), usePools ? generate("full", "rw2") : null])),
      timed("build", buildDashboardAsync({ app: APP, env: dashboardEnv({ home: emptyWs.ws, dist: DIST, extra: { DODD_SKIP_BUILD_TYPECHECK: "1", DODD_EXAMPLE_PAGES: "1" } }) })),
    ]);
    made.push(roWs, rwWs, emptyWs);
    rw2 = rw2Ws;
  } else {
    const all = await Promise.all([
      ...defs.map(([kind, name]) => generate(kind, name)),
      ...(usePools ? [generate("full", "rw2")] : []),
    ]);
    made.push(...all.slice(0, 3));
    rw2 = all[3] ?? null;
  }
  const bases = {};
  for (const m of [...made, ...(rw2 ? [rw2] : [])]) {
    for (const d of Object.values(m.extra).filter((v) => v !== "0")) fs.mkdirSync(d, { recursive: true });
  }
  const serverSpecs = defs.map(([, name], i) => ({ name, m: made[i] }));
  if (usePools) {
    serverSpecs.push({ name: "ro2", m: made[0] });
    if (Number(values.concurrency) >= 6) serverSpecs.push({ name: "ro3", m: made[0] });
    if (rw2) serverSpecs.push({ name: "rw2", m: rw2 });
  }
  const bootServers = Promise.all(serverSpecs.map(async ({ name, m }) => {
    const s = await startDashboard({ app: APP, env: dashboardEnv({ home: m.ws, dist: DIST, extra: m.extra }), logFile: path.join(out, `server-${name}.log`) });
    servers.push(s);
    bases[name] = s.base;
  }));
  const browserCount = values["serve-only"] ? 0 : (usePools && Number(values.concurrency) >= 6 ? 3 : usePools && Number(values.concurrency) >= 4 ? 2 : 1);
  const bootBrowsers = Promise.all(Array.from({ length: browserCount }, () => launchBrowserServer(playwright, values.browser)));
  [, browserServers] = await timed("servers and browsers", Promise.all([bootServers, bootBrowsers]));
  console.log(`e2e: ready after ${seconds(started)} (${spent.join(", ")})`);
  console.log(`e2e: serving ro ${bases.ro}, rw ${bases.rw}, empty ${bases.empty}`);
  if (values["serve-only"]) {
    console.log("e2e: workspaces " + JSON.stringify(Object.fromEntries(defs.map(([, name], i) => [name, made[i].ws]))));
    console.log("e2e: --serve-only: Ctrl-C stops the servers and removes the workspaces");
    await new Promise(() => {});
  }
  // E2E_RW_WS and E2E_EMPTY_WS: those workspaces, for a spec that must shape state no page can (a restore request, a skill).
  const env = { ...process.env, E2E_RO: bases.ro, E2E_RW: bases.rw, E2E_EMPTY: bases.empty, E2E_RW_WS: made[1].ws, E2E_EMPTY_WS: made[2].ws, E2E_OUT: out };
  const roPool = [bases.ro, bases.ro2, bases.ro3].filter(Boolean);
  if (roPool.length > 1) env.E2E_RO_POOL = JSON.stringify(roPool);
  if (bases.rw2) env.E2E_RW_ALT = bases.rw2;
  if (values.browser) env.E2E_BROWSER = values.browser;
  if (browserServers.length) {
    env.E2E_BROWSER_WS = browserServers[0].wsEndpoint();
    env.E2E_BROWSER_WS_POOL = JSON.stringify(browserServers.map((b) => b.wsEndpoint()));
  }
  const files = specs.map((name) => path.join("e2e", "specs", pieceOf(name).file));
  // Run files in LPT order through a bounded pool (`node --test ...files` sorts alphabetically and leaves
  // the slowest specs at the tail). Aggregate counts and print each spec's output cleanly as it finishes.
  const workers = Math.min(Math.max(1, Number(values.concurrency) || 1), files.length);
  const testStart = Date.now();
  let nextIdx = 0;
  let status = 0;
  let totalTests = 0;
  let totalPass = 0;
  let totalFail = 0;
  const failed = [];
  const runFile = async (i) => {
    const file = files[i];
    const { piece } = pieceOf(specs[i]);
    const specEnv = { ...env, ...(piece ? { E2E_PIECE: piece } : {}) };
    if (browserServers.length) {
      const endpoint = browserServers[i % browserServers.length].wsEndpoint();
      Object.assign(specEnv, { E2E_BROWSER_WS: endpoint, E2E_BROWSER_WS_POOL: JSON.stringify([endpoint]) });
    }
    const fileStart = Date.now();
    const res = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--test", file], { cwd: APP, env: specEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      let outText = "";
      let errText = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d) => { outText += d; });
      child.stderr.on("data", (d) => { errText += d; });
      child.on("close", (c) => resolve({ code: c ?? 1, outText, errText }));
    });
    if (res.outText) process.stdout.write(res.outText);
    if (res.errText) process.stderr.write(res.errText);
    console.log(`e2e: ${specs[i]} took ${Math.round((Date.now() - fileStart) / 1000)} s`);
    return res;
  };
  await Promise.all(Array.from({ length: workers }, async () => {
    for (;;) {
      const i = nextIdx++;
      if (i >= files.length) break;
      const res = await runFile(i);
      if (res.code !== 0) { status = res.code; failed.push(i); }
      const mTests = /tests (\d+)/.exec(res.outText);
      const mPass = /pass (\d+)/.exec(res.outText);
      const mFail = /fail (\d+)/.exec(res.outText);
      if (mTests) totalTests += Number(mTests[1]);
      if (mPass) totalPass += Number(mPass[1]);
      if (mFail) totalFail += Number(mFail[1]);
    }
  }));
  const again = secondTry(failed);
  if (again.length) status = await tryAgain(again, runFile, (i) => specs[i]);
  const elapsedMs = Date.now() - testStart;
  console.log(`ℹ tests ${totalTests}\nℹ pass ${totalPass}\nℹ fail ${totalFail}\nℹ duration_ms ${elapsedMs.toFixed(1)}`);
  await Promise.all(browserServers.map((b) => b.close().catch(() => {})));
  browserServers = [];
  cleanup(status === 0);
  process.exit(status);
} catch (e) {
  console.error(`e2e: ${e.message}`);
  cleanup(false);
  process.exit(1);
}
