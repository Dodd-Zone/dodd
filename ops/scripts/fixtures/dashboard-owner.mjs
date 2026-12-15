// Disposable stop-running fixture. Never selects a production port.
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { registerDashboardOwner } from '../lib/dashboard-ownership.mjs';
import { startSupervised } from '../lib/supervised-start.mjs';
import { standinRole } from '../lib/service-roles.mjs';

const [mode, workspace, rawPort] = process.argv.slice(2);
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1024 || [38472, 38473, 38474, 38475].includes(port)) throw new Error('fixture port required');
if (mode === 'listener') {
  // "next" in argv supplies the former heuristic's false positive.
  if (process.argv.includes('ignore-term')) process.on('SIGTERM', () => {});
  net.createServer().listen(port, '127.0.0.1');
} else {
  const release = registerDashboardOwner(workspace, port);
  try {
    if (mode === 'direct' || mode === 'direct-slow') {
      // The production direct launcher blocks in runPnpm/spawnSync too.
      process.exitCode = spawnSync(process.execPath, [process.argv[1], 'listener', workspace, rawPort, 'next', ...(mode === 'direct-slow' ? ['ignore-term'] : [])], { stdio: 'inherit' }).status ?? 1;
    } else {
      const started = await startSupervised({
        dashboardEnv: { DODD_HOME: workspace }, helperEnv: {},
        roles: [
          { ...standinRole({ kind: 'web', port, workspace }), verifiable: false },
          standinRole({ kind: 'scheduler', workspace }),
        ],
        supervisorOptions: { stopGraceMs: 1000, healthIntervalMs: 200 },
      });
      if (started.mode !== 'supervised') throw new Error(`fixture failed: ${started.mode}`);
      process.exitCode = await started.done;
    }
  } finally { release(); }
}
