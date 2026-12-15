// One stock launcher port. PORT belongs to Next; DODD_DASHBOARD_PORT carries the
// selected value through shims/restarts that may not forward argv.
export const DEFAULT_DASHBOARD_PORT = 38472;

export function parseLaunchPort(argv = [], env = process.env) {
  let selected;
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg !== '--port' && !arg.startsWith('--port=')) { args.push(arg); continue; }
    if (selected !== undefined) throw new Error('invalid-port');
    selected = arg === '--port' ? argv[++i] : arg.slice(7);
    if (typeof selected !== 'string' || !/^\d+$/.test(selected)) throw new Error('invalid-port');
  }
  const raw = selected ?? env.DODD_DASHBOARD_PORT ?? String(DEFAULT_DASHBOARD_PORT);
  if (!/^\d+$/.test(raw)) throw new Error('invalid-port');
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid-port');
  return { port, args };
}

export function dashboardEnvironment(env, port) {
  return { ...env, DODD_DASHBOARD_PORT: String(port), PORT: String(port),
    ...(!env.DODD_DIST_DIR && port !== DEFAULT_DASHBOARD_PORT ? { DODD_DIST_DIR: `.next-port-${port}` } : {}) };
}

export const nextDashboardArgs = (port) => ['dev', '-H', '127.0.0.1', '-p', String(port)];
