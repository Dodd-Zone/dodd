// Internal updater callback. Re-resolve the selected module after a release switch.
import { HeldLaunchAdapterError, launchStrategy } from './lib/launch-strategy.mjs';
import { runNode } from './lib/action-runtime.mjs';
import { withoutMcpBridgeCredentials } from '../../packages/core-lib/src/mcp-bridge-env.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { spawnSync } from 'node:child_process';
import { installPath } from './lib/versions.mjs';

export function adapterAction({ entry, buildEntry, verb, ws, core, port, args = [], env }) {
  const context = ['--ws', ws, '--core', core, '--port', String(port)];
  const childEnv = withoutMcpBridgeCredentials(env);
  if (['start', 'check', 'prepare'].includes(verb)) {
    const check = spawnSync(process.execPath, [entry, 'check', ...context], {
      env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, windowsHide: true,
    });
    const state = check.stdout?.trim();
    const result = ['ready', 'receipt-missing', 'receipt-stale', 'busy', 'config-error'].includes(state) ? state : 'config-error';
    if (verb === 'prepare' && buildEntry && (result === 'receipt-missing' || result === 'receipt-stale') && !check.error && !check.signal) {
      return runNode(buildEntry, context, childEnv);
    }
    if (result !== 'ready' || check.status !== 0 || verb !== 'start') {
      console.log(result);
      return check.status || (result === 'ready' && !check.error && !check.signal ? 0 : 1);
    }
  }
  return runNode(entry, [verb, ...context, ...args], childEnv);
}

/**
 * The optional `status` verb: what the adapter printed as JSON on stdout, or null. An adapter without the verb
 * must refuse it, as it must any verb it does not know; a non-zero exit or other output is "no report".
 */
export function adapterStatus({ entry, ws, core, port, env }) {
  const r = spawnSync(process.execPath, [entry, 'status', '--ws', ws, '--core', core, '--port', String(port)], {
    env: withoutMcpBridgeCredentials(env), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000, maxBuffer: 256 * 1024, windowsHide: true,
  });
  if (r.error || r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

if (isMainModule(import.meta.url)) {
  const [verb, expected, ws, inputCore, port] = process.argv.slice(2);
  try {
    const selecting = verb === 'select';
    const core = selecting ? installPath(inputCore) : inputCore;
    const strategy = await launchStrategy(ws, core, { allowWorkspaceShim: selecting });
    if (expected && strategy.name !== expected) throw new Error();
    if (selecting) {
      // Target cores with a launch adapter may predate stock ownership support
      // and intentionally carry only the adapter runtime. Load the stock-only
      // proof lazily so adapter selection still reaches upgrade preflight.
      const conflictingPort = strategy.name === 'standard'
        ? (await import('./lib/dashboard-ownership.mjs')).conflictingDashboardPort(ws, Number(port))
        : null;
      // Started with `dodd start --background`? The updater then restarts it the same way. Not provable: no.
      let background = false;
      try { background = (await import('./lib/background.mjs')).liveBackground(ws)?.port === Number(port); } catch { /* as above */ }
      console.log(JSON.stringify({ core, adapter: strategy.entry ? strategy.name : null, strategy: strategy.name,
        conflictingPort, background }));
    } else {
      if (!strategy.entry || !expected || !['stop', 'start', 'check', 'prepare'].includes(verb)) throw new Error();
      process.exitCode = adapterAction({ ...strategy, verb, ws, core, port, env: process.env });
    }
  } catch (error) {
    const held = error instanceof HeldLaunchAdapterError;
    console.error(held ? error.message : 'invalid-launch-adapter');
    // The copied updater uses exit 3 to surface the pack gate's reason during selection.
    process.exitCode = held && verb === 'select' ? 3 : 2;
  }
}
