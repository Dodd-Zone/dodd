// doctor.mjs section 10 "Dashboard": is the dashboard for this workspace running?
// Factored out so doctor-dashboard.selftest.mjs can drive it with a stub fetch.
//
// A staging copy (staging.mjs) is served on STAGING_PORT, never on the prod port:
// probing 38472 there finds the prod dashboard, which serves another workspace.
import path from 'node:path';
import { PROD_PORT, copyPort } from './staging.mjs';
import { parseLaunchPort } from './launch-port.mjs';

/** The port doctor probes for a workspace of this role ('prod', 'dev' or 'staging'). A
 *  staging copy answers on the port it was refreshed or started with (`ws` names it),
 *  not always on STAGING_PORT. An explicit `selected` port (see selectedDashboardPort)
 *  wins for any role: a second install on another port is probed there, not on prod's. */
export const dashboardPort = (role, ws, selected) => selected ?? (role === 'staging' ? copyPort(ws) : PROD_PORT);

/** The port the user selected for doctor: `--port <n>` or `--port=<n>`, else
 *  DODD_DASHBOARD_PORT (the same two `dodd start` reads); undefined when neither is set.
 *  Throws Error('invalid-port') for a bad value. */
export function selectedDashboardPort(argv = [], env = process.env, role = 'prod') {
  const given = argv.some((a) => a === '--port' || a.startsWith('--port='));
  // A staging copy honours only an explicit --port: every process a dashboard starts inherits that
  // dashboard's DODD_DASHBOARD_PORT, which would point a staging doctor at prod.
  if (role === 'staging') env = {};
  const fromEnv = env.DODD_DASHBOARD_PORT !== undefined && env.DODD_DASHBOARD_PORT !== '';
  return given || fromEnv ? parseLaunchPort(argv, env).port : undefined;
}

const sameDir = (a, b) => !!a && !!b && path.resolve(a).replace(/[\\/]+$/, '').toLowerCase() === path.resolve(b).replace(/[\\/]+$/, '').toLowerCase();

/**
 * Probe `http://127.0.0.1:<port>/api/workspace-config` and judge it for `ws`.
 * Returns { result: 'ok' | 'fail' | 'skip', detail }, the row doctor adds as 'running'.
 * `staging` changes only the line shown when nothing answers.
 */
export async function checkDashboard({ port, ws, fetch: get = globalThis.fetch, staging = false, samePath = sameDir, timeoutMs = 2000 }) {
  try {
    const res = await get(`http://127.0.0.1:${port}/api/workspace-config`, { signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.json().catch(() => null);
    // { path: <the workspace config file it reads>, error }
    const served = body?.path ? path.dirname(body.path) : null;
    if (!res.ok) return { result: 'fail', detail: `http ${res.status} from /api/workspace-config` };
    if (served && !samePath(served, ws)) return { result: 'fail', detail: `it serves ${served}, not this workspace` };
    if (body?.error) return { result: 'fail', detail: `config error: ${body.error}` };
    return { result: 'ok', detail: `http://localhost:${port}` };
  } catch {
    return { result: 'skip', detail: staging ? `nothing on the staging port ${port} (staging.mjs start)` : 'not running (start.bat)' };
  }
}

/**
 * Read `/api/health` (dodd.health/1) and judge the scheduler: the row doctor adds as
 * 'scheduler'. { result: 'ok' | 'info' | 'warn' | 'skip', detail }. A dashboard
 * from before /api/health answers 404: skipped, not failed.
 */
export async function checkSchedulerHealth({ port, fetch: get = globalThis.fetch, timeoutMs = 3000 }) {
  let body;
  try {
    const res = await get(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 404) return { result: 'skip', detail: 'this dashboard has no /api/health (core before the scheduler lease)' };
    body = await res.json().catch(() => null);
    if (!res.ok || body?.schema !== 'dodd.health/1') return { result: 'warn', detail: `unexpected /api/health answer (http ${res.status})` };
  } catch {
    return { result: 'skip', detail: 'the dashboard did not answer /api/health' };
  }
  const s = body.roles?.scheduler ?? {};
  const owner = s.lease?.ownerPid ? ` (lease owner pid ${s.lease.ownerPid})` : '';
  if (body.mode === 'supervised') {
    if (s.state === 'ready' && (s.lease?.state === 'unreadable' || (s.standby && !s.lease?.ownerLive))) {
      return { result: 'warn', detail: `supervised scheduler on standby, nobody dispatches (lease ${s.lease?.state ?? 'unknown'})` };
    }
    return s.state === 'ready' ? { result: 'ok', detail: `supervised, ready, pid ${s.pid}${owner}` } : { result: 'warn', detail: `supervised scheduler ${s.state}${s.refused ? `: ${s.refused}` : ''}${owner}` };
  }
  switch (s.state) {
    case 'owner':
      return { result: 'ok', detail: `dispatching in the dashboard (pid ${s.pid})` };
    case 'standby':
      return s.live
        ? { result: 'ok', detail: `standby: another scheduler (pid ${s.pid}) dispatches for this workspace` }
        : { result: 'warn', detail: `standby, nobody dispatches: ${s.message ?? s.reason}` };
    case 'disabled':
      return { result: 'info', detail: 'off in this dashboard (DODD_SCHEDULER=0)' };
    default:
      return { result: 'warn', detail: `${s.state ?? 'unknown'}: ${s.message ?? s.reason ?? 'no detail'}` };
  }
}
