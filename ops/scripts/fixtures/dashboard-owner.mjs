// Disposable stop-running fixture. Never selects a production port.
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { registerDashboardOwner } from '../lib/dashboard-ownership.mjs';
import { productionRoles, startSupervised } from '../lib/supervised-start.mjs';
import { standinRole } from '../lib/service-roles.mjs';

const [mode, workspace, rawPort] = process.argv.slice(2);
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1024 || [38472, 38473, 38474, 38475].includes(port)) throw new Error('fixture port required');
if (mode === 'listener') {
  // "next" in argv supplies the former heuristic's false positive.
  if (process.argv.includes('ignore-term')) process.on('SIGTERM', () => {});
  // A web server that started two programs: one stays in its process group, one has a group of its own.
  if (process.argv.includes('with-programs')) {
    const idle = (detached) => spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { detached, stdio: 'ignore', windowsHide: true }).pid;
    console.log(`programs ${idle(false)} ${idle(true)} mark ${process.env.DODD_ENDS_WITH_LAUNCHER ?? 'none'} args ${process.execArgv.length}`);
  }
  http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ schema: 'dodd.health/1' })); }).listen(port, '127.0.0.1');
} else {
  const release = registerDashboardOwner(workspace, port);
  try {
    if (mode === 'direct' || mode === 'direct-slow') {
      // The production direct launcher blocks in runPnpm/spawnSync too.
      process.exitCode = spawnSync(process.execPath, [process.argv[1], 'listener', workspace, rawPort, 'next', ...(mode === 'direct-slow' ? ['ignore-term'] : [])], { stdio: 'inherit' }).status ?? 1;
    } else if (mode === 'production' || mode === 'left') {
      // The production web role with a stand-in for Next. `left`: one that doesn't end with its launcher.
      const [web] = productionRoles({ coreRoot: fileURLToPath(new URL('../../../', import.meta.url)), workspace, port, dashboardEnv: { DODD_HOME: workspace, DODD_SCHEDULER: '0' }, helperEnv: {},
        webCommand: { command: process.execPath, args: [process.argv[1], 'listener', workspace, rawPort, 'next', 'with-programs', ...process.argv.slice(5)], cwd: workspace } });
      const build = web.build;
      if (mode === 'left') web.build = (ctx) => { const plan = build(ctx); return { ...plan, args: plan.args.slice(2) }; };
      const started = await startSupervised({ dashboardEnv: { DODD_HOME: workspace }, helperEnv: {}, roles: [web], echo: (role, line) => console.log(role, line), supervisorOptions: { stopGraceMs: 1000 } });
      if (started.mode !== 'supervised') throw new Error(`fixture failed: ${started.mode} ${started.reason}`);
      process.exitCode = await started.done;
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
