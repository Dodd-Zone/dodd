// `dodd status [--json]`: what runs for this workspace now. Read-only.
//
// Only a living answer counts: the dashboard's own /api/health, the supervisor's control port, an adapter's
// `status` verb, and OS process identities for the runner. A record on disk names nothing by itself, so a
// dead process, or another one that got its pid, never reads as running. The two records that are only read
// as history say so: a background runner that is gone, and why one gave up restarting.
//
// Exit code: 0 the dashboard answers for this workspace, 3 it does not, 2 the status could not be read
// (dodd.mjs: no workspace, a held launch adapter). A component that is down does not change the 0; it is
// in the list, and `healthy` is false in the JSON.
import fs from 'node:fs';
import { readJson } from '../../../packages/core-lib/src/scheduler-lease.mjs';
import { mcpPortSentence, plannedMcpPort } from '../../../packages/core-lib/src/mcp-ports.mjs';
import { probeMcp } from '../../../packages/core-lib/src/service-health.mjs';
import { askDashboard, backgroundFile, backgroundRecord, claimUnread, dashboardState, endedFile, endedNote, liveBackground } from './background.mjs';
import { processSnapshot, startedAtMs } from './dashboard-ownership.mjs';

export { startedAtMs };

export const EXIT_NOT_RUNNING = 3;
const OFF = new Set(['absent', 'disabled', 'not-probed', 'unknown']);
const GOOD = new Set(['ready', 'owner', 'standby', 'running', 'off']);
const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const row = (name, state, r = {}, detail = null) => ({ name, state, pid: int(r?.pid), port: int(r?.port), uptimeMs: int(r?.uptimeMs), detail });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };

/**
 * Whether a part's pid is still its own process. A free number is gone; a number another process has got
 * since is younger than the part says it has been up. Without `uptimeMs` there is nothing to compare: null.
 */
function proveParts(pids) {
  let rows = null;
  try { if (pids) rows = processSnapshot(); } catch { /* unread: nothing is proven */ }
  return (pid, uptimeMs) => {
    if (!alive(pid)) return false;
    const found = rows?.get(pid);
    if (uptimeMs === null || !found) return null;
    return startedAtMs(found) <= Date.now() - uptimeMs + 60_000;
  };
}

/** The parts an adapter reports about itself, checked field by field; null when it has no usable `status` verb. */
export function adapterComponents(report, prove = null) {
  if (report?.schema !== 'dodd.adapter-status/1' || !Array.isArray(report.components)) return null;
  const parts = report.components.slice(0, 20).filter((c) => /^[a-z][a-z0-9-]{0,30}$/.test(c?.name ?? '') && /^[a-z][a-z-]{0,20}$/.test(c?.state ?? ''));
  const check = prove ?? proveParts(parts.some((c) => int(c.pid) !== null));
  return parts.map((c) => {
    const own = int(c.pid) === null ? true : check(c.pid, int(c.uptimeMs));
    const detail = typeof c.detail === 'string' ? c.detail.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 120) : null;
    if (own === false) return row(c.name, 'stopped', { port: c.port }, detail);
    // A pid nothing proves is not shown as running.
    if (own === null && GOOD.has(c.state) && c.state !== 'off') return row(c.name, 'unknown', { port: c.port }, 'its process could not be proven (pid and uptimeMs)');
    return row(c.name, c.state, c, detail);
  });
}

/** What a background start left that says why nothing runs, or that cannot be read. */
function leftBehind(ws) {
  const notes = [];
  const record = backgroundRecord(ws);
  let live = true;
  try { live = !!liveBackground(ws); } catch { /* unproven: not called gone */ }
  if (record && !live) notes.push(`A background start left its claim (runner pid ${record.runner.pid}, port ${record.port}); its process is gone. See dodd logs.`);
  if (claimUnread(ws)) notes.push(`${backgroundFile(ws)} cannot be read.`);
  const note = readJson(endedFile(ws));
  if (fs.existsSync(endedFile(ws)) && (note?.schema !== 1 || typeof note.why !== 'string')) notes.push(`${endedFile(ws)}, the note why a background start gave up, cannot be read.`);
  return notes;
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
  if (found.state === 'left') status.note = `Its main process was killed, and its web server (pid ${found.pid}) still holds the port. It ends by itself within a few seconds; if it stays: dodd stop --port ${at}`;
  if (found.state === 'mcp') status.note = `Port ${at} serves a Dodd MCP server, not a dashboard.`;
  if (found.state === 'foreign') status.note = `Port ${at} is used by another program.`;
  if (found.state === 'silent') status.note = 'It can be a Dodd dashboard that is busy or still starting, or another program.';
  if (['stopped', 'unknown'].includes(status.state)) {
    const ended = status.state === 'stopped' ? endedNote(ws) : null;
    const notes = [status.note];
    if (ended?.port === at) notes.push(`Since ${ended.at}: ${ended.why}. See dodd logs, then dodd start --background.`);
    if (status.state === 'stopped') notes.push(...leftBehind(ws));
    status.note = notes.filter(Boolean).join(' ') || null;
    return status;
  }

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
    const report = await adapter(at); // the port Dodd runs on, not the one that was asked about
    const parts = adapterComponents(report);
    if (parts) status.components.push(...parts.filter((p) => !status.components.some((c) => c.name === p.name)));
    else if (report) status.components.push(row('adapter', 'unknown', {}, `its status report ${report.failed ?? 'is not in the dodd.adapter-status/1 form'}`));
    else status.note = `The launch adapter does not report its own parts (a tunnel, a gateway or a proxy, say); see dodd logs.`;
  }
  // Why the MCP server is not there: the dashboard knows the DODD_MCP_PORT it was started with, this shell may not.
  const mcp = health?.mcp;
  const taken = roles.mcp?.refused?.code === 'port-in-use' || mcp?.reason === 'not-dodd-mcp' || (mcp?.reason === 'http-error' && !roles.mcp) ? 'port-in-use' : mcp?.state === 'foreign' ? 'other-workspace' : null;
  if (strategy === 'standard' && !mcp?.live && (mcp?.portProblem || taken)) {
    const other = !mcp?.portProblem && taken === 'port-in-use' && (int(roles.mcp?.port) ?? mcpPort) && await askDashboard(ws, int(roles.mcp?.port) ?? mcpPort);
    status.note = mcpPortSentence(mcp?.portProblem ?? (other?.pid ? 'other-dashboard' : taken), int(roles.mcp?.port));
  }
  let background = null;
  try { background = liveBackground(ws); } catch { /* unproven: not reported */ }
  const unread = claimUnread(ws);
  status.mode = unread ? 'unknown' : background?.port === at ? 'background' : 'foreground';
  if (unread) {
    status.components.push(row('runner', 'unknown', {}, 'its claim cannot be read'));
    status.note = [status.note, `${unread} cannot be read, so it cannot be told how Dodd was started.`].filter(Boolean).join(' ');
  } else if (status.mode === 'background') {
    const { restarts, restarting, waitingFor } = background;
    if (typeof waitingFor === 'string') status.note = [status.note, `The dashboard ended unexpectedly; it is started again after this: ${waitingFor.slice(0, 80)}.`].filter(Boolean).join(' ');
    status.components.push(row('runner', 'running', { pid: background.runner.pid, uptimeMs: Math.max(0, Date.now() - Date.parse(background.startedAt)) },
      int(restarts) ? `restarts after a crash: ${restarts}` : null));
    if (restarting) status.note = [status.note, `The dashboard ended unexpectedly; restart ${int(restarting.n)} of ${int(restarting.of)} is under way.`].filter(Boolean).join(' ');
  } else if (backgroundRecord(ws)?.port === at && !background) {
    // A background start whose runner is gone while its dashboard runs on.
    status.mode = 'background';
    status.components.push(row('runner', 'stopped', {}, 'a crash is not restarted; dodd start --restart'));
  }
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
    s.running ? `Dodd runs at ${s.url}, ${s.mode === 'unknown' ? 'started in a way that cannot be told' : `started in the ${s.mode}`} (${s.strategy}).` : `Dodd is starting, or hangs: ${s.url} does not answer (${s.strategy}, ${s.mode}).`,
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
