// The build-and-serve harness the browser checks share: the acceptance runner
// (ops/scripts/acceptance-runner.mjs) and the end-to-end suite
// (apps/control-plane/e2e/run.mjs). It builds the control plane into its own dist
// folder, serves the production build over a disposable workspace on a free
// loopback port (never 38472-38475, scheduler and MCP off, no browser opened), and
// launches a headless Chrome or Edge. Callers own cleanup: stop what they start.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { onlyFromPath } from "../../../packages/core-lib/src/program-paths.mjs";

onlyFromPath(); // git and the like come from PATH, never from the folder this runs in

/** The dashboard's own ports: a test must never listen on or call these. */
export const RESERVED = (port) => port >= 38472 && port <= 38475;

export function freePort() {
  return new Promise((resolve, reject) => {
    const tryOne = () => {
      const srv = net.createServer();
      srv.once("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        const { port } = srv.address();
        srv.close(() => (RESERVED(port) ? tryOne() : resolve(port)));
      });
    };
    tryOne();
  });
}

export async function waitForHealth(base, getLog) {
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) })).ok) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`the dashboard did not start:\n${getLog().slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function launchBrowser(playwright, explicit, more = {}) {
  const attempts = [explicit && { executablePath: explicit }, { channel: "chrome" }, { channel: "msedge" }, {}].filter(Boolean);
  const errors = [];
  for (const a of attempts) {
    try {
      return await playwright.chromium.launch({ headless: true, ...more, ...a });
    } catch (e) {
      errors.push(`${JSON.stringify(a)}: ${String(e.message).split("\n")[0]}`);
    }
  }
  throw new Error(`no Chrome or Edge could start (pass --browser <exe>):\n${errors.join("\n")}`);
}

/** Launch a shared headless Chromium server so multiple test files connect without re-launching browsers. */
export async function launchBrowserServer(playwright, explicit) {
  const attempts = [explicit && { executablePath: explicit }, { channel: "chrome" }, { channel: "msedge" }, {}].filter(Boolean);
  const errors = [];
  for (const a of attempts) {
    try {
      return await playwright.chromium.launchServer({ headless: true, ...a });
    } catch (e) {
      errors.push(`${JSON.stringify(a)}: ${String(e.message).split("\n")[0]}`);
    }
  }
  throw new Error(`no Chrome or Edge server could start (pass --browser <exe>):\n${errors.join("\n")}`);
}

/**
 * The environment for a build or a server: this process's env minus DODD_WORKSPACE and DODD_HOME, with the
 * workspace (`home`, as DODD_HOME on the child only), the dist folder and everything that could
 * reach the owner's machine turned off. `extra` wins.
 */
export function dashboardEnv({ home, dist, extra = {} }) {
  const env = { ...process.env, DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0", DODD_NO_BROWSER: "1", NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" };
  // System > Jobs reads the schedules that the agent tools keep in the user's folders. A test finds none there, unless it brings its own.
  // Not on macOS: there the Claude app's folder is found through HOME, which only `extra` replaces.
  if (home) for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "T3CODE_HOME", "XDG_CONFIG_HOME", "APPDATA", "LOCALAPPDATA"]) env[name] = path.join(home, ".dodd", "no-agent-tools", name);
  Object.assign(env, extra);
  // The workspace is the caller's, never the shell's: an inherited DODD_HOME could be a live one.
  if (home) env.DODD_HOME = home;
  else delete env.DODD_HOME;
  if (dist) env.DODD_DIST_DIR = dist;
  delete env.DODD_WORKSPACE;
  return env;
}

export const nextBin = (app) => path.join(app, "node_modules", "next", "dist", "bin", "next");

/** `next build` of the control plane at `app`. Next rewrites tsconfig.json: the caller restores it. */
export function buildDashboard({ app, env }) {
  const built = spawnSync(process.execPath, [nextBin(app), "build"], { cwd: app, env, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 });
  if (built.error || built.status !== 0) throw new Error(`next build failed:\n${((built.stdout ?? "") + (built.stderr ?? "")).slice(-3000)}`);
}

/** Async `next build` so callers can overlap fixture generation with compilation. */
export function buildDashboardAsync({ app, env, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [nextBin(app), "build"], { cwd: app, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    signal?.addEventListener("abort", () => stopTree(child), { once: true });
    let out = "";
    const append = (d) => { out = (out + d).slice(-16_000); };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timer = setTimeout(() => { stopTree(child); reject(new Error(`next build timed out:\n${out.slice(-3000)}`)); }, 15 * 60_000);
    child.once("error", (err) => { clearTimeout(timer); reject(err); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`next build failed:\n${out.slice(-3000)}`));
    });
  });
}

/** Kill a child and its children. Windows: taskkill /T first, while the parent still exists to find them by. */
export function stopTree(child) {
  if (!child) return;
  if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  try {
    child.kill();
  } catch {
    /* already gone */
  }
}

/** `next start` on a free loopback port, or on `port`, for one that comes back where it was; resolves when /api/health answers. */
export async function startDashboard({ app, env, logFile, port: given }) {
  const port = given ?? await freePort();
  const server = spawn(process.execPath, [nextBin(app), "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: app, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let log = "";
  const sink = logFile ? fs.createWriteStream(logFile) : null;
  for (const s of [server.stdout, server.stderr]) {
    s.on("data", (d) => {
      log += d;
      sink?.write(d);
    });
  }
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(base, () => log);
  } catch (e) {
    stopTree(server);
    throw e;
  }
  return { base, port, server, log: () => log, stop: () => { stopTree(server); sink?.end(); } };
}
