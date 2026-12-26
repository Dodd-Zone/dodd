// `dodd logs [-f] [--lines <n>] [--component <name>]`.
//   0 printed, 1 no log yet, 2 wrong arguments or no such component (dodd.mjs maps the errors).
import fs from 'node:fs';
import path from 'node:path';
import { backgroundRecord } from './background.mjs';
import { stateDirOf } from './legacy-names.mjs';
import { logDirOf, printLog, startLogs } from './start-log.mjs';

const DEFAULT_LINES = 50;
// The supervisor writes one log per role (service-supervisor.mjs); a pack service's role is pack-<id>.
const ROLES = { dashboard: 'web', mcp: 'mcp', scheduler: 'scheduler' };

export function parseLogsArgs(args) {
  const options = { follow: false, lines: DEFAULT_LINES, component: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-f' || a === '--follow') options.follow = true;
    else if (a === '--lines' && /^\d{1,6}$/.test(args[i + 1] ?? '')) options.lines = Number(args[++i]);
    else if (a === '--component' && args[i + 1] && !args[i + 1].startsWith('-')) options.component = args[++i];
    else throw new Error('invalid-logs-arguments');
  }
  return options;
}

export function components(dir) {
  let packs = [];
  try { packs = fs.readdirSync(dir).map((n) => /^(pack-[a-z0-9-]+)\.log$/.exec(n)?.[1]).filter(Boolean); } catch { /* no logs yet */ }
  return [...Object.keys(ROLES), ...packs.sort()];
}

/** `strategy()` is asked only for --component: the plain log needs no launch strategy, so a held pack does not hide it. */
export async function logsCommand({ ws, options, strategy, write = (x) => process.stdout.write(x), warn = console.error, signal = null }) {
  const dir = logDirOf(ws);
  let list = () => startLogs(dir).map((f) => f.file);
  if (options.component) {
    const { name } = await strategy();
    if (name !== 'standard') {
      warn(`The launch strategy '${name}' has no log per component; everything it prints is in one log: dodd logs`);
      return 2;
    }
    const known = components(dir);
    if (!known.includes(options.component)) {
      warn(`Unknown component '${options.component}'. Components: ${known.join(', ')}.`);
      return 2;
    }
    const file = path.join(dir, `${ROLES[options.component] ?? options.component}.log`);
    list = () => [`${file}.1`, file].filter((f) => fs.existsSync(f));
  }
  // What `dodd open`, and with it `dodd setup`, started (action-runtime.mjs). Only named: not every secret in it is masked.
  const opened = path.join(stateDirOf(ws), 'dashboard.log');
  const openedLog = fs.statSync(opened, { throwIfNoEntry: false })?.size
    ? ` A dashboard that dodd setup or dodd open started writes to ${opened}; its parts: dodd logs --component dashboard, mcp or scheduler.` : '';
  if (!list().length) {
    warn(options.component ? `No log for ${options.component} yet: ${path.join(dir, '')} has none.`
      : openedLog ? `No log of a background start yet.${openedLog}`
      : 'No log yet. dodd start --background writes one; a dashboard started with dodd start prints in its own window.');
    if (!options.follow) return 1;
  } else if (!options.component && !backgroundRecord(ws)) {
    warn('Dodd does not run in the background now. This is the log of the last background start.' + openedLog);
  }
  // `dodd logs | head`: the reader is done, so is this.
  process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); });
  let print = write, masker = null;
  if (options.component) {
    // The supervisor masks its role logs with fewer rules than this log has: people share both.
    const { lineMasker, secretValues } = await import('./log-mask.mjs');
    masker = lineMasker((line) => write(`${line}\n`), { secrets: secretValues(process.env) });
    print = (x) => masker.push(Buffer.from(x));
  }
  await printLog({ list, lines: options.lines, follow: options.follow, write: print, signal });
  masker?.end();
  return 0;
}
