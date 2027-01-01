#!/usr/bin/env node
// What a started program gets of the environment (packages/core-lib/src/child-process.mjs), and that every
// place in the core starts programs through that file, and Windows PowerShell and gh in one fixed way. Values here are made up.
//   node ops/scripts/child-process.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync as nodeExecFileSync, spawnSync as nodeSpawnSync } from 'node:child_process';
import {
  childEnv, execFile, execFileSync, holdsSecret, installedNeeds, moduleNeeds, OFF_FOR_WEB, packToolNeeds, programOf, restartEnv, spawn, spawnSync, wholeEnv, WITHHELD,
} from '../../packages/core-lib/src/child-process.mjs';
import { ghEnvFor } from '../../packages/core-lib/src/gh-accounts.mjs';
import { ghActingTarget } from '../../packages/core-lib/src/outward-action.mjs';
import { asWithoutDodd, ghStart, onlyFromPath, windowsPowerShell } from '../../packages/core-lib/src/program-paths.mjs';
import { runGh } from './lib/gh.mjs';
import { createSupervisor } from './lib/service-supervisor.mjs';
import { productionRoles } from './lib/supervised-start.mjs';
import { promisify } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? `  (${detail})` : ''}`); };
const tmp = fs.mkdtempSync(path.join(process.env.DODD_TEST_TMP || os.tmpdir(), 'dodd-child-settings-'));
const write = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const upper = (names) => new Set([...names].map((n) => n.toUpperCase()));

// Nothing of this machine: the programs' own configuration is read from a made-up home.
const home = path.join(tmp, 'home');
fs.mkdirSync(home);
for (const k of Object.keys(process.env)) if (holdsSecret(k, process.env[k]) || /^(DODD|JARVIS|CLAUDE|CODEX|AGY|GEMINI|ANTIGRAVITY|XDG)_/i.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1', DODD_NO_BROWSER: '1' });

const MADE_UP = {
  STRAY_API_TOKEN: 'made-up-stray', ALPHA_LOGIN_SECRET: 'made-up-alpha', BETA_KEY: 'made-up-beta', DELTA_TOKEN: 'made-up-delta', DEPLOY_TOKEN: 'made-up-deploy',
  GH_TOKEN: 'made-up-gh', ANTHROPIC_API_KEY: 'made-up-anthropic', DODD_MCP_BRIDGE_TOKEN: 'made-up-bridge', PLAIN_SETTING: 'plain',
};

const names = 'process.stdout.write(JSON.stringify(Object.keys(process.env)))';

/** A line without its remarks. */
const codeOf = (line) => (/^\s*(?:\/\/|\*)/.test(line) ? '' : line.replace(/\/\*.*?(?:\*\/|$)/g, '').replace(/\s\/\/\s.*$/, ''));

/**
 * Whether a line of code starts Windows PowerShell by its name alone: the name as a whole text (in a start, a list or a
 * constant), or at the head of a command line. "PowerShell" beside "Bash" or behind === is the name of an agent's tool.
 */
function startsByName(line, file = 'x.mjs') {
  if (/\.(?:bat|cmd|ps1|sh|ya?ml)$/.test(file)) {
    return !/^\s*(?:rem\b|::|#|<#)/i.test(line) && (/(?:^|[\s&|;(@"'])powershell(?:\.exe)?["']?\s+[-/]/i.test(line)
      || /(?:^\s*@?|[&|(]\s*|\b(?:start|call|Start-Process)\s(?:.*\s)?)["']?powershell(?:\.exe)?["']?(?:\s|$)/i.test(line));
  }
  const code = codeOf(line).replace(/[!=]==?\s*(["'`])PowerShell\1/g, '');
  const names = /(["'`])Bash\1/.test(code) ? code.replace(/(?<!\(\s*)(["'`])PowerShell\1/g, '') : code;
  return /(["'`])(?:[^"'`]*[\s&|;(])?powershell(?:\.exe)?(?:\1|\$\{|\s+(?:[-/]|[a-z]+-[a-z]))/i.test(names);
}

/** Whether a line of code starts gh by its name alone: the first argument of a call, a constant, or the head of a command line. */
const startsGh = (line) => /\(\s*(?:[^()]*\?[^()]*:\s*)?(["'`])gh(?:\.exe)?\1\s*,\s*(?:$|[^\s"'`\d])|(?:=|\|\||\?\?|\?[^:]*:)\s*(["'`])gh(?:\.exe)?\2\s*(?:[;)]|$)|\bexec(?:Sync)?\(\s*["'`]gh(?:\.exe)?\s/.test(codeOf(line).replace(/[!=]==?\s*(["'`])gh(?:\.exe)?\1/g, ''));
const seenBy = (options) => upper(JSON.parse(execFileSync(process.execPath, ['-e', names], { encoding: 'utf8', ...options })));

try {
  // ---- which names hold a secret ----
  const secret = ['STRAY_API_TOKEN', 'stray_api_token', 'DB_PASSWORD', 'BETA_KEY', 'NOTIFY_WEBHOOK_URL', 'DATABASE_URL', 'SENTRY_DSN', 'CLIENT_SECRET', 'AZURE_DEVOPS_EXT_PAT', 'APIKEY', 'BASIC_AUTH', 'DODD_SERVICE_TOKEN'];
  const plain = ['PATH', 'PWD', 'OLDPWD', 'HOME', 'SSH_AUTH_SOCK', 'MAX_THINKING_TOKENS', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS', 'TOKEN_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'XAUTHORITY', 'GIT_AUTHOR_NAME', 'KEYBOARD', 'TOKENIZERS_PARALLELISM', 'DODD_GH_ACCOUNTS', 'AUTH_URL', 'PASSAGE'];
  check('names of secrets are known', secret.every((n) => holdsSecret(n)), secret.filter((n) => !holdsSecret(n)).join());
  check('ordinary names stay', plain.every((n) => !holdsSecret(n)), plain.filter((n) => holdsSecret(n)).join());
  check('a login inside an address is a secret, a proxy is not', holdsSecret('CACHE_ADDR', 'redis://me:made-up@host/0') && !holdsSecret('HTTPS_PROXY', 'http://me:made-up@proxy:8080'));
  check('the program behind a command', programOf('C:\\Program Files\\GitHub CLI\\gh.exe') === 'gh' && programOf('pnpm.cmd install --x') === 'pnpm' && programOf('"C:\\a b\\claude.exe" --version') === 'claude' && programOf('/usr/bin/git') === 'git');

  // ---- one environment ----
  const base = { PATH: 'p', ...MADE_UP };
  const none = childEnv({ env: base, program: 'taskkill' });
  check('a program gets no secret that is not its own', none.env.PATH === 'p' && none.env.PLAIN_SETTING === 'plain' && Object.keys(none.env).length === 2, Object.keys(none.env).join());
  check('what was taken out is told by name, without the bridge', none.removed.join() === 'ALPHA_LOGIN_SECRET,ANTHROPIC_API_KEY,BETA_KEY,DELTA_TOKEN,DEPLOY_TOKEN,GH_TOKEN,STRAY_API_TOKEN' && !JSON.stringify(none.removed).includes('made-up'), none.removed.join());
  check('a declared name comes through, in any case', childEnv({ env: { Beta_Key: 'x', beta_key2_token: 'y' }, needs: ['BETA_KEY'] }).env.Beta_Key === 'x');
  check('a name that another module declares is taken out, whatever it looks like', !('ALPHA_ACCOUNT' in childEnv({ env: { ALPHA_ACCOUNT: 'x' }, secret: ['alpha_account'] }).env));
  check('a declaration opens no bridge credentials by accident', !('DODD_MCP_BRIDGE_TOKEN' in childEnv({ env: base, needs: moduleNeeds(path.dirname(write('m/reach/dodd.module.yaml', 'name: reach\nrequires:\n  secrets: [DODD_MCP_BRIDGE_TOKEN]\n')), { env: base }) }).env));
  check('git and gh keep the sign-in of GitHub', ['git', 'gh', 'dodd'].every((program) => childEnv({ env: base, program }).env.GH_TOKEN && !childEnv({ env: base, program }).env.STRAY_API_TOKEN));
  check('each agent program keeps its own names', childEnv({ env: base, program: 'claude' }).env.ANTHROPIC_API_KEY && !childEnv({ env: base, program: 'codex' }).env.ANTHROPIC_API_KEY
    && childEnv({ env: { OPENAI_API_KEY: 'x', GEMINI_API_KEY: 'y' }, program: 'codex' }).removed.join() === 'GEMINI_API_KEY' && childEnv({ env: { OPENAI_API_KEY: 'x', GEMINI_API_KEY: 'y' }, program: 'agy' }).removed.join() === 'OPENAI_API_KEY');
  const signIn = { AWS_SECRET_ACCESS_KEY: 'x' };
  check('Claude Code gets the names of AWS only with Bedrock', !childEnv({ env: signIn, program: 'claude' }).env.AWS_SECRET_ACCESS_KEY && !!childEnv({ env: { ...signIn, CLAUDE_CODE_USE_BEDROCK: '1' }, program: 'claude' }).env.AWS_SECRET_ACCESS_KEY);

  // ---- names in the program's own configuration ----
  const plugin = path.join(tmp, 'plugin');
  write('plugin/.mcp.json', '{"mcpServers":{"x":{"env":{"K":"${PLUGIN_TOKEN}"}}}}');
  write('home/.claude/plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'x@y': [{ installPath: plugin }] } }));
  write('home/.claude.json', '{"mcpServers":{"a":{"headers":{"Authorization":"Bearer ${SERVER_TOKEN:-}"}}},"history":["what is STRAY_API_TOKEN"]}');
  write('home/.npmrc', '//registry.example/:_authToken=${REGISTRY_TOKEN}\n');
  write('home/.codex/config.toml', '[mcp_servers.a]\nbearer_token_env_var = "SERVER_TOKEN"\n');
  const conf = { HOME: home, USERPROFILE: home, SERVER_TOKEN: 'a', PLUGIN_TOKEN: 'b', REGISTRY_TOKEN: 'c', STRAY_API_TOKEN: 'd' };
  // Without the registry's name for the two agents: a settings file above the temporary folder can call npm.
  const kept = (program, but = '') => childEnv({ env: conf, program, cwd: tmp }).removed.filter((n) => n !== but).join();
  check('Claude Code keeps what its servers and plugins name', kept('claude', 'REGISTRY_TOKEN') === 'STRAY_API_TOKEN', kept('claude'));
  check('Codex keeps what its configuration names', kept('codex', 'REGISTRY_TOKEN') === 'PLUGIN_TOKEN,STRAY_API_TOKEN', kept('codex'));
  check('pnpm keeps what .npmrc names', kept('pnpm') === 'PLUGIN_TOKEN,SERVER_TOKEN,STRAY_API_TOKEN', kept('pnpm'));

  // ---- what a module needs ----
  write('ws/dodd.config.yaml', 'moduleRoots: [modules]\n');
  write('ws/modules/alpha/dodd.module.yaml', 'name: alpha\nrequires:\n  secrets: [ALPHA_LOGIN_SECRET]\n');
  write('ws/modules/beta/dodd.module.yaml', 'name: beta\n');
  write('ws/modules/beta/jobs/one/run.mjs', 'console.log(process.env.BETA_KEY);\n');
  write('ws/modules/gamma/dodd.module.yaml', 'name: gamma\n');
  write('ws/modules/gamma/jobs/one/run.py', 'import subprocess\nfrom ..shared import x\nsubprocess.run(["gh", "pr", "list"])\n');
  write('ws/modules/shared/x.py', 'import os\nos.environ["DELTA_TOKEN"]\n');
  write('tools-pack/dodd.pack.yaml', 'schema: dodd.pack/1\nid: tools\nrequires:\n  secrets: [DELTA_TOKEN]\ncontributions:\n  - { type: tool, id: t }\n');
  write('tools-pack/modules/tools/dodd.module.yaml', 'name: tools\n');
  const ws = path.join(tmp, 'ws');
  write('ws/.dodd/machine.yaml', 'providers:\n  http:\n    deploy: { kind: trigger, headers: { Authorization: { env: DEPLOY_TOKEN } } }\n');
  const roots = [path.join(ws, 'modules'), path.join(tmp, 'tools-pack', 'modules')];
  const needs = (name, more = {}) => moduleNeeds(path.join(ws, 'modules', name), { env: MADE_UP, ...more }).names.sort().join();
  check('a declared name, and the files that modules share', needs('alpha') === 'ALPHA_LOGIN_SECRET,DELTA_TOKEN', needs('alpha'));
  check('a name that only stands in the script counts as declared', needs('beta') === 'BETA_KEY,DELTA_TOKEN', needs('beta'));
  check('a script that calls gh needs the sign-in of gh', needs('gamma') === 'DELTA_TOKEN,GH_TOKEN', needs('gamma'));
  check('a name in the settings of the module', needs('alpha', { texts: ['{"tokenEnv":"STRAY_API_TOKEN"}'] }).includes('STRAY_API_TOKEN'));
  write('ws/modules/alpha/lib.mjs', "import '../beta/jobs/one/run.mjs';\n");
  check('a module that uses files of another one gets its names too', needs('alpha').includes('BETA_KEY'));
  fs.rmSync(path.join(ws, 'modules/alpha/lib.mjs'));

  // ---- real programs, started with the made-up secrets in this process ----
  Object.assign(process.env, MADE_UP);
  check('a script of the core', !seenBy().has('STRAY_API_TOKEN') && seenBy().has('GH_TOKEN') && !seenBy().has('DODD_MCP_BRIDGE_TOKEN'));
  check('a value the caller sets itself comes through', seenBy({ env: { ...process.env, STRAY_API_TOKEN: 'chosen', DODD_SERVICE_TOKEN: 'chosen' } }).has('STRAY_API_TOKEN') && seenBy({ env: { ...process.env, DODD_SERVICE_TOKEN: 'chosen' } }).has('DODD_SERVICE_TOKEN'));
  check('an inherited one in `env` does not', !seenBy({ env: { ...process.env, X: '1' } }).has('STRAY_API_TOKEN'));
  check('Dodd starting itself hands on everything', seenBy({ env: wholeEnv() }).has('STRAY_API_TOKEN'));
  const viaAsync = await new Promise((resolve) => { let out = ''; const c = spawn(process.execPath, ['-e', names], { stdio: ['ignore', 'pipe', 'inherit'] }); c.stdout.on('data', (d) => { out += d; }); c.on('close', () => resolve(upper(JSON.parse(out)))); });
  const viaPromise = upper(JSON.parse((await promisify(execFile)(process.execPath, ['-e', names])).stdout));
  const viaCallback = await new Promise((resolve) => execFile(process.execPath, ['-e', names], (e, out) => resolve(upper(JSON.parse(out)))));
  check('spawn, execFile and its promise do the same', [viaAsync, viaPromise, viaCallback].every((s) => s.has('PLAIN_SETTING') && !s.has('STRAY_API_TOKEN')));

  const probe = write('probe.cjs', names);
  const git = spawnSync('git', ['-c', `alias.names=!node "${probe.replace(/\\/g, '/')}"`, 'names'], { cwd: tmp, encoding: 'utf8' });
  const inGit = upper(JSON.parse(git.stdout || '[]'));
  check('git: its sign-in, no made-up secret', inGit.has('GH_TOKEN') && !inGit.has('STRAY_API_TOKEN') && !inGit.has('ALPHA_LOGIN_SECRET'), git.stderr);
  process.env.DODD_GH_BIN = probe;
  const inGh = upper(JSON.parse(runGh(['api', 'user']).stdout || '[]'));
  delete process.env.DODD_GH_BIN;
  check('gh: its sign-in, no made-up secret', inGh.has('GH_TOKEN') && !inGh.has('STRAY_API_TOKEN') && !inGh.has('ALPHA_LOGIN_SECRET'));

  const inUpdater = seenBy({ env: restartEnv(ws, null) });
  check('the updater gets what the modules and the feeds need, because it starts Dodd again', inUpdater.has('ALPHA_LOGIN_SECRET') && inUpdater.has('DEPLOY_TOKEN') && inUpdater.has('BETA_KEY') && inUpdater.has('GH_TOKEN'));
  check('and nothing that nobody names', !inUpdater.has('STRAY_API_TOKEN') && !inUpdater.has('DODD_MCP_BRIDGE_TOKEN'));
  check('the dashboard starts the updater with that environment', /const env = restartEnv\(/.test(fs.readFileSync(path.join(ROOT, 'apps/control-plane/app/api/install/update/route.ts'), 'utf8')));

  check('so does the look at an update, which fetches the packs', /"--check"[^\n]*env: restartEnv\(/.test(fs.readFileSync(path.join(ROOT, 'apps/control-plane/app/api/install/update/route.ts'), 'utf8')));

  write('watch/ws/dodd.config.yaml', 'moduleRoots:\n  - ../pack/modules\n');
  write('watch/pack/modules/upstream-watch/dodd.module.yaml', 'name: upstream-watch\nrequires:\n  secrets: [BETA_KEY]\n');
  write('watch/pack/dist/upstream-watch.mjs', `${names}\n`);
  const watch = spawnSync(process.execPath, [path.join(ROOT, 'ops/scripts/upstream-watch.mjs')], { env: wholeEnv({ ...process.env, DODD_HOME: path.join(tmp, 'watch/ws') }), encoding: 'utf8' });
  const inWatch = upper(JSON.parse(watch.stdout || '[]'));
  check("a pack's program behind upstream-watch gets what its module declares", inWatch.has('BETA_KEY') && !inWatch.has('STRAY_API_TOKEN'), watch.stderr);

  // ---- the supervisor's three programs ----
  write('ws/dodd.config.yaml', `moduleRoots:\n${roots.map((r) => `  - ${JSON.stringify(r.replace(/\\/g, '/'))}\n`).join('')}`);
  const roleProbe = write('role.cjs', `require('fs').writeFileSync(process.argv[2], JSON.stringify([Object.keys(process.env), process.env.${WITHHELD} || '']));\nsetInterval(() => {}, 1000); process.on('disconnect', () => process.exit(0));\n`);
  const env = { ...process.env, DODD_HOME: ws };
  const helperEnv = { ...env };
  delete helperEnv.DODD_MCP_BRIDGE_TOKEN;
  const out = (name) => path.join(tmp, `role-${name}.json`);
  // The real plans, with a program that only writes down the names it got.
  const roles = productionRoles({ coreRoot: ROOT, workspace: ws, dashboardEnv: env, helperEnv, port: 41999, mcp: { port: 41998 } }).map((r) => ({
    name: r.name, kind: r.kind, stop: 'kill',
    build: (ctx) => ({ ...r.build(ctx), command: process.execPath, args: [roleProbe, out(r.name)], cwd: ws }),
    probe: async () => ({ ok: fs.existsSync(out(r.name)) }),
  }));
  const supervisor = createSupervisor({ workspace: ws, roles, readyTimeoutMs: 20000, stopGraceMs: 2000, healthIntervalMs: 500 });
  await supervisor.start();
  await supervisor.stop();
  const role = (name) => { const [keys, withheld] = JSON.parse(fs.readFileSync(out(name), 'utf8')); return { has: (n) => upper(keys).has(n), withheld }; };
  for (const name of ['web', 'scheduler']) {
    const r = role(name);
    check(`${name}: what the modules need, no made-up secret`, r.has('ALPHA_LOGIN_SECRET') && r.has('BETA_KEY') && r.has('GH_TOKEN') && r.has('ANTHROPIC_API_KEY') && r.has('DEPLOY_TOKEN') && !r.has('STRAY_API_TOKEN'));
    check(`${name}: knows by name what was kept back, for the runs' logs`, r.withheld === 'STRAY_API_TOKEN', r.withheld);
  }
  check('web keeps the bridge credentials, the scheduler does not get them', role('web').has('DODD_MCP_BRIDGE_TOKEN') && !role('scheduler').has('DODD_MCP_BRIDGE_TOKEN'));
  check("mcp: the names of packs with tools, no job's", role('mcp').has('DELTA_TOKEN') && !['ALPHA_LOGIN_SECRET', 'BETA_KEY', 'STRAY_API_TOKEN', 'ANTHROPIC_API_KEY'].some((n) => role('mcp').has(n)));
  check('web alone learns which switches the supervisor turned off for it', role('web').has(OFF_FOR_WEB) && role('web').has('DODD_SCHEDULER') && !['scheduler', 'mcp'].some((n) => role(n).has(OFF_FOR_WEB) || role(n).has('DODD_SCHEDULER')));
  const log = fs.readdirSync(path.join(ws, '.dodd', 'logs')).map((f) => fs.readFileSync(path.join(ws, '.dodd', 'logs', f), 'utf8')).join('\n');
  check("the role's log names it, without a value", /not handed to scheduler.*STRAY_API_TOKEN/.test(log) && !log.includes('made-up'), log.slice(0, 400));
  check('packToolNeeds and installedNeeds agree with that', packToolNeeds(ws, ROOT).names.join() === 'DELTA_TOKEN' && !installedNeeds(ws, ROOT).names.includes('STRAY_API_TOKEN') && !installedNeeds(ws, ROOT).why.length);

  // ---- the staging dashboard, with a stand-in for Next in a made-up core ----
  write('org/dodd-core/package.json', '{}');
  write('core/apps/control-plane/node_modules/next/dist/bin/next', `require('fs').writeFileSync(${JSON.stringify(path.join(tmp, 'staging.json'))}, JSON.stringify([Object.keys(process.env), process.env.${WITHHELD} || '']));\n`);
  nodeExecFileSync('git', ['init', '-q', path.join(tmp, 'core')]);
  write('ws/.dodd/staging.json', '{}');
  const staged = spawnSync(process.execPath, [path.join(ROOT, 'ops/scripts/staging.mjs'), 'start', '--org', path.join(tmp, 'org'), '--copy', ws, '--core', path.join(tmp, 'core'), '--port', '41997'], { env: wholeEnv(), encoding: 'utf8' });
  const [stagingNames, stagingWithheld] = fs.existsSync(path.join(tmp, 'staging.json')) ? JSON.parse(fs.readFileSync(path.join(tmp, 'staging.json'), 'utf8')) : [[], ''];
  check('staging: what the modules need, no made-up secret', upper(stagingNames).has('ALPHA_LOGIN_SECRET') && !upper(stagingNames).has('STRAY_API_TOKEN'), staged.stderr);
  check("staging: its window and its jobs' logs can say what was kept back", stagingWithheld === 'STRAY_API_TOKEN' && /not handed to the staging dashboard.*STRAY_API_TOKEN/.test(staged.stdout), `${stagingWithheld} / ${staged.stdout}${staged.stderr}`);

  // ---- every place uses the shared file ----
  // Not in the list: a person's or Actions' own tools, which an installed Dodd does not start by itself, and special cases.
  // council-queue-reporter is one that a job can run: the job got its environment from the shared file, and it hands on that one.
  const TOOLS = /^(?:apps\/control-plane\/(?:gates\/|scripts\/typecheck\.mjs$)|ops\/(?:trials|parity)\/|ops\/scripts\/fixtures\/|ops\/scripts\/(?:build-artifact|build-pack-artifact|changelog-check|ci-local|ci-select|core-only-smoke|council-[a-z-]+|entry-smoke|evidence|hostile-harness|install-flow|project-isolation\.acceptance|publish-release|release|relocated-build-smoke|review-tier|run-scripts|train|update-acceptance)\.mjs$|ops\/scripts\/lib\/(?:ci-commands|council|council-pass|council-scan|dashboard-harness|entry-smoke-specs|parallel-runner|path-map|pr-objects|release-flow)\.mjs$|packages\/activation\/src\/testkit\.mjs$)/;
  const SPECIAL = {
    'packages/core-lib/src/child-process.mjs': 'the shared file',
    'plugins/dodd/hooks/git-guard-lib.mjs': "a hook: it runs in the person's own agent session",
    'plugins/dodd/hooks/verify-hook.mjs': 'the same',
    'ops/scripts/update.mjs': 'runs as a copy outside the core, so it can load nothing at its start; restartEnv made its environment',
    'ops/scripts/lib/migration-runs.mjs': 'only looks for the word in the text of a migration',
    'ops/scripts/lib/versions.mjs': 'the text of a probe whose own process was started by the shared file',
  };
  const LOADS = /['"`](?:node:)?child_process['"`]/;
  const files = nodeExecFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n')
    .filter((f) => /\.(?:[cm]?js|tsx?|mts|cts)$/.test(f) && !/selftest[^/]*$|\.spec\.|\/e2e\/|(?:^|\/)dist\//.test(f) && fs.existsSync(path.join(ROOT, f)));
  const loads = files.filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').some((l) => LOADS.test(l) && !/^\s*(?:import type|\/\/|\*)/.test(l)));
  const stray = loads.filter((f) => !TOOLS.test(f) && !(f in SPECIAL));
  check('no other file starts programs by itself (import from core-lib child-process instead)', stray.length === 0, stray.join(', '));
  check('the special cases still exist', Object.keys(SPECIAL).every((f) => loads.includes(f)), Object.keys(SPECIAL).filter((f) => !loads.includes(f)).join());

  // ---- the tools that start programs by themselves take them from PATH, too ----
  {
    const startsNamed = (text) => text.split('\n').some((l) => /\b(?:spawn|spawnSync|execFile|execFileSync)\(\s*(?!process\.execPath\b)[^\s)]/.test(codeOf(l)));
    /** Whether the file, or one that it loads, says at its start that programs come from PATH. */
    const fromPath = (file, seen = new Set()) => {
      if (seen.has(file) || !fs.existsSync(file)) return false;
      seen.add(file);
      const text = fs.readFileSync(file, 'utf8');
      if (/^onlyFromPath\(\);|^if \(process\.platform === 'win32'\) process\.env\[ONLY_PATH\] \?\?= 'dodd';/m.test(text)) return true;
      return [...text.matchAll(/^\s*(?:import|export)\b[^;]*?from\s*["'](\.[^"']+)["']/gm)].some((m) => fromPath(path.join(path.dirname(file), m[1]), seen));
    };
    // Not the made-up repositories of the self-tests: who runs those runs the folder's own code anyway.
    const tools = loads.filter((f) => TOOLS.test(f) && !/^ops\/(?:trials|parity|scripts\/fixtures)\/|testkit/.test(f) && startsNamed(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    const open = tools.filter((f) => !fromPath(path.join(ROOT, f)));
    check('each of them takes its programs from PATH (call onlyFromPath from core-lib program-paths)', tools.length > 15 && open.length === 0, open.join(', ') || String(tools.length));
  }

  // ---- Windows PowerShell and gh start in one fixed way (core-lib program-paths.mjs) ----
  {
    const starts = [
      "spawn('powershell.exe', ['-File', f]);", 'spawnSync("powershell", args);', "execFile('powershell', args, done);", 'const out = execFileSync("powershell.exe", args).trim();',
      "const SHELL = 'powershell';", 'const shell = "PowerShell.exe";', "  'powershell.exe', '-NoLogo',", "spawn('PowerShell', args);", 'run(`powershell`, args); // the look', "const [cmd] = win ? ['powershell.exe', '-Command', x] : ['sh'];",
      "exec('powershell -NoProfile -File x.ps1');", "spawn('cmd.exe', ['/c', 'start /min powershell.exe -File x.ps1']);",
      'spawn(`powershell${ext}`, args);', "/* the look */ spawn('powershell', args);", "if (tool !== 'Bash') spawn('PowerShell', args);", "exec('powershell Get-Process');",
    ];
    check('a start of PowerShell by its name is seen, however it is written', starts.every((l) => startsByName(l)), starts.filter((l) => !startsByName(l)).join('\n'));
    const texts = [
      '// spawn("powershell.exe") was here', ' * On Windows `powershell.exe` reads it.', "say('Open PowerShell 7 and type dodd start.');", "log('Windows PowerShell could not start its process.');", "spawn('pwsh', args);",
      'if (tool === "PowerShell") return;', 'const TOOLS = ["Bash", "PowerShell"];', 'const powershell = (script) => run(windowsPowerShell(), script);', "import { psQuote } from './lib/powershell.mjs';",
      "const at = 'C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe';", 'start(); // as "powershell" does',
    ];
    check('ordinary text is no start', !texts.some((l) => startsByName(l)), texts.filter((l) => startsByName(l)).join('\n'));
    check('a start in a batch file is seen, its remarks are not', startsByName('@powershell -NoProfile -File x.ps1', 'x.bat') && startsByName('  run: powershell.exe -File x.ps1', 'x.yaml') && startsByName('start "" powershell', 'x.bat') && startsByName('Start-Process powershell -ArgumentList $a', 'x.ps1') && !startsByName('echo Open PowerShell first.', 'x.bat') && !startsByName('rem powershell -File x.ps1', 'x.cmd'));
    // [file, what the line has to be, why it may say the name]
    const MAY_NAME = [
      ['ops/scripts/codex-sync.mjs', /shell: 'powershell'/, 'the name of a way to quote'],
      ['packages/core-lib/src/command-quote.d.mts', /shell\?: /, 'the name of a way to quote'],
      ['packages/core-lib/src/command-quote.mjs', /shell === "powershell"/, 'the name of a way to quote'],
      ['packages/core-lib/src/command-shells.mjs', /POWERSHELLS = .*where\.exe/, 'for self-tests: finds the shells as Codex does'],
      ['plugins/dodd/hooks/git-guard-lib.mjs', /POWERSHELLS = new Set/, 'names in a command that the guard reads'],
      ['plugins/dodd/hooks/guard-shell.mjs', /RUNNERS = new Set/, 'names in a command that the guard reads'],
    ];
    const shipped = nodeExecFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n')
      .filter((f) => files.includes(f) || (/\.(?:bat|cmd|ps1|sh|ya?ml|json)$/.test(f) && !/^\.github\/|^pnpm-lock/.test(f) && fs.existsSync(path.join(ROOT, f))));
    const linesOf = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/).map((line, i) => ({ f, line, at: `${f}:${i + 1}` }));
    const named = shipped.flatMap(linesOf).filter(({ f, line }) => startsByName(line, f));
    const allowed = ({ f, line }) => MAY_NAME.some(([file, like]) => file === f && like.test(line));
    check('no file starts Windows PowerShell by its name (use windowsPowerShell from core-lib program-paths)', named.every(allowed), named.filter((n) => !allowed(n)).map((n) => n.at).join(', '));
    check('the allowed places still exist', MAY_NAME.every(([file, like]) => named.some((n) => n.f === file && like.test(n.line))), MAY_NAME.filter(([file, like]) => !named.some((n) => n.f === file && like.test(n.line))).map(([file]) => file).join());
    const ownPath = (f) => /windowsPowerShell = \(\) =>\s*([^;]+);/.exec(fs.readFileSync(path.join(ROOT, f), 'utf8'))?.[1].replaceAll('"', "'");
    check('the copy in update.mjs says the same path', !!ownPath('ops/scripts/update.mjs') && ownPath('ops/scripts/update.mjs') === ownPath('packages/core-lib/src/program-paths.mjs'));
    const ownGh = (f) => /export function findGh\([\s\S]*?\n\}\n/.exec(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'))?.[0].replaceAll('"', "'");
    check('the copy of findGh in release-fetch.mjs is the same', !!ownGh('ops/scripts/lib/release-fetch.mjs') && ownGh('ops/scripts/lib/release-fetch.mjs') === ownGh('packages/core-lib/src/program-paths.mjs'));
    const roots = [process.env.SystemRoot, process.env.WINDIR];
    const pathWith = (root, dir) => {
      for (const [name, value] of [['SystemRoot', root], ['WINDIR', dir]]) if (value === undefined) delete process.env[name]; else process.env[name] = value;
      return windowsPowerShell();
    };
    const rest = '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    const paths = [pathWith('D:\\Win', 'E:\\Other'), pathWith(undefined, 'E:\\Other'), pathWith('', ''), pathWith(undefined, undefined)];
    pathWith(...roots);
    check('the path follows SystemRoot, then WINDIR, else the usual folder', paths.join() === ['D:\\Win', 'E:\\Other', 'C:\\Windows', 'C:\\Windows'].map((d) => d + rest).join(), paths.join());
    if (process.platform === 'win32') check('Windows PowerShell is at that path', fs.existsSync(windowsPowerShell()), windowsPowerShell());

    const ghStarts = ["spawnSync('gh', ['api', 'user'], o);", "spawnSync('gh', argv, o);", 'run("gh", words);', '  spawn("gh",', "const GH = 'gh';", "const cmd = win ? 'gh.exe' : 'gh';", "spawnSync(fake ? process.execPath : 'gh', a, o);", "execSync('gh api user');", 'exec(`gh pr view ${n}`);'];
    check('a start of gh by its name is seen, however it is written', ghStarts.every(startsGh), ghStarts.filter((l) => !startsGh(l)).join('\n'));
    const ghTexts = ["// spawnSync('gh', args)", "const names = ['git', 'gh', 'npm'];", "if (b !== 'gh' && b !== 'gh.exe') continue;", "const dir = path.join(HOME, 'gh');", "say('gh pr create failed');", "const { command } = ghStart(env);"];
    check('ordinary text is no start of gh', !ghTexts.some(startsGh), ghTexts.filter(startsGh).join('\n'));
    const ghByName = files.filter((f) => linesOf(f).some(({ line }) => startsGh(line)));
    const GH_BY_NAME = {
      'packages/core-lib/src/program-paths.mjs': 'the shared file',
      'ops/scripts/lib/release-fetch.mjs': 'its own copy of findGh',
      'ops/scripts/evidence.mjs': 'asks for the repository of the folder it runs in',
      'plugins/dodd/hooks/git-guard-lib.mjs': 'a hook: it loads only a few files',
    };
    check('gh starts through ghStart, but for the listed places', ghByName.sort().join() === Object.keys(GH_BY_NAME).sort().join(), ghByName.join(', '));

    // A stand-in for gh that notes its folder. The current folder has one of its own.
    const here = path.join(tmp, 'here'), ghLog = path.join(tmp, 'gh-folders.txt'), win = process.platform === 'win32';
    const note = write('note.mjs', "import fs from 'node:fs'; fs.appendFileSync(process.env.FX_GH_LOG, `${process.execPath}|${process.cwd()}\\n`); console.log('made-up'); process.exit(0);\n");
    const standIn = (dir) => {
      const file = path.join(dir, win ? 'gh.exe' : 'gh');
      fs.mkdirSync(dir, { recursive: true });
      if (win) fs.copyFileSync(process.execPath, file);
      else fs.writeFileSync(file, '#!/bin/sh\necho "$0|$(pwd -P)" >> "$FX_GH_LOG"\necho made-up\n', { mode: 0o755 });
      return file;
    };
    const inPath = standIn(path.join(tmp, 'gh bin'));
    standIn(here);
    const before = { cwd: process.cwd(), PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS };
    process.env.PATH = [path.dirname(inPath), before.PATH].join(path.delimiter);
    process.env.FX_GH_LOG = ghLog;
    if (win) process.env.NODE_OPTIONS = `--import=${pathToFileURL(note).href}`;
    process.chdir(here);
    try {
      const noted = (run) => { fs.rmSync(ghLog, { force: true }); run(); return fs.existsSync(ghLog) ? fs.readFileSync(ghLog, 'utf8').trim().split(/\r?\n/).map((l) => l.split('|')) : []; };
      const real = (p) => fs.realpathSync.native(p);
      const ok = (seen, folder) => seen.length > 0 && seen.every(([program, cwd]) => real(program) === real(inPath) && real(cwd) === real(folder));
      const token = noted(() => ghEnvFor(['--repo', 'made-up-owner/x'], { DODD_GH_ACCOUNTS: 'made-up-owner=someone' }));
      check('gh auth token: the gh of PATH, in the fixed folder', ok(token, ghStart().cwd) && real(ghStart().cwd) !== real(here), JSON.stringify(token));
      const acting = noted(() => ghActingTarget({ owner: 'o', repo: 'r' }).resolve());
      check('the acting account and repository: the same', ok(acting, ghStart().cwd), JSON.stringify(acting));
      const script = noted(() => runGh(['api', 'user']));
      check("a maintenance script's gh: the gh of PATH, in the core's folder", ok(script, ROOT), JSON.stringify(script));
    } finally {
      process.chdir(before.cwd);
      process.env.PATH = before.PATH;
      if (before.NODE_OPTIONS === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = before.NODE_OPTIONS;
      delete process.env.FX_GH_LOG;
    }
  }

  // ---- on Windows a program comes from PATH, not from the current folder ----
  {
    const ONLY = 'NoDefaultCurrentDirectoryInExePath', win = process.platform === 'win32';
    const set = onlyFromPath({}, undefined, 'win32');
    check('Windows is told to look in PATH only, other systems need nothing', !!set[ONLY] && !Object.keys(onlyFromPath({}, undefined, 'linux')).length);
    check("the person's own setting stays, also an undefined one", onlyFromPath({ nodefaultcurrentdirectoryinexepath: '1' }, undefined, 'win32')[ONLY] === undefined && onlyFromPath({ [ONLY]: undefined }, undefined, 'win32')[ONLY] === undefined
      && asWithoutDodd({ [ONLY]: '1' })[ONLY] === '1' && !(ONLY in asWithoutDodd({ ...set })));
    const handsOn = (more, value = set[ONLY]) => childEnv({ env: { PATH: '/bin', [ONLY]: value }, ...more }).env[ONLY];
    check("pnpm, an agent and a script of Dodd hand it on, a program that a job or a pack chose does not", ['pnpm', 'claude', 'dodd'].every((program) => handsOn({ program }) === set[ONLY] && handsOn({ program, foreign: true }) === undefined)
      && handsOn({ program: 'pnpm', foreign: true }, '1') === '1');
    check("nor does a pack's launcher, which starts Dodd", !(ONLY in restartEnv(path.join(tmp, 'no workspace'), ROOT, { PATH: '/bin', [ONLY]: set[ONLY] })));
    const updater = fs.readFileSync(path.join(ROOT, 'ops/scripts/update.mjs'), 'utf8');
    const line = `if (process.platform === 'win32') process.env.${ONLY} ??= '${set[ONLY]}';`;
    check('update.mjs says the same, before it starts anything', updater.includes(line) && !/\b(?:run|spawn|spawnSync|execFileSync)\(/.test(updater.slice(0, updater.indexOf(line)).replace(/^\s*\/\/.*$/gm, '')));
    if (win) {
      const [foreign, clean] = ['foreign folder', 'clean folder'].map((d) => path.join(tmp, d));
      for (const d of [foreign, clean]) fs.mkdirSync(d);
      fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'whoami.exe'), path.join(foreign, 'git.exe'));
      for (const f of ['pnpm.cmd', 'made-up-tool.cmd']) fs.writeFileSync(path.join(foreign, f), '@echo from the folder\r\n');
      const kept = { cwd: process.cwd(), value: process.env[ONLY] };
      const git = (r) => /^git version/.test(typeof r === 'string' ? r : r.stdout);
      const text = { encoding: 'utf8' };
      try {
        // As on a machine whose owner did not set it.
        process.env[ONLY] = set[ONLY];
        const open = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== ONLY.toUpperCase()));
        const probeStart = write('open-start.mjs', "import { spawnSync } from 'node:child_process'; process.stdout.write(spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout ?? '');\n");
        check('the stand-in works: plain Node starts the git of the folder', !git(nodeSpawnSync(process.execPath, [probeStart], { ...text, cwd: foreign, env: open })));
        const sharedStart = write('shared-start.mjs', `import { spawnSync } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'packages/core-lib/src/child-process.mjs')).href)}; process.stdout.write(spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout ?? '');\n`);
        check("a script of Dodd that is started in such a folder uses the installed git", git(nodeSpawnSync(process.execPath, [sharedStart], { ...text, cwd: foreign, env: open })));
        const few = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
        const ways = {
          'spawnSync': () => spawnSync('git', ['--version'], { ...text, cwd: foreign }),
          'execFileSync': () => execFileSync('git', ['--version'], { ...text, cwd: foreign }),
          'a small environment': () => spawnSync('git', ['--version'], { ...text, cwd: foreign, env: few }),
          'a command line': () => spawnSync('git --version', { ...text, cwd: foreign, env: few, shell: true }),
          'execFile': () => promisify(execFile)('git', ['--version'], { ...text, cwd: foreign }),
          'spawn': () => new Promise((done) => { let out = ''; const c = spawn('git', ['--version'], { cwd: foreign, stdio: ['ignore', 'pipe', 'inherit'] }); c.stdout.on('data', (d) => { out += d; }); c.on('close', () => done(out)); }),
        };
        for (const [name, way] of Object.entries(ways)) check(`the installed git, not the one of the folder: ${name}`, git(await way()));
        process.chdir(foreign);
        check('also when Dodd itself runs in that folder', git(spawnSync('git', ['--version'], { ...text, cwd: clean })) && git(spawnSync('git --version', { ...text, shell: true })));
        process.chdir(kept.cwd);
        const line = (env, command = 'pnpm.cmd --version') => spawnSync(command, { ...text, cwd: foreign, env, shell: true, program: command.split(/[. ]/)[0] }).stdout;
        check('pnpm by a command line: not the one of the folder', !/from the folder/.test(line(process.env)));
        check("a typed command and a pack's program find what lies in their folder, as without Dodd", /from the folder/.test(line(wholeEnv(), 'made-up-tool')) && /from the folder/.test(line(process.env, 'made-up-tool')));
        process.env[ONLY] = '1';
        check("but not against the person's own setting", !/from the folder/.test(line(wholeEnv(), 'made-up-tool')) && !/from the folder/.test(line(process.env, 'made-up-tool')));
      } finally {
        process.chdir(kept.cwd);
        process.env[ONLY] = kept.value;
      }
    }
  }
  const whole = files.filter((f) => /\bwholeEnv\b/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))).sort();
  const MAY = ['ops/scripts/activation.mjs', 'ops/scripts/lessons.mjs', 'ops/scripts/lib/action-runtime.mjs', 'ops/scripts/lib/background-runner.mjs', 'ops/scripts/lib/background.mjs', 'ops/scripts/lib/supervisor-roles/pack-service.mjs', 'ops/scripts/setup.mjs', 'ops/scripts/statusline.mjs', 'packages/core-lib/src/child-process.d.mts', 'packages/core-lib/src/child-process.mjs', 'packages/core-lib/src/pack-commands.mjs'];
  check('a whole environment is handed on only where Dodd starts itself or a person typed the command', whole.join() === MAY.sort().join(), whole.filter((f) => !MAY.includes(f)).join(', ') || MAY.filter((f) => !whole.includes(f)).join(', '));
} catch (e) {
  check('selftest threw', false, e.stack ?? String(e));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
