// `dodd status [--json]`: what runs for this workspace now. Read-only.
//
// Only a living answer counts: the dashboard's own /api/health, the supervisor's control port, an adapter's
// `status` verb, and OS process identities for the runner. A record on disk names nothing by itself, so a
// dead process, or another one that got its pid, never reads as running.
//
// Exit code: 0 the dashboard answers for this workspace, 3 it does not, 2 the status could not be read
// (dodd.mjs: no workspace, a held launch adapter). A component that is down does not change the 0; it is
// in the list, and `healthy` is false in the JSON.
import { plannedMcpPort } from '../../../packages/core-lib/src/mcp-ports.mjs';
import { probeMcp } from '../../../packages/core-lib/src/service-health.mjs';
import { dashboardState, liveBackground } from './background.mjs';

export const EXIT_NOT_RUNNING = 3;
const OFF = new Set(['absent', 'disabled', 'not-probed', 'unknown']);
const GOOD = new Set(['ready', 'owner', 'standby', 'running', 'off']);
const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const row = (name, state, r = {}, detail = null) => ({ name, state, pid: int(r?.pid), port: int(r?.port), uptimeMs: int(r?.uptimeMs), detail });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };

/** The parts an adapter reports about itself, checked field by field; null when it has no usable `status` verb. */
export function adapterComponents(report) {
  if (report?.schema !== 'dodd.adapter-status/1' || !Array.isArray(report.components)) return null;
  return report.components.slice(0, 20).filter((c) => /^[a-z][a-z0-9-]{0,30}$/.test(c?.name ?? '') && /^[a-z][a-z-]{0,20}$/.test(c?.state ?? '')).map((c) => {
    const gone = int(c.pid) !== null && !alive(c.pid);
    const detail = typeof c.detail === 'string' ? c.detail.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 120) : null;
    return gone ? row(c.name, 'stopped', { port: c.port }, detail) : row(c.name, c.state, c, detail);
  });
}

export async function collectStatus({ ws, port, strategy, env, adapter = null }) {
  const { httpJson, readStatus } = await import('./service-supervisor.mjs');
  let found = await dashboardState(ws, port);
  if (found.state === 'elsewhere') found = { ...await dashboardState(ws, found.port), port: found.port };
  const at = found.port ?? port;
  const running = found.answers === true;
  const status = { schema: 'dodd.status/1', workspace: ws, state: running ? 'running' : ['starting', 'running'].includes(found.state) ? 'not-answering' : found.state === 'silent' ? 'unknown' : 'stopped',
    running, healthy: false, url: `http://localhost:${at}`, port: at, strategy, mode: null, components: [], note: null };
  if (found.state === 'other') status.note = `Port ${at} serves the dashboard of another workspace.`;
  if (found.state === 'foreign') status.note = `Port ${at} is used by another program.`;
  if (found.state === 'silent') status.note = 'It can be a Dodd dashboard that is busy or still starting, or another program.';
  if (['stopped', 'unknown'].includes(status.state)) return status;

  const answer = running ? await httpJson(at, '/api/health', { timeoutMs: 15_000, headers: { host: `127.0.0.1:${at}` } }) : null;
  const health = answer?.body?.schema === 'dodd.health/1' ? answer.body.roles : null;
  const live = await readStatus(ws);
  // A copied folder also carries the address and token of the original's supervisor, and its answer names no
  // workspace: only one that runs the dashboard on this port is this workspace's.
  const roles = live?.source === 'control' && live.roles?.web?.port === at ? live.roles : {};
  const supervised = (name, r) => row(name, r.unhealthy ? 'unhealthy' : r.state, r, r.refused?.code ?? null);
  // The three every install has: from the supervisor when it runs them, else from the dashboard's own report.
  const mcpPort = plannedMcpPort(env, at);
  const mcpPid = int(health?.mcp?.pid);
  const ports = { dashboard: at, mcp: mcpPid && mcpPort && (await probeMcp(mcpPort, ws)).pid === mcpPid ? mcpPort : null };
  for (const [name, role] of [['dashboard', 'web'], ['mcp', 'mcp'], ['scheduler', 'scheduler']]) {
    const seen = health?.[role];
    if (roles[role]) status.components.push(supervised(name, roles[role]));
    else if (seen) {
      const state = role === 'web' ? 'ready' : OFF.has(seen.state) ? 'off' : seen.state;
      status.components.push(row(name, state, state === 'off' ? {} : { ...seen, port: ports[name] }, state === 'owner' ? null : seen.reason ?? null));
    } else status.components.push(row(name, name === 'dashboard' ? (running ? 'ready' : 'not-answering') : 'unknown', name === 'dashboard' && running ? found : {}));
  }
  for (const [name, r] of Object.entries(roles)) if (!['web', 'mcp', 'scheduler'].includes(name)) status.components.push(supervised(name, r));

  if (adapter) {
    const parts = adapterComponents(await adapter());
    if (parts) status.components.push(...parts.filter((p) => !status.components.some((c) => c.name === p.name)));
    else status.note = `The launch adapter does not report its own parts (a tunnel, a gateway or a proxy, say); see dodd logs.`;
  }
  let background = null;
  try { background = liveBackground(ws); } catch { /* unproven: not reported */ }
  status.mode = background?.port === at ? 'background' : 'foreground';
  if (status.mode === 'background') status.components.push(row('runner', 'running', { pid: background.runner.pid, uptimeMs: Math.max(0, Date.now() - Date.parse(background.startedAt)) }));
  status.healthy = running && status.components.every((c) => GOOD.has(c.state));
  return status;
}

export function uptime(ms) {
  if (ms === null) return '-';
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}

export function statusText(s) {
  if (s.state === 'unknown') return `Cannot tell whether Dodd runs for this workspace: port ${s.port} is in use, but nothing answered there in time.\n${s.note}`;
  if (s.state === 'stopped') return [`Dodd does not run for this workspace (port ${s.port}).`, ...(s.note ? [s.note] : [])].join('\n');
  const table = [['COMPONENT', 'STATE', 'PID', 'PORT', 'UPTIME', ''], ...s.components.map((c) => [c.name, c.state, c.pid ?? '-', c.port ?? '-', uptime(c.uptimeMs), c.detail ?? ''])]
    .map((r) => r.map(String));
  const width = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
  const bad = s.components.filter((c) => !GOOD.has(c.state)).map((c) => `${c.name} ${c.state}`);
  return [
    s.running ? `Dodd runs at ${s.url}, started in the ${s.mode} (${s.strategy}).` : `Dodd is starting, or hangs: ${s.url} does not answer (${s.strategy}, ${s.mode}).`,
    '',
    ...table.map((r) => `  ${r.map((v, i) => v.padEnd(width[i])).join('  ')}`.trimEnd()),
    '',
    s.healthy ? 'Health: ok' : `Health: ${bad.join(', ') || 'no answer'}`,
    ...(s.note ? [s.note] : []),
  ].join('\n');
}

export async function statusCommand({ json, ...options }) {
  const status = await collectStatus(options);
  console.log(json ? JSON.stringify(status, null, 2) : statusText(status));
  return status.running ? 0 : EXIT_NOT_RUNNING;
}
