#!/usr/bin/env node
// Relocated-build smoke: a dashboard built in one folder must run from another
// (release artifacts are built on a CI runner and served from the user's folder).
//
// 1. Build the dashboard here into .next-relocated, or with --reuse-build take this
//    checkout's .next (it must exist: CI builds it in the step before).
// 2. Bundle checks on <dist>/server, the guard for EVERY import.meta.url:
//    - no file may contain this checkout's folder as a file:// URL (the form webpack
//      gives `import.meta.url`; apps/control-plane/runtime-import-meta.mjs replaces it);
//    - every runtime-import-meta header sits at the very start of its file or right
//      after its #! line and directive prologue, so strict files stay strict.
// 3. Copy the core to a temp folder (no .git; node_modules linked back to this
//    checkout's install), MOVE the build there, so this checkout has none, give the
//    copy its own package.json version, and mark one job description in the copy.
// 4. Serve the copy with `next start` on a free loopback port. What fails if code
//    still reads this checkout instead of the copy:
//    - /api/health buildId must be the moved build's: DASHBOARD_DIR (lib/config.ts);
//    - its version must be the copy's: ROOT (lib/config.ts);
//    - /api/jobs must show the copy's marked description: the jobs service's own
//      import.meta.url (services/jobs repoRoot).
//    Every page route core-only-smoke checks must answer 200 and the server log must
//    not name this checkout, but those pass either way while this checkout still
//    exists; the other lookups are guarded by the file:// check in step 2.
// Afterwards (also on Ctrl+C or SIGTERM) the build goes back (--reuse-build) or is
// deleted, and the copy is removed.
//
//   node ops/scripts/relocated-build-smoke.mjs [--reuse-build] [--keep] [--core <checkout> --force]
//
// It refuses a --core other than its own checkout, and a --reuse-build whose .next is
// the build a live dashboard serves (it reads /api/health on 38472-38475, never binds
// them), unless --force. Scheduler and MCP daemon off, DODD_NO_BROWSER=1.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { BANNER_MARK, bannerOffset, directivePrologue } from "../../apps/control-plane/runtime-import-meta.mjs";
import { stepLeftOut } from "./lib/ci-skip.mjs";

const IS_MAIN = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
// Parsed only when run, so the checks below can be imported by a test.
const { values } = IS_MAIN
  ? parseArgs({ options: { core: { type: "string" }, keep: { type: "boolean", default: false }, "reuse-build": { type: "boolean", default: false }, force: { type: "boolean", default: false } } })
  : { values: {} };

const SELF = fs.realpathSync.native(fileURLToPath(new URL("../../", import.meta.url)));
const CORE = fs.realpathSync.native(path.resolve(values.core ?? SELF));
const APP_REL = path.join("apps", "control-plane");
const APP = path.join(CORE, APP_REL);
const REUSE = values["reuse-build"];
const DIST = REUSE ? ".next" : ".next-relocated";
const LIVE_PORTS = [38472, 38473, 38474, 38475];
/** A plain X.Y.Z (coreVersion accepts no suffix) that no real release uses. */
const COPY_VERSION = "0.0.4242";
const MARKED_JOB = path.join("modules", "dodd-improve", "jobs", "dodd-improve-weekly", "config.yaml");
const SKIP_DIRS = new Set([".git", "node_modules", ".turbo"]);
const HEADER_START = 'typeof __dirname=="string"';

/** Files under `dir` that contain any of `needles`, with the count per file. */
export function filesNaming(dir, needles) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|mjs|cjs|json)$/.test(e.name)) {
        const text = fs.readFileSync(p, "utf8");
        const count = needles.reduce((n, needle) => n + text.split(needle).length - 1, 0);
        if (count) out.push({ file: path.relative(dir, p), count });
      }
    }
  };
  walk(dir);
  return out;
}

/** The file:// URLs webpack would inline for modules under `root`: as given, through symlinks, either drive letter case. */
export function buildFolderUrls(root) {
  const urls = new Set();
  for (const r of new Set([root, fs.realpathSync.native(root)])) {
    const url = pathToFileURL(r).href.replace(/\/?$/, "/");
    urls.add(url);
    const drive = /^file:\/\/\/([A-Za-z]):/.exec(url);
    if (drive) for (const d of [drive[1].toLowerCase(), drive[1].toUpperCase()]) urls.add(`file:///${d}:${url.slice(10)}`);
  }
  return [...urls];
}

/**
 * Problems with the runtime-import-meta headers in the .js files under `dir`: one placed
 * anywhere but the very start or right after the #! line and directive prologue, or one
 * followed by a prologue with "use strict" in it (which then no longer is a directive).
 * Also returns the counts.
 */
export function headerProblems(dir) {
  const problems = [];
  let withHeader = 0;
  let strict = 0;
  const walk = (d) => {
    for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".js")) {
        const text = fs.readFileSync(p, "utf8");
        const mark = text.indexOf(BANNER_MARK);
        if (mark < 0) continue;
        withHeader++;
        const at = text.lastIndexOf(HEADER_START, mark);
        const prefix = text.slice(0, at).replace(/;$/, "");
        const end = text.indexOf("));\n", mark);
        const file = path.relative(dir, p);
        if (at < 0 || end < 0) problems.push(`${file}: header not recognised`);
        else if (prefix.trim() && bannerOffset(prefix) !== prefix.length) problems.push(`${file}: header after code, not at the start or after the directive prologue`);
        else if (directivePrologue(text, end + 4).dirs.includes("use strict")) problems.push(`${file}: header in front of "use strict", so the file is no longer strict`);
        else if (directivePrologue(prefix, prefix.startsWith("#!") ? prefix.indexOf("\n") + 1 : 0).dirs.includes("use strict")) strict++;
      }
    }
  };
  walk(dir);
  return { problems, withHeader, strict };
}

/**
 * Copies the core at `from` to `to` without .git, node_modules or dist folders, then
 * links node_modules: the root one to `from`'s install, and each package's links
 * retargeted into `to` when they point inside the core (workspace packages).
 */
export function copyCore(from, to) {
  const pkgModules = [];
  fs.cpSync(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => {
      const name = path.basename(src);
      if (name === "node_modules" && path.dirname(src) !== from) pkgModules.push(src);
      return !(SKIP_DIRS.has(name) || (name.startsWith(".next") && fs.lstatSync(src).isDirectory()));
    },
  });
  const dirLink = (target, at) => fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
  dirLink(path.join(from, "node_modules"), path.join(to, "node_modules"));
  const inside = (p, base) => p === base || p.startsWith(base + path.sep);
  for (const dir of pkgModules) {
    const dest = path.join(to, path.relative(from, dir));
    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.name.startsWith("@") && e.isDirectory() ? fs.readdirSync(path.join(dir, e.name)).map((n) => path.join(e.name, n)) : [e.name]);
    for (const name of entries) {
      if (name === ".bin") continue;
      const src = path.join(dir, name);
      let target = src;
      if (fs.lstatSync(src).isSymbolicLink()) target = path.resolve(path.dirname(src), fs.readlinkSync(src));
      if (inside(target, from) && !inside(target, path.join(from, "node_modules"))) target = path.join(to, path.relative(from, target));
      fs.mkdirSync(path.dirname(path.join(dest, name)), { recursive: true });
      dirLink(target, path.join(dest, name));
    }
  }
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Rename, retrying while Windows holds the folder (an indexer, an antivirus scan); copy across devices. */
export function move(from, to, { tries = 8, rename = fs.renameSync } = {}) {
  for (let i = 0; ; i++) {
    try {
      rename(from, to);
      return;
    } catch (e) {
      if (e.code === "EXDEV") {
        fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
        fs.rmSync(from, { recursive: true, force: true });
        return;
      }
      if (!["EPERM", "EACCES", "EBUSY"].includes(e.code) || i + 1 >= tries) throw e;
      sleepSync(Math.min(4000, 250 * 2 ** i));
    }
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const tryOne = () => {
      const srv = net.createServer();
      srv.once("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        const { port } = srv.address();
        srv.close(() => (LIVE_PORTS.includes(port) ? tryOne() : resolve(port)));
      });
    };
    tryOne();
  });
}

/** Live dashboards (read-only /api/health on the reserved ports) whose build id is `buildId`. */
async function servedBy(buildId) {
  const hits = await Promise.all(LIVE_PORTS.map((port) =>
    fetch(`http://127.0.0.1:${port}/api/health?scope=web`, { signal: AbortSignal.timeout(1500) })
      .then((r) => (r.ok ? r.json() : null))
      .then((h) => (h?.buildId === buildId ? port : null), () => null)));
  return hits.filter(Boolean);
}

function stopServer(server) {
  if (!server || server.exitCode !== null) return;
  // The tree first: `server.kill()` alone leaves Next's children running on Windows.
  if (process.platform === "win32" && server.pid) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  server.kill();
}

async function main() {
  // core-only-smoke parses process.argv when imported and knows none of our flags.
  process.argv.splice(2);
  const { pageRoutes, residueWorkspace } = await import("./core-only-smoke.mjs");
  if (CORE !== SELF && !values.force) throw new Error(`--core ${CORE} is not this script's checkout (${SELF}); it would move that checkout's build. Add --force to do it anyway.`);
  if (REUSE && !fs.existsSync(path.join(APP, DIST, "BUILD_ID"))) throw new Error(`--reuse-build: ${path.join(APP_REL, DIST)} has no BUILD_ID; build first (CI builds in the step before), or leave the flag off to build ${".next-relocated"}`);
  if (REUSE && !values.force) {
    const live = await servedBy(fs.readFileSync(path.join(APP, DIST, "BUILD_ID"), "utf8").trim());
    if (live.length) throw new Error(`${path.join(APP_REL, DIST)} is the build the dashboard on port ${live.join(", ")} serves; moving it would break that dashboard. Stop it, or add --force.`);
  }
  const failures = [];
  const env = {
    ...process.env, DODD_DIST_DIR: DIST, DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0", DODD_NO_BROWSER: "1",
    DODD_SKIP_BUILD_TYPECHECK: "1", NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production",
  };
  // Nothing may tell the copy where the build folder was.
  for (const k of ["DODD_CORE", "DODD_CORE_ROOT", "DODD_HOME", "DODD_WORKSPACE_ROOT", "PORT"]) delete env[k];
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-relocated-")));
  const copy = path.join(tmp, "core");
  const copyApp = path.join(copy, APP_REL);
  const ws = path.join(tmp, "workspace");
  const tsconfig = path.join(APP, "tsconfig.json");
  const tsconfigBefore = fs.readFileSync(tsconfig);
  let server = null;
  let moved = false;

  /** Puts the build back (or drops it) and removes the copy; safe to call twice. */
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    stopServer(server);
    if (moved && REUSE) {
      sleepSync(500); // let the stopped server release its files
      try {
        move(path.join(copyApp, DIST), path.join(APP, DIST));
      } catch (e) {
        // Keep the copy: it holds the build.
        throw new Error(`could not put the build back (${e.code ?? e.message}); it is still at ${path.join(copyApp, DIST)}: move it to ${path.join(APP, DIST)} by hand`);
      }
      console.log(`relocated: ${path.join(APP_REL, DIST)} is back in place`);
    }
    if (!REUSE) fs.writeFileSync(tsconfig, tsconfigBefore);
    if (values.keep) console.log(`relocated: kept ${tmp}`);
    else {
      // Links first, so the removal never follows them into this checkout's install.
      const unlinkAll = (dir) => {
        for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
          const p = path.join(dir, e.name);
          if (fs.lstatSync(p).isSymbolicLink()) fs.unlinkSync(p);
          else if (e.isDirectory()) unlinkAll(p);
        }
      };
      unlinkAll(copy);
      fs.rmSync(tmp, { recursive: true, force: true });
      if (!REUSE) fs.rmSync(path.join(APP, DIST), { recursive: true, force: true });
    }
  };
  const onSignal = (sig) => {
    console.error(`relocated: ${sig}, restoring`);
    try {
      cleanup();
    } catch (e) {
      console.error(`relocated: ${e.message}`);
    }
    process.exit(sig === "SIGTERM" ? 143 : 130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    if (REUSE) console.log(`relocated: reusing ${DIST} (core ${CORE})`);
    else {
      console.log(`relocated: building into ${DIST} (core ${CORE})`);
      const nextBin = path.join(APP, "node_modules", "next", "dist", "bin", "next");
      const built = spawnSync(process.execPath, [nextBin, "build"], { cwd: APP, env, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 });
      if (built.error || built.status !== 0) throw new Error(`next build failed:\n${((built.stdout ?? "") + (built.stderr ?? "")).slice(-3000)}`);
    }

    const serverDir = path.join(APP, DIST, "server");
    const urls = buildFolderUrls(CORE);
    const hits = filesNaming(serverDir, urls);
    const total = hits.reduce((n, h) => n + h.count, 0);
    if (hits.length) failures.push(`the server bundle names the build folder as a file:// URL ${total} time(s): ${hits.slice(0, 8).map((h) => `${h.file} (${h.count})`).join(", ")}`);
    console.log(`${hits.length ? "FAIL" : "ok  "} bundle: ${total} build-folder file:// URL(s) in ${DIST}/server`);
    const headers = headerProblems(serverDir);
    if (!headers.withHeader) headers.problems.push("no server file carries the runtime-import-meta header");
    failures.push(...headers.problems);
    console.log(`${headers.problems.length ? "FAIL" : "ok  "} headers: ${headers.withHeader} server files, ${headers.strict} of them strict with the header after "use strict"${headers.problems.length ? `: ${headers.problems.slice(0, 5).join("; ")}` : ""}`);

    copyCore(CORE, copy);
    const pkgFile = path.join(copy, "package.json");
    fs.writeFileSync(pkgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(pkgFile, "utf8")), version: COPY_VERSION }, null, 2));
    const marker = `relocated-marker-${path.basename(tmp)}`;
    const jobFile = path.join(copy, MARKED_JOB);
    const jobText = fs.readFileSync(jobFile, "utf8");
    const markedText = jobText.replace(/^description: >\r?\n(\s+)/m, (m, indent) => `${m}${marker} `);
    if (markedText === jobText) throw new Error(`could not mark the description in ${MARKED_JOB}`);
    fs.writeFileSync(jobFile, markedText);
    console.log(`relocated: copy at ${tmp}; moving ${path.join(APP_REL, DIST)} there (Ctrl+C puts it back)`);
    move(path.join(APP, DIST), path.join(copyApp, DIST));
    moved = true;
    const buildId = fs.readFileSync(path.join(copyApp, DIST, "BUILD_ID"), "utf8").trim();
    fs.mkdirSync(ws);
    residueWorkspace(ws);

    const port = await freePort();
    const nextBin = path.join(copyApp, "node_modules", "next", "dist", "bin", "next");
    server = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: copyApp, env: { ...env, DODD_HOME: ws }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let log = "";
    server.stdout.on("data", (d) => (log += d));
    server.stderr.on("data", (d) => (log += d));
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 120_000;
    let health = null;
    for (;;) {
      try {
        const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          health = await res.json();
          break;
        }
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`the moved dashboard did not start on ${port}:\n${log.slice(-2000)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const web = health?.roles?.web ?? {};
    const checks = [
      [`health buildId is the moved build's (${buildId}): DASHBOARD_DIR`, health?.buildId === buildId && web.buildId === buildId, `buildId ${health?.buildId}, web ${web.buildId}`],
      [`health version is the copy's (${COPY_VERSION}): ROOT`, web.version === COPY_VERSION, `version ${web.version}`],
      ["health dev is false", web.dev === false, `dev ${web.dev}`],
    ];
    const jobs = await fetch(`${base}/api/jobs`, { signal: AbortSignal.timeout(60_000) }).then((r) => r.json(), () => null);
    const rows = Array.isArray(jobs) ? jobs : Object.values(jobs ?? {}).flat();
    const row = rows.find((r) => r && (r.id === "dodd-improve-weekly" || r.name === "dodd-improve-weekly"));
    checks.push(["/api/jobs shows the copy's marked job description: the jobs service's repoRoot", String(row?.state?.description ?? "").includes(marker), `description ${JSON.stringify(row?.state?.description ?? null)?.slice(0, 80)}`]);
    const routes = [...pageRoutes(path.join(copyApp, "app")), "/api/brief", "/api/lessons"];
    const bad = [];
    let nextIdx = 0;
    await Promise.all(Array.from({ length: Math.min(6, routes.length) }, async () => {
      for (;;) {
        const i = nextIdx++;
        if (i >= routes.length) break;
        const route = routes[i];
        const status = await fetch(base + route, { signal: AbortSignal.timeout(60_000) }).then((r) => r.status, (e) => String(e));
        if (status !== 200) bad.push(`${route} ${status}`);
      }
    }));
    checks.push(["every page route, /api/brief and /api/lessons answer 200", bad.length === 0, bad.join(", ")]);
    const named = [CORE, CORE.replace(/\\/g, "/"), ...urls].filter((n) => log.includes(n));
    checks.push(["server log does not name the build folder", named.length === 0, "the log names it"]);
    for (const [name, ok, detail] of checks) {
      console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${detail}`}`);
      if (!ok) failures.push(`${name}: ${detail}`);
    }
  } finally {
    cleanup();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
  if (failures.length) {
    for (const f of failures) console.error(`FAIL ${f}`);
    process.exit(1);
  }
  console.log("relocated: a build made here runs from another folder");
}

if (IS_MAIN && !stepLeftOut("relocated-build-smoke")) {
  main().catch((e) => {
    console.error(`relocated: ${e.message}`);
    process.exit(1);
  });
}
