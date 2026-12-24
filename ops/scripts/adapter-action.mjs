// Internal updater callback. Re-resolve the selected module after a release switch.
import { HeldLaunchAdapterError, launchStrategy } from './lib/launch-strategy.mjs';
import { runNode } from './lib/action-runtime.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { restartEnv, spawnSync } from '../../packages/core-lib/src/child-process.mjs';
import { moduleRootsOf } from '../../packages/core-lib/src/pack-commands.mjs';
import path from 'node:path';
import { installPath } from './lib/versions.mjs';

/** Why a start was refused, for the person at the terminal. stdout keeps the state word alone. */
const REFUSALS = {
  busy: 'its workspace or port is already in use. Stop the Dodd that runs (dodd stop) or free the port',
  'receipt-missing': 'there is no verified dashboard build yet',
  'receipt-stale': 'the recorded dashboard build does not match the installed files',
  'config-error': 'the launch adapter could not accept this setup. Fix what it names',
};
/** What a shell reads as something else inside double quotes (PowerShell takes curly quotes for them too), and
 *  control characters. */
const SHELL_READS = /[$`"%!\u201c-\u201e\u0000-\u001f\u007f-\u009f]/;
/** On Windows a backslash at the end meets the closing quote, and two at the start are read as one. Elsewhere
 *  any backslash can be read as an escape. */
const garbles = p => SHELL_READS.test(p) || (process.platform === 'win32' ? p.endsWith('\\') || p.startsWith('\\\\') : p.includes('\\'));
/**
 * What helps when the build is missing or old, with the command on a line of its own. A launcher that names a
 * build script (`buildEntry`, what `prepare` runs) is built with it. For any other, only its own `check` knows,
 * and asked at the terminal it says so with the real paths; the copy of its words below has them masked.
 * A path that a shell would read differently gets no command, only the script's name in words.
 */
function buildAdvice({ entry, buildEntry, ws, core, port }) {
  const script = buildEntry || entry;
  const [atWs, atCore] = [path.resolve(ws), path.resolve(core)];
  if ([script, atWs, atCore].some(garbles)) {
    const named = script.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
    const what = buildEntry ? `build script (${named})` : `check (${named}) for how to build`;
    return `No command is shown, because a shell would read one of its paths differently. Run the launch adapter's ${what} for this workspace, then start again.`;
  }
  const context = `--ws "${atWs}" --core "${atCore}" --port ${port}`;
  return buildEntry
    ? `Build it with the command on the next line, then start again.\n  node "${buildEntry}" ${context}`
    : `The launch adapter names no build script: the command on the next line says how to build it. Build it, then start again.\n  node "${entry}" check ${context}`;
}
/** The adapter's own words, without secrets and control codes: the updater keeps them in its log. */
async function ownWords(stderr, ws, env) {
  const lines = [];
  try {
    // Loaded only here: a refusal is rare, and without the mask nothing of it is printed.
    const { lineMasker, secretValues } = await import('./lib/log-mask.mjs');
    const masker = lineMasker(line => lines.push(line), { secrets: secretValues(env), roots: [[ws, '<workspace>']] });
    masker.push(Buffer.from(String(stderr ?? '')));
    masker.end();
  } catch { return ''; }
  return lines.join('\n').trim().slice(0, 4000);
}
async function sayRefusal(state, check, launcher, env) {
  const failed = check.error?.code === 'ENOBUFS' ? 'printed too much (16 MB at most). Look at its setup'
    : check.error?.code === 'ETIMEDOUT' ? 'did not finish within 15 seconds. Wait a moment'
    : check.error ? `could not be run (${check.error.code}). Look at its setup`
    : check.signal ? `was ended by ${check.signal}. Look at its setup`
    : state === 'ready' ? `said ready but ended with code ${check.status}. Look at its setup` : null;
  const why = failed ? `the launch adapter's check ${failed}, then start again.`
    : state === 'receipt-missing' || state === 'receipt-stale' ? `${REFUSALS[state]}. ${buildAdvice(launcher)}`
      : `${REFUSALS[state]}, then start again.`;
  console.error(`Dodd was not started: ${why}`);
  const own = await ownWords(check.stderr, launcher.ws, env);
  if (own) console.error(own);
}

export async function adapterAction({ entry, buildEntry, checksOnStart, verb, ws, core, port, args = [], env }) {
  const context = ['--ws', ws, '--core', core, '--port', String(port)];
  // The launcher starts Dodd, so it gets what the installed modules need.
  const childEnv = restartEnv(moduleRootsOf(ws, core), ws, env);
  // Only `start` may skip it, and only on the word of pinned files (lib/launch-strategy.mjs).
  if (['start', 'check', 'prepare'].includes(verb) && !(verb === 'start' && checksOnStart === true)) {
    const check = spawnSync(process.execPath, [entry, 'check', ...context], {
      env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', verb === 'start' ? 'pipe' : 'ignore'], timeout: 15000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    });
    const state = check.stdout?.trim();
    const result = ['ready', 'receipt-missing', 'receipt-stale', 'busy', 'config-error'].includes(state) ? state : 'config-error';
    if (verb === 'prepare' && buildEntry && (result === 'receipt-missing' || result === 'receipt-stale') && !check.error && !check.signal) {
      return runNode(buildEntry, context, childEnv);
    }
    if (result !== 'ready' || check.status !== 0 || verb !== 'start') {
      console.log(result);
      if (verb === 'start') await sayRefusal(result, check, { entry, buildEntry, ws, core, port }, env);
      return check.status || (result === 'ready' && !check.error && !check.signal ? 0 : 1);
    }
  }
  return runNode(entry, [verb, ...context, ...args], childEnv);
}

/**
 * The optional `status` verb: what the adapter printed as JSON on stdout; null when it has no such verb; or
 * { failed } with the words for a check that hung or crashed. An adapter without the verb must refuse it, as it
 * must any verb it does not know. It is a refusal when a made-up verb fails the same way and is answered by
 * naming it or as an unknown action (the released Cloudflare pack does the latter); a crash before the adapter
 * looks at the verb does neither.
 */
export function adapterStatus({ entry, ws, core, port, env, timeoutMs = 10_000 }) {
  const ask = (verb) => spawnSync(process.execPath, [entry, verb, '--ws', ws, '--core', core, '--port', String(port)], {
    env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs, maxBuffer: 256 * 1024, windowsHide: true,
    killSignal: 'SIGKILL', // only this child; the default SIGTERM can be ignored on macOS and Linux
  });
  const r = ask('status');
  if (r.error?.code === 'ETIMEDOUT') return { failed: `did not come within ${Math.round(timeoutMs / 1000)} seconds` };
  if (r.error) return { failed: `could not be read (${r.error.code})` };
  if (r.status === 0) {
    try { return JSON.parse(r.stdout); } catch { return { failed: 'is not JSON' }; }
  }
  const unknown = 'no-such-verb';
  const other = ask(unknown);
  const output = (x) => `${x.stderr ?? ''}${x.stdout ?? ''}`;
  const said = (x, verb) => output(x).split(verb).join('<verb>');
  const refuses = output(other).includes(unknown) || /unknown (adapter )?(action|verb|command)/i.test(output(other));
  if (!other.error && other.status === r.status && refuses && said(other, unknown) === said(r, 'status')) return null;
  return { failed: `failed (${r.signal ?? `exit ${r.status}`})` };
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
      let background = false, claimUnread = null;
      try {
        const own = await import('./lib/background.mjs');
        claimUnread = own.claimUnread(ws);
        background = own.liveBackground(ws)?.port === Number(port);
      } catch { /* as above */ }
      console.log(JSON.stringify({ core, adapter: strategy.entry ? strategy.name : null, strategy: strategy.name,
        conflictingPort, background, claimUnread }));
    } else {
      if (!strategy.entry || !expected || !['stop', 'start', 'check', 'prepare'].includes(verb)) throw new Error();
      process.exitCode = await adapterAction({ ...strategy, verb, ws, core, port, env: process.env });
    }
  } catch (error) {
    const held = error instanceof HeldLaunchAdapterError;
    console.error(held ? error.message : 'invalid-launch-adapter');
    // The copied updater uses exit 3 to surface the pack gate's reason during selection.
    process.exitCode = held && verb === 'select' ? 3 : 2;
  }
}
