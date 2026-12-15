#!/usr/bin/env node
// Core-only smoke (v0.50 package 4.2): the production dashboard, with no pack
// installed, against a workspace that still holds the residue of the old core
// worktree tool (profiles/, .dodd/cache/wt-scan.json, worktree records, tasks
// with worktree and branch fields). Every page route found under app/ (dynamic
// segments left out), and /api/brief, must answer 200 with no worktree row,
// chip, rail entry or line, and no error page (contract-worktrees.md rule 6).
// Beyond the wording: no page may show a branch only the old scan cache names,
// and the built server code must not read wt-scan.json at all. CI runs it as
// its own step (ci.yml, checks-dashboard) with a timeout; the build and the
// server start each have their own deadline here too.
//
//   node ops/scripts/core-only-smoke.mjs [--core <checkout>] [--keep]
//
// It builds into its own dist folder (DODD_DIST_DIR, never .next), serves it on a
// free loopback port (never 38472 or 38473), with the scheduler and the MCP daemon
// off and DODD_NO_BROWSER=1, and removes the build and the workspace afterwards.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { core: { type: "string" }, keep: { type: "boolean", default: false }, "reuse-build": { type: "boolean", default: false } } });
const CORE = path.resolve(values.core ?? fileURLToPath(new URL("../../", import.meta.url)));
const APP = path.join(CORE, "apps", "control-plane");
const REUSE_DIST = values["reuse-build"] && fs.existsSync(path.join(APP, ".next", "BUILD_ID"));
const DIST = REUSE_DIST ? ".next" : ".next-core-only";
const RESERVED = new Set([38472, 38473]);
const BUILD_TIMEOUT_MS = 15 * 60_000;
/** Branches only the old scan cache names: a page that shows one rendered that cache, whatever its wording. */
export const SCAN_ONLY_BRANCHES = ["feat/scan-residue-a", "feat/scan-residue-b", "feat/scan-residue-dirty"];

/** What a core-only page must not show: worktree rows, chips, the rail entry, the brief line, error pages. */
export const BANNED = [
  { re: /worktrees? (is|are) merged and safe to remove/i, why: "the old Today cleanup row (wt-scan.json)" },
  { re: /Worktrees: \d+ need/i, why: "the old brief worktree line" },
  { re: /wt_(list|status|attention|create|cleanup)/, why: "an old wt_* MCP tool" },
  { re: /\/packs\/worktree-monitoring/, why: "a Worktrees pack page or rail entry" },
  { re: /Application error|Internal Server Error|Unhandled Runtime Error/i, why: "an error page" },
];

export function pageRoutes(appDir) {
  const out = [];
  const walk = (dir, route) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) {
        if (e.name === "page.tsx") out.push(route || "/");
        continue;
      }
      if (e.name === "api" || e.name.startsWith("[") || e.name.startsWith("_")) continue;
      // A route group "(x)" adds no path segment.
      walk(path.join(dir, e.name), e.name.startsWith("(") ? route : `${route}/${e.name}`);
    }
  };
  walk(appDir, "");
  return out.sort();
}

/** A workspace with the residue of the core's old `dodd wt`, and no pack. */
export function residueWorkspace(root) {
  const put = (rel, text) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  put("dodd.config.yaml", "moduleRoots: []\nidentity:\n  name: Smoke Owner\n");
  for (const d of ["content/missions", "content/inbox", "content/meta", "content/vault/lessons"]) fs.mkdirSync(path.join(root, d), { recursive: true });
  put("profiles/_defaults.yaml", `wtRoot: ${JSON.stringify(path.join(root, "wt").replace(/\\/g, "/"))}\n`);
  put("profiles/AA.yaml", "repos:\n  - name: app\n    base: /nowhere/app\n    remote: owner/app\n");
  const wt = path.join(root, "wt", "app", "one").replace(/\\/g, "/");
  put("content/tasks/T-0001-residue.md", `---\nid: T-0001\ntitle: A task worked in a worktree\nstatus: todo\nowner: me\ncreated: 2026-12-01T10:00:00.000Z\nupdated: 2026-12-01T10:00:00.000Z\nrepo: owner/app\nbranch: feat/one\nworktree: ${wt}\n---\n`);
  put(".dodd/worktrees.jsonl", `${JSON.stringify({ path: wt, repo: "app", branch: "feat/one", created: "2026-12-01T10:00:00.000Z", task: "T-0001" })}\n`);
  put(".dodd/cache/wt-scan.json", JSON.stringify({ at: new Date().toISOString(), withPr: true, entries: SCAN_ONLY_BRANCHES.map((branch, i) => ({ kind: "wt", exists: true, isProtected: false, mergedIntoBase: true, dirty: branch.endsWith("dirty") ? 2 : 0, unpushed: 0, branch, repo: "app", path: `${wt}-${i}` })) }));
}

/** Files under `dir` whose text contains `needle` (the built server bundle). */
function codeNaming(dir, needle) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|mjs|cjs)$/.test(e.name) && fs.readFileSync(p, "utf8").includes(needle)) out.push(path.relative(dir, p));
    }
  };
  walk(dir);
  return out;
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
  const ws = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-core-only-")));
  residueWorkspace(ws);
  const env = {
    ...process.env, DODD_HOME: ws, DODD_DIST_DIR: DIST, DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0", DODD_NO_BROWSER: "1",
    DODD_SKIP_BUILD_TYPECHECK: "1", NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production",
  };
  const nextBin = path.join(APP, "node_modules", "next", "dist", "bin", "next");
  let server = null;
  const failures = [];
  // next build adds its dist folder's types to tsconfig.json; the checkout gets its own file back.
  const tsconfig = path.join(APP, "tsconfig.json");
  const tsconfigBefore = fs.readFileSync(tsconfig);
  try {
    if (REUSE_DIST) {
      console.log(`core-only: reusing existing ${DIST} build (core ${CORE})`);
    } else {
      console.log(`core-only: building into ${DIST} (core ${CORE})`);
      const built = spawnSync(process.execPath, [nextBin, "build"], { cwd: APP, env, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: BUILD_TIMEOUT_MS });
      if (built.error || built.status !== 0) throw new Error(`next build failed${built.error ? ` (${built.error.message})` : ""}:\n${((built.stdout ?? "") + (built.stderr ?? "")).slice(-3000)}`);
    }
    // Whatever a Today row would say: the built server code must not read the old scan cache.
    const readers = codeNaming(path.join(APP, DIST, "server"), "wt-scan.json");
    if (readers.length) failures.push(`the built server code still names wt-scan.json: ${readers.slice(0, 5).join(", ")}`);
    const port = await freePort();
    server = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: APP, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let log = "";
    server.stdout.on("data", (d) => (log += d));
    server.stderr.on("data", (d) => (log += d));
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 120_000;
    for (;;) {
      try {
        if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) })).ok) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`the dashboard did not start on ${port}:\n${log.slice(-2000)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const routes = [...pageRoutes(path.join(APP, "app")), "/api/brief"];
    const routeResults = new Array(routes.length);
    let nextIdx = 0;
    await Promise.all(Array.from({ length: Math.min(6, routes.length) }, async () => {
      for (;;) {
        const i = nextIdx++;
        if (i >= routes.length) break;
        const route = routes[i];
        let status = 0;
        let text = "";
        try {
          const res = await fetch(base + route, { signal: AbortSignal.timeout(60_000) });
          status = res.status;
          text = await res.text();
        } catch (e) {
          text = String(e);
        }
        const hits = BANNED.filter((b) => b.re.test(text)).map((b) => b.why);
        for (const branch of SCAN_ONLY_BRANCHES) if (text.includes(branch)) hits.push(`a branch only the old scan cache names (${branch})`);
        routeResults[i] = { route, status, hits, ok: status === 200 && !hits.length };
      }
    }));
    for (const { route, status, hits, ok } of routeResults) {
      if (!ok) failures.push(`${route}: ${status}${hits.length ? `, shows ${hits.join("; ")}` : ""}`);
      console.log(`${ok ? "ok  " : "FAIL"} ${route} ${status}${hits.length ? ` (${hits.join("; ")})` : ""}`);
    }
    const routeFailures = failures.filter((f) => f.startsWith("/")).length;
    console.log(`core-only: ${routes.length - routeFailures}/${routes.length} routes answer 200 with no worktree output; built server code ${readers.length ? "names" : "does not name"} wt-scan.json`);
  } finally {
    if (server) {
      server.kill();
      if (process.platform === "win32" && server.pid) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    }
    if (!REUSE_DIST) fs.writeFileSync(tsconfig, tsconfigBefore);
    if (!values.keep) {
      fs.rmSync(ws, { recursive: true, force: true });
      if (!REUSE_DIST) fs.rmSync(path.join(APP, DIST), { recursive: true, force: true });
    }
  }
  if (failures.length) {
    for (const f of failures) console.error(`FAIL ${f}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`core-only: ${e.message}`);
    process.exit(1);
  });
}
