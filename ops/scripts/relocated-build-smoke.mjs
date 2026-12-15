#!/usr/bin/env node
// Relocated-build smoke: a dashboard built in one folder must run from another
// (release artifacts are built on a CI runner and served from the user's folder).
//
// 1. Build the dashboard here (or, with --reuse-build, take this checkout's .next).
// 2. Bundle check: no file in <dist>/server may contain this checkout's folder as a
//    file:// URL, the form webpack gives `import.meta.url` (apps/control-plane/
//    runtime-import-meta.mjs replaces it). CI fails on any hit.
// 3. Copy the core to a temp folder (no .git; node_modules linked back to this
//    checkout's install), MOVE the build there, so this checkout has none, and give
//    the copy its own package.json version.
// 4. Serve the copy with `next start` on a free loopback port and check /api/health:
//    buildId is the moved build's (null would mean it reads this checkout's empty dist
//    folder) and the version is the copy's (core files read through ROOT). Every page
//    route core-only-smoke checks must answer 200 (the lessons, view-kit and jobs lookups
//    run there), and the server log must not name this checkout.
// Afterwards the build goes back (--reuse-build) or is deleted, and the copy is removed.
//
//   node ops/scripts/relocated-build-smoke.mjs [--core <checkout>] [--reuse-build] [--keep]
//
// Scheduler and MCP daemon off, DODD_NO_BROWSER=1, never ports 38472-38475.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { pageRoutes, residueWorkspace } from "./core-only-smoke.mjs";

const { values } = parseArgs({ options: { core: { type: "string" }, keep: { type: "boolean", default: false }, "reuse-build": { type: "boolean", default: false } } });
const CORE = fs.realpathSync.native(path.resolve(values.core ?? fileURLToPath(new URL("../../", import.meta.url))));
const APP_REL = path.join("apps", "control-plane");
const APP = path.join(CORE, APP_REL);
const REUSE = values["reuse-build"] && fs.existsSync(path.join(APP, ".next", "BUILD_ID"));
const DIST = REUSE ? ".next" : ".next-relocated";
const RESERVED = new Set([38472, 38473, 38474, 38475]);
/** A plain X.Y.Z (coreVersion accepts no suffix) that no real release uses. */
const COPY_VERSION = "0.0.4242";
const SKIP_DIRS = new Set([".git", "node_modules", ".turbo"]);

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

/** The file:// URLs webpack would inline for modules under `root` (as given and through symlinks). */
export function buildFolderUrls(root) {
  const forms = new Set([root, fs.realpathSync.native(root)]);
  return [...forms].map((r) => pathToFileURL(r).href.replace(/\/?$/, "/"));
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

function move(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code !== "EXDEV") throw e;
    fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const tryOne = () => {
      const srv = net.createServer();
      srv.once("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        const { port } = srv.address();
        srv.close(() => (RESERVED.has(port) ? tryOne() : resolve(port)));
      });
    };
    tryOne();
  });
}

async function main() {
  const failures = [];
  const env = {
    ...process.env, DODD_DIST_DIR: DIST, DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0", DODD_NO_BROWSER: "1",
    DODD_SKIP_BUILD_TYPECHECK: "1", NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production",
  };
  // Nothing may tell the copy where the build folder was.
  for (const k of ["DODD_CORE", "DODD_CORE_ROOT", "DODD_HOME", "DODD_WORKSPACE_ROOT", "PORT"]) delete env[k];
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-relocated-")));
  const copy = path.join(tmp, "core");
  const ws = path.join(tmp, "workspace");
  const tsconfig = path.join(APP, "tsconfig.json");
  const tsconfigBefore = fs.readFileSync(tsconfig);
  let server = null;
  let moved = false;
  try {
    if (REUSE) console.log(`relocated: reusing ${DIST} (core ${CORE})`);
    else {
      console.log(`relocated: building into ${DIST} (core ${CORE})`);
      const nextBin = path.join(APP, "node_modules", "next", "dist", "bin", "next");
      const built = spawnSync(process.execPath, [nextBin, "build"], { cwd: APP, env, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 });
      if (built.error || built.status !== 0) throw new Error(`next build failed:\n${((built.stdout ?? "") + (built.stderr ?? "")).slice(-3000)}`);
    }

    const urls = buildFolderUrls(CORE);
    const hits = filesNaming(path.join(APP, DIST, "server"), urls);
    const total = hits.reduce((n, h) => n + h.count, 0);
    if (hits.length) failures.push(`the server bundle names the build folder as a file:// URL ${total} time(s): ${hits.slice(0, 8).map((h) => `${h.file} (${h.count})`).join(", ")}`);
    console.log(`${hits.length ? "FAIL" : "ok  "} bundle: ${total} build-folder file:// URL(s) in ${DIST}/server`);

    copyCore(CORE, copy);
    const pkgFile = path.join(copy, "package.json");
    fs.writeFileSync(pkgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(pkgFile, "utf8")), version: COPY_VERSION }, null, 2));
    const copyApp = path.join(copy, APP_REL);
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
      await new Promise((r) => setTimeout(r, 200));
    }
    const web = health?.roles?.web ?? {};
    const checks = [
      [`health buildId is the moved build's (${buildId})`, health?.buildId === buildId && web.buildId === buildId, `buildId ${health?.buildId}, web ${web.buildId}`],
      [`health version is the copy's (${COPY_VERSION}), read through ROOT`, web.version === COPY_VERSION, `version ${web.version}`],
      ["health dev is false", web.dev === false, `dev ${web.dev}`],
    ];
    const bad = [];
    for (const route of [...pageRoutes(path.join(copyApp, "app")), "/api/brief", "/api/lessons", "/api/jobs"]) {
      const status = await fetch(base + route, { signal: AbortSignal.timeout(60_000) }).then((r) => r.status, (e) => String(e));
      if (status !== 200) bad.push(`${route} ${status}`);
    }
    checks.push(["every page route, /api/brief, /api/lessons and /api/jobs answer 200", bad.length === 0, bad.join(", ")]);
    const named = [CORE, CORE.replace(/\\/g, "/"), ...urls].filter((n) => log.includes(n));
    checks.push(["server log does not name the build folder", named.length === 0, "the log names it"]);
    for (const [name, ok, detail] of checks) {
      console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${detail}`}`);
      if (!ok) failures.push(`${name}: ${detail}`);
    }
  } finally {
    if (server) {
      server.kill();
      if (process.platform === "win32" && server.pid) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      await new Promise((r) => setTimeout(r, 500));
    }
    const builtDist = path.join(copy, APP_REL, DIST);
    if (moved && REUSE) move(builtDist, path.join(APP, DIST));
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
  }
  if (failures.length) {
    for (const f of failures) console.error(`FAIL ${f}`);
    process.exit(1);
  }
  console.log("relocated: a build made here runs from another folder");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`relocated: ${e.message}`);
    process.exit(1);
  });
}
