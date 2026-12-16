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

// dist (packages/core-lib/src/core-dist.mjs): a release artifact has one build, `.next`,
// on every port; a per-port or custom dist folder would hold no build there. DODD_CORE_DIST
// carries the launcher's decision to the web process, so /api/health reports it.
export function dashboardEnvironment(env, port, dist = 'source') {
  if (dist === 'artifact') return { ...env, DODD_DASHBOARD_PORT: String(port), PORT: String(port), DODD_DIST_DIR: '.next', DODD_CORE_DIST: 'artifact' };
  return { ...env, DODD_DASHBOARD_PORT: String(port), PORT: String(port), DODD_CORE_DIST: 'source',
    ...(!env.DODD_DIST_DIR && port !== DEFAULT_DASHBOARD_PORT ? { DODD_DIST_DIR: `.next-port-${port}` } : {}) };
}

/** `next dev` from a source tree; `next start` on the shipped build of a release artifact. */
export const nextDashboardArgs = (port, dist = 'source') => [dist === 'artifact' ? 'start' : 'dev', '-H', '127.0.0.1', '-p', String(port)];
