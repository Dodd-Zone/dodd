#!/usr/bin/env node
// Prepare dependencies without passing MCP bridge credentials to install hooks,
// then start the dashboard with those credentials restored for instrumentation.
//
// A source tree runs `pnpm install`, ensure-native and `next dev`. A release artifact
// (a dodd-release.json at the core's root, packages/core-lib/src/core-dist.mjs) ships
// its production node_modules and its build: no pnpm install, ensure-native still (it
// repairs better-sqlite3 when this Node's ABI differs from the build's), and
// `next start` on the shipped .next (docs/setup.md, "Start the dashboard").
//
// The dashboard (web) and the scheduler start as supervised sibling roles
// (lib/supervised-start.mjs): a web crash or a supervisor `restart web` leaves
// the scheduler and its running job alone; stopping this launcher stops both. DODD_SUPERVISOR=0, or a supervised start that cannot
// bring web up, falls back to the direct start: `pnpm run dev` with the
// scheduler inside the dashboard, as before.

import { andNames, childEnv, installedNeeds, OFF_FOR_WEB, settingsNotes, spawn, spawnSync, withWithheld } from "../../packages/core-lib/src/child-process.mjs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { takeMcpBridgeCredentials, withoutMcpBridgeCredentials } from "../../packages/core-lib/src/mcp-bridge-env.mjs";
import { maskSecrets } from "../../packages/core-lib/src/mask-secrets.mjs";
import { RELEASE_MANIFEST, coreDist, strayManifest } from "../../packages/core-lib/src/core-dist.mjs";
import { artifactStartProblem } from "./lib/doctor-artifact.mjs";
import { ensureNativeRecorded } from "./lib/native-repair.mjs";
import { runPnpm } from "./lib/pnpm.mjs";
import { registerDashboardOwner } from "./lib/dashboard-ownership.mjs";
import { dashboardEnvironment, parseLaunchPort } from "./lib/launch-port.mjs";
import { WEB_END, closeNextProject, nextWebCommand } from './lib/next-project.mjs';

const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dashboardRoot = path.join(coreRoot, "apps", "control-plane");

export function startupEnvironments(source = process.env) {
  const env = { ...source };
  delete env[OFF_FOR_WEB]; // a dashboard's own note: one that a shell holds says nothing about this start
  const credentials = takeMcpBridgeCredentials(env);
  return { helperEnv: withoutMcpBridgeCredentials(env), dashboardEnv: { ...env, ...credentials }, credentials };
}

function run(command, args, options) {
  const result = spawnSync(command, args, { ...options, stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

export function prepareStartup({ env = process.env, root = coreRoot, dashboard = dashboardRoot, dist = coreDist(root), checkArtifact = artifactStartProblem, pnpmRunner = runPnpm, nativeRunner = run } = {}) {
  // A broken artifact (bad manifest, another platform, not the release's build) never starts.
  const problem = dist === "artifact" ? checkArtifact(root) : null;
  if (problem) throw new Error(`release artifact check failed: ${problem}`);
  const { helperEnv, dashboardEnv, credentials } = startupEnvironments(env);
  if (dist !== "artifact") {
    const installStatus = pnpmRunner(["install"], { cwd: root, env: helperEnv });
    if (installStatus !== 0) throw new Error(`dependency installation failed (${installStatus})`);
  }
  const native = () => { nativeRunner(process.execPath, [path.join(root, "ops", "scripts", "ensure-native.mjs")], { cwd: root, env: helperEnv }); return 0; };
  // A release artifact records a repaired better-sqlite3 binary in its install receipt (lib/native-repair.mjs).
  if (dist === "artifact") {
    const { note } = ensureNativeRecorded(root, native);
    if (note) console.warn(`[dodd] ${note}`);
  } else native();
  return { dashboard, dashboardEnv, helperEnv, credentials, dist };
}

const echo = (role, line) => process.stdout.write(`[${role}] ${line}\n`);

const hidden = (text) => maskSecrets(text, () => "<redacted>");
/** A child's output, line by line, with keys and passwords hidden, as the supervisor does it. Resolves at its end. */
const passOn = (from, to) => new Promise((resolve) => createInterface({ input: from }).on("line", (line) => to.write(`${hidden(line)}\n`)).once("close", resolve));

// No top-level await here or in what this file imports statically: the dashboard's
// self-tests import it through tsx, which may transform it as CommonJS. The supervisor
// chain (which reaches pack-services.mjs and its top-level await) loads only in main().
async function main() {
  const { port, args } = parseLaunchPort(process.argv.slice(2));
  if (args.length) throw new Error('invalid-start-arguments');
  const { startSupervised } = await import("./lib/supervised-start.mjs");
  const dist = coreDist(coreRoot);
  if (strayManifest(coreRoot)) console.warn(`[dodd] ${RELEASE_MANIFEST} in a git checkout is ignored (installing and running from source); delete it`);
  const { dashboard, dashboardEnv, helperEnv } = prepareStartup({ env: dashboardEnvironment(process.env, port, dist), dist });
  if (dist === "artifact") console.log("[dodd] release artifact: no install; next start on the shipped build");
  const workspace = dashboardEnv.DODD_HOME;
  const releaseOwner = workspace ? registerDashboardOwner(workspace, port) : () => {};
  if (releaseOwner.heldPort !== undefined && releaseOwner.heldPort !== port) throw new Error(`workspace already has a live launcher on port ${releaseOwner.heldPort}`);
  if (workspace && !releaseOwner.claimed) console.warn(`[dodd] fallback stop unavailable: ${releaseOwner.reason}; continuing startup`);
  // A deliberate stop (a stop signal such as Ctrl+C, the supervisor's stop, which stop-running asks for)
  // also stops the desktop extensions the dashboard started; a crash leaves them showing it down.
  let deliberate = false;
  try {
    const started = await startSupervised({ coreRoot, dashboardEnv, helperEnv, port, dist, echo });
    if (started.mode === "supervised") {
      const { web, scheduler, mcp } = started.status.roles;
      console.log(`[dodd] supervised: web pid ${web.pid}${mcp ? `, mcp ${mcp.state} (pid ${mcp.pid ?? "none"})` : ""}${scheduler ? `, scheduler ${scheduler.state} (pid ${scheduler.pid ?? "none"})` : ", no scheduler (DODD_SCHEDULER=0)"}; role logs in .dodd/logs`);
      process.exitCode = await started.done;
      deliberate = process.exitCode === 0; // a signal or a stop request; "web failed" ends with 1
      return;
    }
    if (started.mode === "stopped") {
      console.log(`[dodd] stopped before the dashboard was ready (${started.reason})`);
      deliberate = true;
      return;
    }
    console.log(`[dodd] starting the dashboard directly (${started.reason})`);
    const web = nextWebCommand(dashboard, dashboardEnv, port, dist);
    const project = web.cwd;
    try {
      // Keep this launcher's event loop available for source mirror changes and
      // signal forwarding in direct mode as well as under the supervisor.
      process.exitCode = await new Promise((resolve, reject) => {
        const found = workspace ? installedNeeds(workspace, coreRoot, { env: dashboardEnv }) : { names: [], open: [], why: [] };
        const made = childEnv({ env: dashboardEnv, needs: andNames(found, ['DODD_MCP_BRIDGE_TOKEN', 'DODD_MCP_BRIDGE_HEADERS']), inherited: process.env });
        for (const line of settingsNotes('the dashboard', made, 'nothing installed names them')) console.log(`[dodd] ${line}`);
        const child = spawn(web.command, [...WEB_END.args, ...web.args], { cwd: project, env: Object.assign(withWithheld(made.env, made.removed), WEB_END.env), stdio: ['inherit', 'pipe', 'pipe', 'ipc'], windowsHide: true });
        // Nobody reads it any more (a closed window, a full disk): the dashboard goes on, and a stop still tidies up.
        for (const to of [process.stdout, process.stderr]) to.on('error', () => {});
        const said = Promise.all([passOn(child.stdout, process.stdout), passOn(child.stderr, process.stderr)]);
        const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'].map(signal => [signal, () => { deliberate = true; child.kill(signal); }]);
        for (const [signal, handler] of signals) process.on(signal, handler);
        child.once('error', reject);
        // 'exit', not 'close': a program that the dashboard started and that lives on can hold the output open.
        child.once('exit', async code => {
          await Promise.race([said, new Promise(done => { setTimeout(done, 1000).unref(); })]);
          child.stdout.destroy();
          child.stderr.destroy();
          for (const [signal, handler] of signals) process.off(signal, handler);
          resolve(code ?? 1);
        });
      });
    } finally { closeNextProject(project); }
  } finally {
    closeNextProject(path.join(dashboard, `.next-launch-${port}`));
    if (deliberate && workspace) {
      try {
        const { stopDashboardExtensionsAfterStop } = await import("./lib/dashboard-extension-stop.mjs");
        stopDashboardExtensionsAfterStop(workspace, (line) => console.log(`[dodd] ${line}`));
      } catch { /* an optional desktop extension must not fail the stop */ }
    }
    releaseOwner();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[dodd] startup failed: ${hidden(error.message)}`);
    process.exitCode = 1;
  });
}
