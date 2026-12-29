// `dodd pack-grant`: installed-pack grants (task.get and MCP tools), preview by default.
// The maintenance dispatcher runs under bare Node; use the task package's loader, as task-get does.
import { fileURLToPath } from 'node:url';
import { spawnSync } from '../../packages/core-lib/src/child-process.mjs';

const tasks = new URL('../../packages/tasks/', import.meta.url);
const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/pack-grant-cli.ts', ...process.argv.slice(2)], {
  cwd: fileURLToPath(tasks),
  stdio: 'inherit',
  windowsHide: true,
});
process.exitCode = result.status ?? 1;
