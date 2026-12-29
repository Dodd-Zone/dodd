#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { installPath } from './lib/versions.mjs';
import { isStagingWorkspace, MARKER, PROD_PORT, pidAlive, readServing } from './lib/staging.mjs';
import { configFileOf } from './lib/legacy-names.mjs';
import { HeldLaunchAdapterError, launchStrategy, launcherSentence } from './lib/launch-strategy.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { available, hostTools, listening, noBrowser, openLocal, pnpmVersion, run, runNode } from './lib/action-runtime.mjs';
import { adapterAction, adapterStatus } from './adapter-action.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { withoutMcpBridgeCredentials } from '../../packages/core-lib/src/mcp-bridge-env.mjs';
import { coreDist } from '../../packages/core-lib/src/core-dist.mjs';
import { windowsPowerShell } from '../../packages/core-lib/src/program-paths.mjs';
import { dashboardEnvironment, parseLaunchPort } from './lib/launch-port.mjs';
import { conflictingDashboardPort, inspectDashboardOwner, liveDashboardClaim, unseenOwnerHint } from './lib/dashboard-ownership.mjs';
import { alreadyRunning, askDashboard, startBackground, stopBackground, takeStartFlags } from './lib/background.mjs';
import { logsCommand, parseLogsArgs } from './lib/logs-command.mjs';
import { statusCommand } from './lib/status-command.mjs';
import { COMMANDS, commandHelp, generalHelp, rowOf, unknownCommand, usageProblem, valueProblem } from './lib/command-options.mjs';
import { mcpEnvironmentFor, mcpPortProblem, mcpPortSentence, plannedMcpPort } from '../../packages/core-lib/src/mcp-ports.mjs';
import { probeMcp } from '../../packages/core-lib/src/service-health.mjs';

const self = fileURLToPath(new URL('../../', import.meta.url));
const { actions: scripts, hooks } = JSON.parse(fs.readFileSync(new URL('./lib/action-registry.json', import.meta.url), 'utf8'));
const sync = { 'claude-code': 'claude-sync', codex: 'codex-sync', antigravity: 'agy-sync' };
const actions = Object.keys(scripts);

function parse(action, argv) {
  const end = argv.indexOf('--');
  const flags = argv.slice(0, end < 0 ? argv.length : end);
  const options = { plan: flags.includes('--plan'), json: flags.includes('--json'), args: [] };
  for (let i = 0; i < flags.length; i++) {
    const a = flags[i];
    if (a === '--plan' || (a === '--json' && options.plan)) continue;
    // staging --core selects the checkout to serve, not the CLI installation.
    if (a === '--ws' || (a === '--core' && action !== 'staging')) {
      const value = flags[++i];
      if (!value || value.startsWith('--') || options[a.slice(2)]) throw new Error('invalid-path-option');
      options[a.slice(2)] = path.resolve(value);
    } else options.args.push(a);
  }
  if (end >= 0) options.args.push(...argv.slice(end));
  return options;
}
function workspace(core, explicit) {
  const selected = explicit || process.env.DODD_HOME;
  if (selected) return path.resolve(selected);
  return [process.cwd(), path.resolve(core, '../dodd')].find(p => fs.existsSync(configFileOf(p)));
}
const knownErrors = new Set(['unsupported-platform', 'invalid-path-option', 'invalid-port', 'unreadable-workspace-config',
  'invalid-launch-adapter', 'invalid-launch-strategy', 'invalid-adapter-path', 'staging-refuses-launch-adapter',
  'custom-launcher-use-workspace-shim', 'unsupported-action', 'unsupported-harness-mode', 'workspace-required',
  'missing-prerequisite', 'invalid-staging-marker', 'staging-requires-staging-action', 'staging-not-serving',
  'invalid-start-arguments', 'doctor-fetch-needs-direct-command', 'invalid-adapter-arguments', 'invalid-open-path',
  'invalid-arguments', 'invalid-rollback-arguments', 'invalid-logs-arguments', 'invalid-status-arguments']);

/** The next step for a person, beside the report that programs read. */
const sentences = {
  'unreadable-workspace-config': (ws) => `${configFileOf(ws)} can't be read, probably a typo in the YAML. \`dodd doctor\` names the line.`,
  'missing-prerequisite': (ws, report) => `Missing: ${report.prerequisites.filter((p) => !p.available).map((p) => p.name).join(', ')}. Install it, then run this again. Nothing was changed.`,
};
/** A pack's adapter starts and stops this workspace, with options of its own. */
function hasAdapter(ws) {
  let text;
  try { text = fs.readFileSync(configFileOf(ws), 'utf8'); } catch { return false; }
  // Read as launchStrategy reads it; a config with a typo is only searched for the line.
  try { return yamlLib(self).parse(text)?.launch !== undefined; } catch { return /^\uFEFF?launch\s*:/m.test(text); }
}
/** Why the MCP server will not run beside a stock dashboard on `port`, in a sentence, or null; asked before the start. */
async function mcpTrouble(ws, port) {
  const problem = mcpPortProblem(process.env, port);
  if (problem) return mcpPortSentence(problem);
  const at = process.env.DODD_MCP_HTTP === '0' ? null : plannedMcpPort(process.env, port);
  if (at === null || !(await listening(at))) return null;
  const found = await probeMcp(at, ws, { timeoutMs: 2000 }); // one that already serves this workspace is used
  // Asked again: a server that was just ending has left the port by now.
  if (found.live || !(await listening(at))) return null;
  if (found.state === 'foreign') return mcpPortSentence('other-workspace', at);
  return mcpPortSentence((await askDashboard(ws, at))?.pid ? 'other-dashboard' : 'port-in-use', at);
}
/** What is wrong with what was typed, or null; asked before anything else is read or started. */
function typedWrong(name, argv) {
  const problem = usageProblem(name, argv);
  if (!problem || !COMMANDS[name].adapter) return problem;
  let options;
  try { options = parse(name, argv); } catch { return problem; }
  const ws = workspace(installPath(options.core || process.env.DODD_CORE || self), options.ws);
  return ws && hasAdapter(ws) ? null : problem;
}
/** launchStrategy, but a typo in the config keeps nobody from stopping or seeing their own dashboard: whose it is is proven without it. */
async function strategyOf(action, ws, core) {
  // A typo does not hide that a pack's adapter starts and stops this workspace: the stock stop cannot answer for it.
  try { return await launchStrategy(ws, core); } catch (e) {
    if (e.message !== 'unreadable-workspace-config' || !['stop', 'status'].includes(action) || hasAdapter(ws)) throw e;
    console.error(sentences[e.message](ws));
    return { name: isStagingWorkspace(ws) ? 'staging' : 'standard' };
  }
}

/** `open --path <page>`: a dashboard page such as /review/lessons?lesson=<id>. Only
 *  characters that are safe on a cmd.exe start line (no | ^ % < > " or spaces), `:` only in
 *  the query (?item=question:<id>), and one & between two values of the query, which
 *  openerArgs puts in quotes there. */
export const OPEN_PATH_RE = /^\/(?!\/)(?:[A-Za-z0-9/_.=?#-]|(?<=\?[^#]*):){0,200}(?:(?<=\?[\w./:=-]+)&[\w-]+=[\w./:-]{0,200})?$/;
function openPath(args) {
  const i = args.indexOf('--path');
  if (i < 0) return '';
  const value = args[i + 1];
  if (!value || !OPEN_PATH_RE.test(value)) throw new Error('invalid-open-path');
  args.splice(i, 2);
  return value;
}

export async function main(input) {
  // These global options can precede the command as well as follow it.
  const prefix = [];
  let offset = 0;
  while (['--ws', '--core', '--port', '--plan', '--json'].includes(input[offset]) || input[offset]?.startsWith('--port=')) {
    const key = input[offset++]; prefix.push(key);
    if (['--ws', '--core', '--port'].includes(key)) prefix.push(input[offset++]);
  }
  const [action, ...tail] = input.slice(offset);
  const argv = [...prefix, ...tail];
  if (!action || action === '--help' || action === '-h') { console.log(generalHelp()); return action ? 0 : 2; }
  // Reads one file and nothing of the install, so it needs no workspace and no plan.
  if (action === 'setting-names') return (await import('./setting-names.mjs')).main(tail);
  const typed = argv.slice(0, argv.includes('--') ? argv.indexOf('--') : argv.length);
  const planned = typed.includes('--plan');
  const wrong = (problem, help) => { console.error(`${problem}\n\n${help}`); return 2; };
  if (!actions.includes(action) && !planned) return wrong(unknownCommand(action), generalHelp());
  const name = rowOf(action, argv);
  if (actions.includes(action) && (typed.includes('--help') || (typed.includes('-h') && !COMMANDS[name].passes))) { console.log(commandHelp(name)); return 0; }
  const problem = actions.includes(action) ? typedWrong(name, argv) : null;
  if (problem && !planned) return wrong(problem, commandHelp(name));
  const badValue = actions.includes(action) && !planned ? valueProblem(name, argv) : null;
  if (badValue) return wrong(badValue, commandHelp(name));
  const report = { action: actions.includes(action) ? action : null, platform: process.platform, arch: process.arch,
    strategy: null, prerequisites: [], status: 'ready' };
  let options;
  let execute;
  let launcher = null;
  const need = (name, ok, version) => { report.prerequisites.push({ name, available: !!ok, ...(version && { version }) }); };
  try {
    options = parse(action, argv);
    if (!report.action) throw new Error('unsupported-action');
    // Programs read the plan: they get a code, not the help.
    if (problem) { report.reason = problem; throw new Error({ start: 'invalid-start-arguments', stop: 'invalid-start-arguments', logs: 'invalid-logs-arguments', status: 'invalid-status-arguments' }[action] ?? 'invalid-arguments'); }
    if (action === 'start') takeStartFlags([...options.args]); // refuses before it says that Dodd starts
    // Something to read at once: the config, the pack gate and the adapter's check all take a moment.
    // `--plan` and `--json` output is read by programs.
    if (action === 'start' && !options.plan && !options.json) console.log('Starting Dodd');
    const tools = hostTools(process.platform, process.arch);
    // setup sets up the core it runs from (or an explicit --core), never a DODD_CORE left in the shell.
    const core = installPath(options.core || (action === 'setup' ? null : process.env.DODD_CORE) || self);
    const ws = workspace(core, options.ws);
    const args = [...options.args];
    const env = { ...process.env, DODD_CORE: core, ...(ws && { DODD_HOME: ws }) };
    const childEnv = withoutMcpBridgeCredentials(env);
    const script = name => path.join(core, 'ops/scripts', name + '.mjs');
    const backend = (name, file, forwarded, child = childEnv) => {
      report.strategy = name;
      need('backend', fs.statSync(file, { throwIfNoEntry: false })?.isFile());
      execute = () => runNode(file, forwarded, child);
    };
    need('node>=22', Number(process.versions.node.split('.')[0]) >= 22, process.versions.node);
    // setup makes the workspace, so it may not exist yet; it takes only an explicit --ws, never DODD_HOME.
    if (action !== 'setup' && (['start', 'stop', 'open', 'update', 'rollback', 'doctor', 'task-get', 'pack-grant', 'packs', 'logs', 'log', 'status'].includes(action) || ws)) {
      if (!ws || !fs.statSync(ws, { throwIfNoEntry: false })?.isDirectory()) throw new Error('workspace-required');
    }
    if (action === 'setup') {
      backend('setup', script('setup'), ['--core', core, ...(options.ws ? ['--ws', options.ws] : []), ...args]);
    } else if (action === 'sync') {
      const host = args.shift();
      if (!Object.hasOwn(sync, host)) {
        if (options.plan) throw new Error('unsupported-harness-mode');
        const lead = host && !host.startsWith('-') ? `Dodd does not know the program "${host}".` : 'Name the program to connect.';
        console.error(`${lead} Type one of: ${Object.keys(sync).map((h) => `dodd sync ${h}`).join(', ')}.`);
        return 2;
      }
      backend(sync[host], script(sync[host]), ['--core', core, ...(ws ? ['--ws', ws] : []), ...args]);
    } else if (action === 'hook') {
      const [host, mode] = args.splice(0, 2);
      if (!Object.hasOwn(hooks, host) || !Object.hasOwn(hooks[host], mode)) throw new Error('unsupported-harness-mode');
      const handler = hooks[host][mode];
      const prefix = ['git-guard', 'model-advisor', 'verify', 'checkpoint'].includes(mode) ? [] : [mode];
      backend(handler, path.join(core, 'plugins/dodd/hooks', handler + '.mjs'), [...prefix, ...args, ...(host !== 'claude-code' && ws ? ['--ws', ws] : [])]);
    } else if (action === 'logs') {
      const logs = parseLogsArgs(args);
      report.strategy = 'logs';
      execute = () => logsCommand({ ws, options: logs, strategy: () => launchStrategy(ws, core) });
    } else if (action === 'status') {
      const strategy = await strategyOf(action, ws, core);
      report.strategy = strategy.name;
      const { port: asked, args: rest } = parseLaunchPort(args, strategy.entry || strategy.name === 'staging' ? {} : env);
      if (rest.some(a => a !== '--json')) throw new Error('invalid-status-arguments');
      const port = strategy.name === 'staging' ? JSON.parse(fs.readFileSync(path.join(ws, MARKER))).port : asked;
      report.port = port;
      execute = () => statusCommand({ ws, port, strategy: strategy.name, env, json: rest.length > 0,
        adapter: strategy.entry ? (at) => adapterStatus({ entry: strategy.entry, ws, core, port: at, env }) : null });
    } else if (['start', 'stop', 'open', 'update'].includes(action)) {
      if (!fs.existsSync(configFileOf(ws)) && !fs.existsSync(path.join(ws, 'content'))) throw new Error('workspace-required');
      const flags = action === 'start' ? takeStartFlags(args) : null;
      if (flags?.background) report.background = true;
      const startArgs = [...args];
      const page = action === 'open' ? openPath(args) : '';
      if (page) report.path = page;
      const strategy = await strategyOf(action, ws, core);
      report.strategy = strategy.name;
      const selected = parseLaunchPort(args, strategy.entry || strategy.name === 'staging' ? {} : env);
      let port = selected.port;
      report.port = port;
      if (!strategy.entry && strategy.name !== 'staging') {
        args.splice(0, args.length, ...selected.args);
        Object.assign(env, dashboardEnvironment(env, port));
        Object.assign(childEnv, dashboardEnvironment(childEnv, port));
        // A second install on another port gets its own MCP port too (the dashboard port + 2, or an explicit
        // DODD_MCP_PORT), bound to that dashboard with DODD_MCP_PORT_FOR: a value bound to another install's
        // dashboard (inherited from its environment) is dropped. lib: core-lib/mcp-ports.mjs.
        for (const e of [env, childEnv]) {
          const next = mcpEnvironmentFor(e, port);
          for (const k of ['DODD_MCP_PORT', 'DODD_MCP_PORT_FOR']) { if (k in next) e[k] = next[k]; else delete e[k]; }
        }
        if (action !== 'stop') report.mcpPort = plannedMcpPort(env, port) ?? 'none';
      }
      const app = path.join(core, 'apps/control-plane');
      if (strategy.name === 'staging') {
        if (action === 'update') throw new Error('staging-requires-staging-action');
        const marker = JSON.parse(fs.readFileSync(path.join(ws, MARKER)));
        if (!path.isAbsolute(marker.from ?? '') || !Number.isInteger(marker.port) || marker.port === PROD_PORT ||
            marker.port < 1 || marker.port > 65535 || args.length) throw new Error('invalid-staging-marker');
        port = marker.port;
        report.port = port;
        if (action === 'start' || action === 'stop') {
          backend('staging', script('staging'), [action, '--ws', marker.from, '--org', path.dirname(marker.from), '--port', String(port)]);
        } else {
          const serving = readServing(ws);
          if (serving?.port !== port || !pidAlive(serving.pid)) throw new Error('staging-not-serving');
        }
      } else if (action === 'update') {
        if (args.includes('--launch-adapter')) throw new Error('invalid-adapter-arguments');
        if (strategy.entry) {
          need('adapter-callback', fs.existsSync(script('adapter-action')));
        } else {
          const shim = path.join(ws, process.platform === 'win32' ? 'start.bat' : 'start.sh');
          let runnable = false;
          try { fs.accessSync(shim, fs.constants.X_OK); runnable = fs.statSync(shim).isFile(); } catch { /* unavailable */ }
          need('workspace-restart-shim', runnable);
        }
        backend('update/' + strategy.name, script('update'), ['--ws', ws, '--core', core,
          '--port', String(port),
          ...(strategy.entry ? ['--launch-adapter', strategy.name] : []), ...selected.args]);
      } else if (strategy.entry) {
        if (args.some(a => ['--ws', '--core', '--build-if-idle'].includes(a))) throw new Error('invalid-adapter-arguments');
        execute = () => adapterAction({ ...strategy, verb: action, ws, core, port, args, env });
      } else {
        if (args.length) throw new Error('invalid-start-arguments');
        const windows = process.platform === 'win32';
        const stopMjs = path.join(app, 'stop-running.mjs');
        const stopPs1 = path.join(app, 'stop-running.ps1');
        const stop = windows ? (fs.existsSync(stopMjs) ? stopMjs : stopPs1) : stopMjs;
        need('dashboard-stopper', fs.existsSync(stop));
        const stopOwned = () => stop.endsWith('.ps1') ? run(windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', stop, '-Port', String(port), '-Ws', ws], { env: childEnv })
          : runNode(stop, ['--port', String(port), '--ws', ws], childEnv);
        if (action === 'stop') {
          // The stop half of start: this workspace's owned dashboard on the selected port, nothing else.
          execute = async (background = false) => {
            // This workspace's dashboard on another port (its launcher's claim), or null.
            const elsewhere = () => { try { return conflictingDashboardPort(ws, port); } catch { return null; } };
            // Nothing listens: nothing is stopped, not even pack services (they may belong to a dashboard elsewhere).
            if (!(await listening(port))) {
              // Its launcher runs without a dashboard that answers: ask its supervisor. A background start is ended after this.
              if (liveDashboardClaim(ws)?.port === port) {
                const status = stopOwned();
                for (let i = 0; !background && !status && i < 50 && liveDashboardClaim(ws); i++) await sleep(200);
                const left = background || status ? null : liveDashboardClaim(ws);
                if (left) console.error(`The Dodd launcher (pid ${left.owner.pid}) is still starting its dashboard. Stop it with Ctrl+C in its window.${unseenOwnerHint(ws)}`);
                else if (!background && !status) console.log(`Stopped the Dodd launcher for port ${port} (${ws}).`);
                return left ? 2 : status;
              }
              if (background) return 1;
              const other = elsewhere();
              console.log(other === null ? `Nothing listens on port ${port}: no dashboard to stop.`
                : `Nothing listens on port ${port}. This workspace's dashboard runs on port ${other}: dodd stop --port ${other}${unseenOwnerHint(ws)}`);
              return 0;
            }
            // A port of this workspace's supervisor that is not its dashboard's (the MCP role's, say) stops that supervisor.
            const dashboardPort = elsewhere();
            const status = stopOwned();
            if (status) return status;
            console.log(dashboardPort === null ? `Stopped the Dodd dashboard on port ${port} (${ws}).`
              : `Stopped this workspace's Dodd supervisor through port ${port}, with its dashboard on port ${dashboardPort} (${ws}).`);
            return 0;
          };
        } else {
          need('dashboard-preparation', fs.existsSync(script('start-dashboard')));
          execute = () => stopOwned() || runNode(script('start-dashboard'), ['--port', String(port)], env);
        }
      }
      if ((!strategy.entry && strategy.name !== 'staging') || action === 'update') {
        if (!strategy.entry || process.platform === 'win32') {
          for (const bin of tools.stop) need(path.basename(bin), available(bin, env));
        }
        // A release artifact starts without an install (start-dashboard.mjs) and updates to another
        // verified artifact (upgrade.mjs, lib/versions.mjs prepareArtifactVersion): no pnpm, no git.
        if (action !== 'stop' && coreDist(core) !== 'artifact') {
          const version = pnpmVersion(core, env);
          need('pnpm', version, version);
        }
        if (action === 'update' && coreDist(core) !== 'artifact') need('git', available(process.platform === 'win32' ? 'git.exe' : 'git', env));
      }
      if (action === 'stop') {
        const stop = execute;
        execute = () => stopBackground({ ws, port, stop });
      }
      if (action === 'start') {
        const launch = execute;
        // A staging copy's port is in its marker, never an argument.
        const stop = () => main(['stop', '--ws', ws, '--core', core, ...(strategy.name === 'staging' ? [] : ['--port', String(port)])]);
        execute = async () => {
          if (flags.restart) { const status = await stop(); if (status) return status; }
          const running = await alreadyRunning(ws, port);
          if (running !== null) return running;
          const trouble = strategy.name === 'standard' ? await mcpTrouble(ws, port) : null;
          // The start that the background runner runs says it too: that is how it gets into the log.
          if (!flags.background) { if (trouble) console.error(trouble); return launch(); }
          const status = await startBackground({ ws, port, strategy: strategy.name, env: process.env, timeoutS: flags.timeoutS, stop,
            command: [fileURLToPath(import.meta.url), 'start', '--ws', ws, '--core', core, ...startArgs] });
          if (trouble && status === 0) console.error(trouble);
          return status;
        };
      }
      if (action === 'open' && !strategy.entry) {
        report.opener = available(tools.opener, env) ? tools.opener : 'print-url';
        execute = () => openLocal({ workspace: ws, port, env, path: page, opener: report.opener === 'print-url' ? null : report.opener,
          verify: strategy.name === 'staging' ? null : () => { try { return !!inspectDashboardOwner(ws, port); } catch { return false; } },
          inTheWay: strategy.name === 'staging' ? null : async () => await alreadyRunning(ws, port, { graceMs: 0, say: () => {} }) === 2,
          start: strategy.name === 'staging' ? null : [fileURLToPath(import.meta.url), 'start', '--ws', ws, '--core', core, '--port', String(port)] });
      }
      // DODD_NO_BROWSER=1 wins over every launcher, a pack adapter's included: print the URL only.
      if (action === 'open' && noBrowser(env)) {
        report.opener = 'print-url';
        report.noBrowser = true;
        execute = () => openLocal({ workspace: ws, port, env, path: page, opener: null, start: null });
      }
    } else {
      if (action === 'doctor') {
        if (args.includes('--fetch')) throw new Error('doctor-fetch-needs-direct-command');
        args.unshift('--quick');
      }
      if (action === 'staging' && ws) args.push('--ws', ws);
      if (action === 'upgrade' || action === 'rollback') {
        if (ws && isStagingWorkspace(ws)) throw new Error('staging-requires-staging-action');
      }
      // rollback is versions.mjs rollback for this workspace: its preview without --yes, its refusals
      // (the dashboard running, an unfinished transaction) and its --yes are its own.
      // The workspace is the one dodd resolved (and checked for staging): another --ws is refused. The
      // dashboard port is parsed once (--port N, --port=N, else DODD_DASHBOARD_PORT, else the default)
      // and passed on exactly once, as versions.mjs reads it.
      if (action === 'rollback') {
        if (args.some(a => a === '--ws' || a.startsWith('--ws='))) throw new Error('invalid-rollback-arguments');
        const { port, args: rest } = parseLaunchPort(args, env);
        args.splice(0, args.length, 'rollback', '--ws', ws, '--port', String(port), ...rest);
      }
      if (action === 'upgrade') {
        if (!args.includes('--check') && coreDist(core) !== 'artifact') {
          const version = pnpmVersion(core, env);
          need('pnpm', version, version);
        }
      }
      backend(scripts[action], script(scripts[action]), args);
    }
    if (report.prerequisites.some(p => !p.available)) throw new Error('missing-prerequisite');
  } catch (e) {
    report.status = 'blocked';
    if (e instanceof HeldLaunchAdapterError) {
      if (!options?.plan) {
        console.error(e.message);
        return 2;
      }
      report.code = 'held-launch-adapter';
      report.reason = e.message;
    } else {
      report.code = knownErrors.has(e.message) ? e.message : 'invalid-install-or-configuration';
      // Programs get the sentence as a field, a person after the report.
      if (e.launcher && (options.plan || options.args.includes('--json'))) report.reason = launcherSentence(e.launcher);
      else launcher = e.launcher;
    }
  }
  if (!planned && action === 'log' && report.code === 'workspace-required') {
    console.error('dodd: there is no Dodd workspace here. Name its folder with --ws <folder>, or set DODD_HOME. Nothing was written.');
    return 2;
  }
  // A known option with a wrong value, or two that don't go together.
  if (!planned && /^invalid-(?:.*-arguments|port|open-path|path-option)$/.test(report.code)) {
    // A --port that was typed once has been checked above: what is left of this code came from the shell.
    if (report.code === 'invalid-port' && options.args.filter((a) => /^--port(?:=|$)/.test(a)).length > 1) return wrong(`dodd: --port is given more than once, so it is not valid for \`dodd ${name}\`. Nothing was changed.`, commandHelp(name));
    if (report.code === 'invalid-port') { console.error(`dodd: DODD_DASHBOARD_PORT is not a port number from 1 to 65535. Nothing was changed.`); return 2; }
    const why = report.code === 'invalid-open-path' ? '--path takes a dashboard page such as /review/lessons, so it' : 'an option';
    return wrong(`dodd: ${why} is not valid here for \`dodd ${name}\` (${report.code}). Nothing was changed.`, commandHelp(name));
  }
  if (options?.plan || report.status !== 'ready') {
    if (options?.json && options.plan) console.log(JSON.stringify(report));
    else (report.status === 'ready' ? console.log : console.error)(JSON.stringify(report, null, 2));
    if (!options?.plan && !options?.json && sentences[report.code]) console.error(sentences[report.code](workspace(installPath(options.core || process.env.DODD_CORE || self), options.ws), report));
    if (launcher) console.error(launcherSentence(launcher));
    return report.status === 'ready' ? 0 : 2;
  }
  return execute();
}

if (isMainModule(import.meta.url)) main(process.argv.slice(2)).then(code => { process.exitCode = code; })
  .catch(() => { console.error('action-failed'); process.exitCode = 1; });
