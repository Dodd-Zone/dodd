#!/usr/bin/env node
// Stock launcher stop, shared by POSIX and the Windows PowerShell entry point.
// Exit 0: free; 2: ownership unavailable/changed, left alone; 3: still occupied.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from '../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { conflictingDashboardPort, inspectDashboardOwner, inspectLeftWeb, listenerPids, terminateOwnedDashboard, forceOwnedDashboard } from '../../ops/scripts/lib/dashboard-ownership.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const PORT = Number(opt('--port', 38472));
const WS = opt('--ws', process.env.DODD_HOME || '');
const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const answers = () => new Promise((resolve) => {
  const socket = net.connect(PORT, '127.0.0.1');
  const end = (yes) => { socket.destroy(); resolve(yes); };
  socket.setTimeout(1000, () => end(false));
  socket.once('connect', () => end(true)).once('error', () => end(false));
});

// The desktop extensions the dashboard started (the module's stopEntry, as an update runs it), so
// none is left watching a dead port; the launcher does the same when its stop is cooperative.
async function stopDashboardExtensions() {
  if (!WS) return;
  try {
    // The workspace's dashboard on another port still uses them (the stop script is per workspace).
    const other = conflictingDashboardPort(WS, PORT);
    if (other !== null) { console.log(`Dashboard extensions left running: this workspace's dashboard listens on port ${other}.`); return; }
    const { stopDashboardExtensionsAfterStop } = await import('../../ops/scripts/lib/dashboard-extension-stop.mjs');
    stopDashboardExtensionsAfterStop(path.resolve(WS), (line) => console.log(line));
  } catch { /* best effort, like the pack service stop */ }
}

function stopPackServices() {
  if (!WS) return;
  if (!fs.existsSync(path.join(WS, '.dodd', 'services'))) return;
  // This workspace's dashboard on another port still uses them, as it does its extensions.
  let other = null;
  try { other = conflictingDashboardPort(WS, PORT); } catch { /* no claim to read */ }
  if (other !== null) { console.log(`Pack services left running: this workspace's dashboard listens on port ${other}.`); return; }
  const script = path.join(CORE, 'ops', 'scripts', 'pack-services.mjs');
  if (fs.existsSync(script)) {
    try { execFileSync(process.execPath, [script, 'stop', '--ws', WS], { stdio: 'inherit', windowsHide: true }); }
    catch { /* preserve the existing best-effort pack service stop */ }
  }
}

async function main() {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('invalid dashboard port');
  // Extensions are stopped only when this call freed a port that was serving: a stop of a
  // port nothing listened on is a no-op, even with a live dashboard of the workspace elsewhere.
  const wasServing = listenerPids(PORT).length > 0;
  // Something answers that this system does not list (a redirected port, the Windows side of WSL): not a free port.
  if (!wasServing && process.platform !== 'win32' && await answers() && !listenerPids(PORT).length) {
    console.error(`Port ${PORT} answers, but its listener can't be seen from here (another container, or the host). Left alone; stop it where it runs.`);
    return 2;
  }
  // Cooperative supervisor stop remains first: jobs finish their graceful stop.
  if (WS && (wasServing || fs.existsSync(path.join(WS, '.dodd', 'run', 'status.json')) || fs.existsSync(path.join(WS, '.dodd', 'run', 'control-token')))) {
    try {
      execFileSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'service-supervisor.mjs'), 'stop', '--ws', WS, '--port', String(PORT), '--if-running', '--wait'], { stdio: 'ignore', windowsHide: true });
    } catch { /* fallback below requires independent ownership evidence */ }
  }
  let stillListening = wasServing ? listenerPids(PORT).length > 0 : false;
  if (!stillListening) {
    stopPackServices();
    if (wasServing) await stopDashboardExtensions();
    return 0;
  }
  const refuse = () => {
    console.error(`Port ${PORT}: Dodd ownership for this workspace and current listener could not be verified. Left alone; stop the owning application explicitly, then retry.`);
    return 2;
  };
  const inspect = () => WS ? inspectDashboardOwner(WS, PORT) ?? inspectLeftWeb(WS, PORT) : null;
  const proof = inspect();
  if (!proof) return refuse();
  console.log(proof.left ? `Stopping the web server on port ${PORT} (pid ${proof.root}): the main process of this Dodd was killed and left it.`
    : `Stopping the owned Dodd dashboard on port ${PORT} (launcher pid ${proof.root}).`);
  // The stop primitive repeats the receipt, process and listener checks at action.
  if (!terminateOwnedDashboard(proof, inspect)) return refuse();
  const waitForFree = async (budgetMs) => {
    const deadline = Date.now() + budgetMs;
    while (stillListening && Date.now() < deadline) {
      await sleep(100);
      stillListening = listenerPids(PORT).length > 0;
    }
  };
  stillListening = listenerPids(PORT).length > 0;
  await waitForFree(5000);
  if (stillListening && process.platform !== 'win32') {
    forceOwnedDashboard(proof);
    stillListening = listenerPids(PORT).length > 0;
  }
  if (stillListening) await waitForFree(2000);
  if (stillListening) {
    console.error(`Port ${PORT} is still held after the owned dashboard stop.`);
    return 3;
  }
  stopPackServices();
  await stopDashboardExtensions();
  return 0;
}

try { process.exitCode = await main(); }
catch {
  console.error(`Port ${PORT}: unable to verify or stop the owned Dodd dashboard safely. Left unverified processes alone; inspect the owning application and retry.`);
  process.exitCode = 2;
}
