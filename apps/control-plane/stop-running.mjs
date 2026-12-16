#!/usr/bin/env node
// Stock launcher stop, shared by POSIX and the Windows PowerShell entry point.
// Exit 0: free; 2: ownership unavailable/changed, left alone; 3: still occupied.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { conflictingDashboardPort, inspectDashboardOwner, listenerPids, terminateOwnedDashboard, forceOwnedDashboard } from '../../ops/scripts/lib/dashboard-ownership.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const PORT = Number(opt('--port', 38472));
const WS = opt('--ws', process.env.DODD_HOME || process.env.JARVIS_HOME || '');
const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  const inspect = () => WS ? inspectDashboardOwner(WS, PORT) : null;
  const proof = inspect();
  if (!proof) return refuse();
  console.log(`Stopping the owned Dodd dashboard on port ${PORT} (launcher pid ${proof.root}).`);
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
