// The maintenance dispatcher runs under bare Node. Use the installed task
// package's loader for this workspace action, as the services do.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tasks = new URL('../../packages/tasks/', import.meta.url);
const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/task-get-cli.ts', ...process.argv.slice(2)], {
  cwd: fileURLToPath(tasks),
  stdio: 'inherit',
  windowsHide: true,
});
process.exitCode = result.status ?? 1;
