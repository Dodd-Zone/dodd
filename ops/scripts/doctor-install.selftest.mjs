// Exercise Doctor and the sync commands against disposable provider homes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildStatuslineCommand } from './claude-sync.mjs';
import { nodeFloor } from './lib/node-floor.mjs';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const core = path.resolve(scripts, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-doctor-install-'));
const home = path.join(tmp, 'home');
const ws = path.join(tmp, 'workspace');
const claudeDir = path.join(tmp, 'provider-claude');
const agyHome = path.join(tmp, 'provider-antigravity');
const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claudeDir, GEMINI_HOME: agyHome };
for (const key of ['AGY_HOME', 'ANTIGRAVITY_HOME', 'CODEX_HOME']) delete env[key];

function jsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function run(script, args, opts) {
  const result = spawnSync(process.execPath, [path.join(scripts, script), ...args], { env, encoding: 'utf8', timeout: 30_000, ...opts });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

function doctor(args = []) {
  const result = run('doctor.mjs', ['--ws', ws, '--quick', '--json', ...args]);
  const report = JSON.parse(result.stdout);
  assert.equal(result.status, report.counts.fail ? 1 : 0, result.stderr);
  return (section, check) => report.rows.find((row) => row.section === section && row.check === check);
}

try {
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '# Workspace instructions\n');
  fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), '{}\n');
  const clean = doctor();
  // The Node floor: 24 or newer is ok; 22 and 23 start but warn (never fail); older fails. Doctor is
  // run with a preload that reports another version, since only one Node is installed here.
  assert.deepEqual(['24.0.0', '26.15.0', '23.9.0', '22.13.0', '20.19.0'].map((v) => nodeFloor(v).level), ['ok', 'ok', 'warn', 'warn', 'bad']);
  const asNode = path.join(tmp, 'as-node.mjs');
  fs.writeFileSync(asNode, "Object.defineProperty(process, 'versions', { value: { ...process.versions, node: process.env.AS_NODE } });\n");
  const doctorOn = (version) => {
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(asNode).href, path.join(scripts, 'doctor.mjs'), '--ws', ws, '--quick', '--json'], { env: { ...env, AS_NODE: version }, encoding: 'utf8', timeout: 30_000 });
    assert.ifError(r.error);
    return JSON.parse(r.stdout).rows.find((row) => row.section === 'Tools' && row.check === 'node');
  };
  const node24 = doctorOn('24.0.0');
  assert.equal(node24?.result, 'ok');
  const node22 = doctorOn('22.14.0');
  assert.equal(node22?.result, 'warn', 'Node 22 is a warning, not a failure');
  assert.match(node22.detail, /Node 24 or newer/);
  assert.equal(doctorOn('20.19.0')?.result, 'fail');
  const claude = (row, name) => row('Claude Code', name);
  // Private state is reported as absent (a fresh clone), never as an error or an empty success.
  assert.equal(clean('Workspace', 'private state')?.result, 'info');
  assert.match(clean('Workspace', 'private state').detail, /^absent: .*restore/);
  // The retired exchange has no Doctor section: a leftover exchange setting (instance name, comm folder,
  // gh account) adds no Exchange or comm folder row, and the folder is never looked at.
  const gone = path.join(tmp, 'no-such-comm-folder');
  fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), `instance: { name: laptop, kind: work }\nmodules:\n  exchange: { config: { dir: ${JSON.stringify(gone)}, ghUser: someone } }\n  teamcity-ci: { config: { base: https://ci.example } }\njobs:\n  exchange-fetch: { enabled: false }\n  ci-sync: { enabled: false }\n`);
  const leftover = doctor();
  const doctorRows = JSON.parse(run('doctor.mjs', ['--ws', ws, '--quick', '--json']).stdout).rows;
  assert.equal(leftover('Config', 'instance')?.result, 'info');
  assert.deepEqual(doctorRows.filter((row) => row.section === 'Exchange' || /exchange|comm folder/i.test(row.check)), []);
  assert.ok(!JSON.stringify(doctorRows).includes(gone), 'doctor must not name or probe the old comm folder');
  // Settings for the removed support are one note (info), naming each key, never an error.
  const ignoredRow = leftover('Config', 'ignored settings');
  assert.equal(ignoredRow?.result, 'info');
  for (const key of ['modules.teamcity-ci', 'modules.exchange', 'jobs.ci-sync', 'jobs.exchange-fetch']) assert.ok(ignoredRow.detail.includes(key), key);
  assert.match(ignoredRow.detail, /safe to delete/);
  assert.ok(!doctorRows.some((row) => row.result === 'fail' && row.section === 'Config'), 'a leftover setting is not a failure');
  assert.equal(clean('Config', 'ignored settings'), undefined, 'no note when nothing is left over');
  fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), '{}\n');
  jsonFile(path.join(ws, '.dodd', 'decisions', 'Q-aaaaaaaa.json'), {});
  assert.equal(doctor()('Workspace', 'private state')?.result, 'ok');
  jsonFile(path.join(ws, '.dodd', 'restore-incomplete.json'), {});
  assert.match(doctor()('Workspace', 'private state')?.detail, /^restore incomplete/);
  fs.rmSync(path.join(ws, '.dodd'), { recursive: true });
  assert.equal(claude(clean, 'dodd plugin installation')?.result, 'info');
  assert.equal(claude(clean, 'statusline quota writer')?.result, 'warn');
  assert.match(claude(clean, 'quota telemetry').detail, /--only statusline/);

  jsonFile(path.join(ws, '.claude', 'settings.json'), { enabledPlugins: { 'dodd@dodd': true } });
  jsonFile(path.join(claudeDir, 'settings.json'), {
    statusLine: { type: 'command', command: buildStatuslineCommand({ coreDir: core }) },
  });
  fs.mkdirSync(path.join(agyHome, 'config'), { recursive: true });
  const enabled = doctor();
  assert.equal(claude(enabled, 'dodd plugin installation')?.result, 'warn');
  assert.match(claude(enabled, 'dodd plugin installation').detail, /claude plugin install dodd@dodd/);
  assert.match(claude(enabled, 'statusline quota writer').detail, /configured/);
  assert.equal(claude(enabled, 'quota telemetry').result, 'info');
  assert.match(claude(enabled, 'quota telemetry').detail, /terminal/);
  assert.doesNotMatch(claude(enabled, 'quota telemetry').detail, /claude-sync/);
  assert.match(enabled('Antigravity', 'plugin').detail, /--agy-home/);
  assert.ok(enabled('Antigravity', 'home').detail.includes(agyHome));

  const cache = path.join(claudeDir, 'plugins', 'cache', 'dodd');
  jsonFile(path.join(cache, '.claude-plugin', 'plugin.json'), { name: 'dodd' });
  const registry = path.join(claudeDir, 'plugins', 'installed_plugins.json');
  jsonFile(registry, { version: 2, plugins: { 'dodd@dodd': [
    { scope: 'project', projectPath: path.join(tmp, 'another-workspace'), installPath: cache },
    { scope: 'user', installPath: path.join(cache, 'missing') },
  ] } });
  assert.equal(claude(doctor(), 'dodd plugin installation').result, 'warn');

  jsonFile(registry, { version: 2, plugins: { 'dodd@dodd': [{ scope: 'project', projectPath: ws, installPath: cache }] } });
  const statusline = run('statusline.mjs', [], { input: JSON.stringify({ rate_limits: { five_hour: { used_percentage: 12 } } }) });
  assert.equal(statusline.status, 0, statusline.stderr);
  assert.match(statusline.stdout, /5h:12%/);
  const explicitHome = path.join(tmp, 'explicit-antigravity');
  fs.mkdirSync(path.join(explicitHome, 'config'), { recursive: true });
  const syncArgs = ['--ws', ws, '--only', 'plugin', '--json'];
  const sync = run('agy-sync.mjs', syncArgs);
  assert.equal(sync.status, 0, sync.stderr);
  assert.equal(JSON.parse(sync.stdout).agyHome, agyHome);
  const explicit = run('agy-sync.mjs', [...syncArgs, '--agy-home', explicitHome, '--check']);
  assert.equal(JSON.parse(explicit.stdout).agyHome, explicitHome);
  assert.equal(JSON.parse(explicit.stdout).pieces.plugin.status, 'missing');

  const observed = doctor(['--agy-home', explicitHome]);
  assert.equal(claude(observed, 'dodd plugin installation').result, 'ok');
  assert.equal(claude(observed, 'quota telemetry').result, 'ok');
  assert.match(claude(observed, 'quota telemetry').detail, /observed/i);
  assert.ok(observed('Antigravity', 'home').detail.includes(explicitHome));
  assert.ok(doctor()('Antigravity', 'plugin').detail.includes(agyHome));
  assert.equal(fs.existsSync(path.join(home, '.gemini')), false, 'default Antigravity home was untouched');

  jsonFile(path.join(claudeDir, 'state', 'rate-limits.json'), { rate_limits: null });
  assert.equal(claude(doctor(), 'quota telemetry').result, 'info', 'a statusline file without quota windows is not telemetry');
  // Packs: each contract pack's state, and a command naming a file that is not there (a pack that is not built).
  const packDir = (id) => path.join(ws, 'packs', id);
  const makePack = (id, built) => {
    fs.mkdirSync(path.join(packDir(id), 'modules', `${id}-mod`), { recursive: true });
    fs.writeFileSync(path.join(packDir(id), 'modules', `${id}-mod`, 'dodd.module.yaml'), `name: ${id}-mod\n`);
    if (built) {
      fs.mkdirSync(path.join(packDir(id), 'dist'), { recursive: true });
      fs.writeFileSync(path.join(packDir(id), 'dist', 'echo.mjs'), '// built\n');
    }
    fs.writeFileSync(path.join(packDir(id), 'dodd.pack.yaml'), `schema: dodd.pack/1\nid: ${id}\nversion: 1.0.0\npackApi: 1\nhost: { core: ">=0.41.0 <2.0.0" }\ncontributions:\n  - { id: ${id}-cmd, type: command, entry: dist/echo.mjs }\n`);
  };
  const packIds = ['fx-built', 'fx-unbuilt', 'fx-off'];
  packIds.forEach((id) => makePack(id, id !== 'fx-unbuilt'));
  const roots = packIds.map((id) => `  - ${JSON.stringify(path.join(packDir(id), 'modules'))}`).join('\n');
  fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), `moduleRoots:\n${roots}\n`);
  fs.mkdirSync(path.join(ws, '.dodd'), { recursive: true });
  fs.writeFileSync(path.join(ws, '.dodd', 'machine.yaml'), 'version: 1\npackOverrides:\n  fx-off: { enabled: false }\n');
  const packs = doctor();
  assert.equal(packs('Packs', 'pack fx-built')?.result, 'ok');
  assert.equal(packs('Packs', 'pack fx-built').detail, 'active');
  assert.equal(packs('Packs', 'pack fx-off')?.result, 'info');
  assert.match(packs('Packs', 'pack fx-off').detail, /^off/);
  assert.equal(packs('Packs', 'pack fx-unbuilt')?.result, 'ok', 'the pack is active; only its command is unbuilt');
  assert.equal(packs('Packs', 'pack fx-unbuilt command fx-unbuilt-cmd')?.result, 'warn');
  assert.equal(packs('Packs', 'pack fx-unbuilt command fx-unbuilt-cmd').detail, "pack 'fx-unbuilt' is not built: run its build step");
  assert.equal(packs('Packs', 'pack fx-built command fx-built-cmd'), undefined, 'a built pack has no command warning');
  console.log('doctor install selftest passed');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
