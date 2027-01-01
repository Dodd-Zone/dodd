import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync, wholeEnv } from '../../../packages/core-lib/src/child-process.mjs';
import { windowsPowerShell } from '../../../packages/core-lib/src/program-paths.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { capturePnpm } from './pnpm.mjs';
import { stateDirOf } from './legacy-names.mjs';

export function hostTools(platform, arch) {
  if (!['win32', 'linux', 'darwin'].includes(platform) || !['arm64', 'x64'].includes(arch)) throw new Error('unsupported-platform');
  return platform === 'win32'
    ? { stop: [windowsPowerShell()], opener: 'cmd.exe' }
    : { stop: platform === 'linux' ? [] : ['lsof', 'ps'], opener: platform === 'darwin' ? 'open' : 'xdg-open' };
}

/** Whether the program is there: a full path as it stands, a name in the folders of PATH. */
export function available(command, env) {
  const search = env.PATH ?? env.Path ?? '';
  const dirs = path.isAbsolute(command) ? [''] : search.split(path.delimiter).filter(path.isAbsolute);
  return dirs.some(dir => {
    const f = path.join(dir, command);
    try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; }
  });
}

export function pnpmVersion(core, env) {
  const result = capturePnpm(['--version'], { cwd: core, env: {
    ...env, COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_AUTO_PIN: '0',
  } });
  return result.status === 0 && result.output.trim().match(/^\d+\.\d+\.\d+$/m)?.[0] || null;
}

export function run(command, args, options = {}) {
  const r = spawnSync(command, args, { stdio: 'inherit', windowsHide: true, ...options });
  return r.status ?? (r.signal ? 128 + (os.constants.signals[r.signal] ?? 0) : 1);
}

export function runNode(file, args, env, options) {
  // Some compatibility scripts compare argv[1] literally with import.meta.url.
  // Dodd itself in a new process: it hands on what the programs behind it need.
  return run(process.execPath, [fs.realpathSync(file), ...args], { env: wholeEnv(env), ...options });
}

/** Whether something listens on 127.0.0.1:<port>. The system picks the local port of each connection, now and then the very
 *  port that is asked. Where nothing listens, that connection reaches itself: no answer of anybody.
 *  It is reset, not closed: a closed one keeps the port for a minute, and the dashboard that starts could not take it. */
export function listening(port) {
  return new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1');
    socket.setTimeout(1000);
    socket.once('connect', () => { const itself = socket.localPort === socket.remotePort; if (itself) socket.resetAndDestroy(); else socket.destroy(); resolve(!itself); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });
}

export function windowsConsoleLaunch(start) {
  // CMD only sees fixed words and encoded data. Decode argv in Node so neither
  // CMD expansion nor Windows PowerShell's native quoting can change user args.
  const payload = Buffer.from(JSON.stringify(start)).toString('base64');
  const spec = Buffer.from(JSON.stringify({ node: process.execPath, runtime: fileURLToPath(import.meta.url) })).toString('base64');
  const script = `$ErrorActionPreference='Stop'; $spec=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${spec}'))|ConvertFrom-Json; & ([string]$spec.node) ([string]$spec.runtime) --dashboard-console '${payload}'; exit $LASTEXITCODE`;
  return { command: 'cmd.exe', args: ['/d', '/c', 'start', '"Dodd dashboard"', 'cmd.exe', '/d', '/k',
    windowsPowerShell(), '-NoLogo', '-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')] };
}

/** DODD_NO_BROWSER=1: never open a browser or start a dashboard; print the URL instead.
 *  Self-tests and agent shells set it, so nothing they run can open a tab on the
 *  user's screen or launch a dashboard for a test workspace. */
export const noBrowser = (env = process.env) => env?.DODD_NO_BROWSER === '1' || process.env.DODD_NO_BROWSER === '1';

/** The opener's arguments. cmd.exe gets them as they stand, and a bare & would end its command: the address
 *  is quoted then (OPEN_PATH_RE lets no quote or % into it). */
export const openerArgs = (opener, url) => (opener === 'cmd.exe' ? ['/d', '/c', 'start', '""', url.includes('&') ? `"${url}"` : url] : [url]);

/** Open the dashboard (a page of it with `path`, checked by dodd.mjs), starting it first when needed.
 *  With DODD_NO_BROWSER=1 it only prints the URL: no port probe, no start, no opener. `inTheWay` names what
 *  else has the port and returns true, or returns false. */
export async function openLocal({ port, opener, env, start, workspace, path: page = '', verify = null, inTheWay = null }) {
  const url = 'http://localhost:' + port + page;
  if (noBrowser(env)) { console.log('Open this URL in your browser:', url); return 0; }
  if (!(await listening(port))) {
    if (!start) { console.error('dashboard-not-listening', url); return 1; }
    const dir = stateDirOf(workspace);
    fs.mkdirSync(dir, { recursive: true });
    const log = path.join(dir, 'dashboard.log');
    const fd = fs.openSync(log, 'a');
    let child;
    try {
      if (process.platform === 'win32') {
        const console = windowsConsoleLaunch(start);
        // Hide only this short-lived broker. START creates a separate visible
        // CMD /k dashboard console, preserving the desktop shortcut behavior.
        child = spawn(console.command, console.args, { env: wholeEnv({ ...env, DODD_CONSOLE: '1' }),
          detached: true, windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore' });
      } else {
        child = spawn(process.execPath, start, { env: wholeEnv(env), detached: true, windowsHide: true, stdio: ['ignore', fd, fd] });
      }
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      child.unref();
    } finally { fs.closeSync(fd); }
    const deadline = Date.now() + 180_000;
    while (!(await listening(port))) {
      const brokerSucceeded = process.platform === 'win32' && child.exitCode === 0;
      if ((child.exitCode !== null && !brokerSucceeded) || child.signalCode || Date.now() >= deadline) {
        console.error(process.platform === 'win32' ? 'dashboard-not-ready (check the Dodd dashboard window)' : `dashboard-not-ready (see ${log})`, url); return child.exitCode || 1;
      }
      await delay(500);
    }
  }
  if (verify && !await verify()) {
    // Another program or another workspace: `inTheWay` says so, with the way out, as `dodd start` does.
    if (inTheWay && await inTheWay()) return 2;
    console.error(`Port ${port}: dashboard ownership for this workspace is unverified; left alone. Open its known URL manually or start the owning workspace explicitly.`);
    return 2;
  }
  if (!opener || run(opener, openerArgs(opener, url), { env, windowsVerbatimArguments: opener === 'cmd.exe' }) !== 0) {
    console.log('Open this URL in your browser:', url);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] !== '--dashboard-console') throw new Error('invalid console launch');
    const args = JSON.parse(Buffer.from(process.argv[3] ?? '', 'base64').toString('utf8'));
    if (!Array.isArray(args) || !args.length || args.some(arg => typeof arg !== 'string')) throw new Error('invalid console launch');
    process.exitCode = runNode(args[0], args.slice(1), process.env);
  } catch { console.error('dashboard-console-launch-failed'); process.exitCode = 1; }
}
