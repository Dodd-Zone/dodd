#!/usr/bin/env node
// Self-test for the agent-integration shim: the sync scripts and `dodd sync <host>` hand
// their work to an active `agent-sync` pack command and run the built-in code otherwise.
// An invented pack stands in (the real one lives in dodd-pack-agent-integration); the
// agent-integration fixture's homes are the targets. Temp folders only.
//
//   node ops/scripts/agent-integration-shim.selftest.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAgentIntegrationFixture } from './fixtures/agent-integration.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..');
let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };
const eq = (a, b, m) => { n += 1; assert.deepEqual(a, b, m); };

const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'dodd-agent-shim-'));
const fx = buildAgentIntegrationFixture(tmp);
const log = path.join(tmp, 'pack-calls.json');

// The invented pack's command: it records how it was called, then runs the built-in script
// with the environment it was given (it does not set DODD_AGENT_SYNC_BUILTIN itself: the shim
// must), or exits with a given code.
const RUNNER = `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [harness, ...rest] = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ harness, rest, core: process.env.DODD_CORE_ROOT, ws: process.env.DODD_WORKSPACE_ROOT, pack: process.env.DODD_PACK_ROOT }) + '\\n');
if (process.env.FX_EXIT) process.exit(Number(process.env.FX_EXIT));
const script = { 'claude-code': 'claude-sync', codex: 'codex-sync', antigravity: 'agy-sync' }[harness];
const r = spawnSync(process.execPath, [path.join(process.env.DODD_CORE_ROOT, 'ops', 'scripts', script + '.mjs'), ...rest], { stdio: 'inherit', env: process.env });
process.exit(r.status ?? 1);
`;

/** A workspace folder that installs the invented pack (or a variant of it) as a module root. */
function install(ws, { id = 'agent-integration', command = 'agent-sync', entry = 'bin/agent-sync.mjs', write = true, version = 'schema: dodd.pack/1' } = {}) {
  const dir = path.join(tmp, `pack-${id}-${command}-${write}`);
  fs.mkdirSync(path.join(dir, 'modules', `${id}-mod`), { recursive: true });
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'modules', `${id}-mod`, 'dodd.module.yaml'), `name: ${id}-mod\n`);
  if (write) fs.writeFileSync(path.join(dir, 'bin', 'agent-sync.mjs'), RUNNER);
  fs.writeFileSync(path.join(dir, 'dodd.pack.yaml'), [version, `id: ${id}`, 'version: 0.1.0', 'packApi: 1', 'host:', '  core: ">=0.41.0 <1.0.0"', 'contributions:', `  - { id: ${command}, type: command, entry: ${entry} }`, ''].join('\n'));
  fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), `moduleRoots:\n  - ${JSON.stringify(path.join(dir, 'modules'))}\n`);
}
const uninstall = (ws) => fs.rmSync(path.join(ws, 'dodd.config.yaml'), { force: true });
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const env = { ...process.env, DODD_CODEX_BIN: fx.fakeCodex, DODD_NO_BROWSER: '1' };
for (const k of ['CODEX_HOME', 'DODD_HOME', 'JARVIS_HOME', 'DODD_AGENT_SYNC_BUILTIN']) delete env[k];
const script = (name, args, extraEnv = {}) => spawnSync(process.execPath, [path.join(HERE, name), ...args], { encoding: 'utf8', env: { ...env, ...extraEnv } });
const codex = (home, extra = [], extraEnv = {}) => script('codex-sync.mjs', ['--ws', fx.ws, '--core', fx.core, '--codex-home', home, '--json', '--only', 'mcp', ...extra], extraEnv);

try {
  // Without the pack the built-in script runs and the pack is never asked.
  const direct = codex(fx.homes.one);
  ok(direct.status === 0 && JSON.parse(direct.stdout).pieces[0].state === 'changed', 'no pack: the built-in code syncs home one');
  eq(calls(), [], 'and no pack command was called');
  const builtinBytes = fs.readFileSync(path.join(fx.homes.one, 'config.toml'), 'utf8');

  // With the pack active the call goes through it, and the result is the same.
  install(fx.ws);
  const viaPack = codex(fx.homes.two);
  ok(viaPack.status === 0 && JSON.parse(viaPack.stdout).pieces[0].state === 'changed', 'pack active: home two is synced through the pack');
  const first = calls();
  eq(first.length, 1, 'the pack command was called once');
  ok(first[0].harness === 'codex' && first[0].rest.includes('--codex-home') && first[0].rest.includes(fx.homes.two) && first[0].rest.includes('--only'), 'it got the harness, then the script\'s own arguments');
  ok(first[0].core === CORE.replace(/[\\/]+$/, '') || path.resolve(first[0].core) === CORE, 'and DODD_CORE_ROOT is the running core');
  ok(path.resolve(first[0].ws) === path.resolve(fx.ws) && fs.existsSync(first[0].pack), 'with the workspace and the pack folder in its environment');
  eq(fs.readFileSync(path.join(fx.homes.two, 'config.toml'), 'utf8'), builtinBytes, 'the pack path writes the same bytes as the built-in path');

  // `dodd sync <host>` reaches the same place; and the recursion guard holds (one call, not many).
  fs.rmSync(log, { force: true });
  const dodd = spawnSync(process.execPath, [path.join(HERE, 'dodd.mjs'), 'sync', 'codex', '--ws', fx.ws, '--codex-home', fx.homes.skipped, '--json', '--only', 'mcp'], { encoding: 'utf8', env, timeout: 60000 }); // a recursion would hang, not fail
  ok(dodd.status === 0 && calls().length === 1 && calls()[0].harness === 'codex', 'dodd sync codex goes through the pack exactly once ');

  // The Claude and Antigravity scripts delegate with their own harness names.
  fs.rmSync(log, { force: true });
  const claudeDir = path.join(tmp, 'claude-config');
  script('claude-sync.mjs', ['--ws', fx.ws, '--core', fx.core, '--claude-config-dir', claudeDir, '--only', 'statusline', '--check', '--json']);
  script('agy-sync.mjs', ['--ws', fx.ws, '--core', fx.core, '--agy-home', path.join(tmp, 'agy-home'), '--check', '--json']);
  eq(calls().map((c) => c.harness), ['claude-code', 'antigravity'], 'claude-sync and agy-sync call the pack with claude-code and antigravity');

  // The pack's exit code is the script's exit code.
  const failing = codex(fx.homes.one, [], { FX_EXIT: '7' });
  eq(failing.status, 7, 'a pack that exits 7 makes the script exit 7');

  // --help is answered by the script itself.
  fs.rmSync(log, { force: true });
  const help = script('codex-sync.mjs', ['--help']);
  ok(help.status === 0 && calls().length === 0, '--help never reaches the pack');

  // A pack that cannot run falls back to the built-in code: the command's file is missing,
  // or the command has another name.
  install(fx.ws, { write: false });
  fs.rmSync(log, { force: true });
  const missing = codex(fx.homes.one, ['--check']);
  ok(missing.status === 0 && calls().length === 0, 'a pack whose command file is missing: the built-in code runs');
  ok(/agent-integration pack not used \(off: /.test(missing.stderr) && JSON.parse(missing.stdout).pieces.length > 0, 'and one stderr line says the installed pack was not used (stdout stays the JSON)');
  install(fx.ws, { command: 'other-command' });
  const other = codex(fx.homes.one, ['--check']);
  ok(other.status === 0 && calls().length === 0 && !/not used/.test(other.stderr), 'a pack that provides another command: the built-in code runs, with no note');
  install(fx.ws, { id: 'some-other-pack' });
  const stranger = codex(fx.homes.one, ['--check']);
  ok(stranger.status === 0 && calls().length === 0, 'the command is only taken from the agent-integration pack');
  uninstall(fx.ws);
  const gone = codex(fx.homes.one, ['--check']);
  ok(gone.status === 0 && calls().length === 0, 'with the pack removed the built-in code runs again');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`agent-integration shim selftest: ${n} checks passed`);
