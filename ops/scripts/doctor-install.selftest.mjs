// Exercise Doctor and the sync commands against disposable provider homes.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildStatuslineCommand } from './claude-sync.mjs';
import { nodeFloor } from './lib/node-floor.mjs';
import { artifactCoreRows, artifactStartProblem, isRouteCacheCopy, isRuntimeFile } from './lib/doctor-artifact.mjs';
import { assembleArtifact, createLink } from './lib/release-artifact.mjs';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const core = path.resolve(scripts, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-doctor-install-'));

function jsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function makeFixture(name) {
  const dir = path.join(tmp, name);
  const home = path.join(dir, 'home');
  const ws = path.join(dir, 'workspace');
  const claudeDir = path.join(dir, 'provider-claude');
  const agyHome = path.join(dir, 'provider-antigravity');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '# Workspace instructions\n');
  fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), '{}\n');
  // The caller's own DODD_* switches (a port, a workspace) must not steer doctor here.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('DODD_')));
  const env = { ...inherited, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claudeDir, GEMINI_HOME: agyHome };
  for (const key of ['AGY_HOME', 'ANTIGRAVITY_HOME', 'CODEX_HOME']) delete env[key];
  return { dir, home, ws, claudeDir, agyHome, env };
}

function runAsync(args, { env, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      try {
        assert.equal(signal, null, stderr);
        resolve({ status, stdout, stderr });
      } catch (e) {
        reject(e);
      }
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function runScript(fx, script, args, opts = {}) {
  return runAsync([path.join(scripts, script), ...args], { env: fx.env, ...opts });
}

async function doctorReport(fx, args = [], { quick = true } = {}) {
  const result = await runScript(fx, 'doctor.mjs', ['--ws', fx.ws, ...(quick ? ['--quick'] : []), '--json', ...args]);
  const report = JSON.parse(result.stdout);
  assert.equal(result.status, report.counts.fail ? 1 : 0, result.stderr);
  const find = (section, check) => report.rows.find((row) => row.section === section && row.check === check);
  return { find, rows: report.rows };
}

const claude = (row, name) => row('Claude Code', name);

try {
  // The Node floor: 24 or newer is ok; 22 and 23 start but warn (never fail); older fails. Doctor is
  // run with a preload that reports another version, since only one Node is installed here.
  assert.deepEqual(['24.0.0', '26.15.0', '23.9.0', '22.13.0', '20.19.0'].map((v) => nodeFloor(v).level), ['ok', 'ok', 'warn', 'warn', 'bad']);
  const asNode = path.join(tmp, 'as-node.mjs');
  fs.writeFileSync(asNode, "Object.defineProperty(process, 'versions', { value: { ...process.versions, node: process.env.AS_NODE } });\n");
  const asNodeUrl = pathToFileURL(asNode).href;

  const cleanFx = makeFixture('clean');
  const leftoverFx = makeFixture('leftover');
  const stateOkFx = makeFixture('state-ok');
  const stateIncFx = makeFixture('state-inc');
  const pluginsFx = makeFixture('plugins');
  const packsFx = makeFixture('packs');

  const doctorOn = async (version) => {
    const r = await runAsync(['--import', asNodeUrl, path.join(scripts, 'doctor.mjs'), '--ws', cleanFx.ws, '--quick', '--json'], {
      env: { ...cleanFx.env, AS_NODE: version },
    });
    return JSON.parse(r.stdout).rows.find((row) => row.section === 'Tools' && row.check === 'node');
  };

  // Set up independent fixtures before running Doctor scenarios concurrently.
  const gone = path.join(tmp, 'no-such-comm-folder');
  fs.writeFileSync(path.join(leftoverFx.ws, 'dodd.config.yaml'), `instance: { name: laptop, kind: work }\nmodules:\n  exchange: { config: { dir: ${JSON.stringify(gone)}, ghUser: someone } }\n  teamcity-ci: { config: { base: https://ci.example } }\njobs:\n  exchange-fetch: { enabled: false }\n  ci-sync: { enabled: false }\n`);
  jsonFile(path.join(stateOkFx.ws, '.dodd', 'decisions', 'Q-aaaaaaaa.json'), {});
  jsonFile(path.join(stateIncFx.ws, '.dodd', 'decisions', 'Q-aaaaaaaa.json'), {});
  jsonFile(path.join(stateIncFx.ws, '.dodd', 'restore-incomplete.json'), {});

  const packDir = (id) => path.join(packsFx.ws, 'packs', id);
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
  fs.writeFileSync(path.join(packsFx.ws, 'dodd.config.yaml'), `moduleRoots:\n${roots}\n`);
  fs.mkdirSync(path.join(packsFx.ws, '.dodd'), { recursive: true });
  fs.writeFileSync(path.join(packsFx.ws, '.dodd', 'machine.yaml'), 'version: 1\npackOverrides:\n  fx-off: { enabled: false }\n');

  // Wave 1: independent scenarios run concurrently.
  const [cleanRep, node24, node22, node20, leftoverRep, stateOkRep, stateIncRep, packsRep] = await Promise.all([
    doctorReport(cleanFx),
    doctorOn('24.0.0'),
    doctorOn('22.14.0'),
    doctorOn('20.19.0'),
    doctorReport(leftoverFx),
    doctorReport(stateOkFx),
    doctorReport(stateIncFx),
    doctorReport(packsFx),
  ]);

  const clean = cleanRep.find;

  // The full run (no --quick) reaches the slow checks, the job definitions among them: it must
  // finish with a report (a full run once crashed on an unimported helper there).
  const fullFx = makeFixture('full');
  // On, but with a zone that nobody knows: a warning that names the job, beside the row that says the files are valid.
  const typo = path.join(fullFx.ws, 'mods', 'made-up', 'jobs', 'typo');
  jsonFile(path.join(typo, 'config.yaml'), { name: 'typo', frequency: 'daily', time: '10:00', timezone: 'Europe/Londn', runner: 'node', model: 'none', exec: { command: 'node', args: ['job.mjs'], base: 'job' }, display: { name: 'Typo', label: 'T', color: '#111111' }, managedBy: 'jobs', outputs: ['x.json'] });
  fs.writeFileSync(path.join(typo, 'job.mjs'), '');
  fs.writeFileSync(path.join(fullFx.ws, 'mods', 'made-up', 'dodd.module.yaml'), 'name: made-up\n');
  fs.writeFileSync(path.join(fullFx.ws, 'dodd.config.yaml'), 'moduleRoots: [mods]\nlessons:\n  notFailures: [HOLD, 42]\n');
  const full = await doctorReport(fullFx, [], { quick: false });
  const schedules = full.rows.filter((row) => row.check === 'job schedule');
  assert.deepEqual(schedules.map((row) => row.result), ['warn'], JSON.stringify(schedules));
  assert.match(schedules[0].detail, /^\[typo\] does not start by itself: unknown time zone 'Europe\/Londn'/);
  assert.match(full.find('Config', 'lessons.notFailures')?.detail ?? '', /entry 2 is not a text/, 'a broken entry has a row of its own name');
  assert.equal(full.find('Config', 'job definitions')?.result, 'ok', JSON.stringify(full.find('Config', 'job definitions')));
  assert.match(full.find('Config', 'job definitions').detail, /job definition\(s\) valid/);
  assert.equal(node24?.result, 'ok');
  assert.equal(node22?.result, 'warn', 'Node 22 is a warning, not a failure');
  assert.match(node22.detail, /Node 24 or newer/);
  assert.equal(node20?.result, 'fail');

  // Private state is reported as absent (a fresh clone), never as an error or an empty success.
  assert.equal(clean('Workspace', 'private state')?.result, 'info');
  assert.match(clean('Workspace', 'private state').detail, /^absent: .*restore/);
  assert.equal(clean('Config', 'ignored settings'), undefined, 'no note when nothing is left over');
  assert.equal(claude(clean, 'dodd plugin installation')?.result, 'info');
  assert.equal(claude(clean, 'statusline quota writer')?.result, 'warn');
  assert.match(claude(clean, 'quota telemetry').detail, /--only statusline/);

  // The retired exchange has no Doctor section: a leftover exchange setting (instance name, comm folder,
  // gh account) adds no Exchange or comm folder row, and the folder is never looked at.
  const leftover = leftoverRep.find;
  const doctorRows = leftoverRep.rows;
  assert.equal(leftover('Config', 'instance')?.result, 'info');
  assert.deepEqual(doctorRows.filter((row) => row.section === 'Exchange' || /exchange|comm folder/i.test(row.check)), []);
  assert.ok(!JSON.stringify(doctorRows).includes(gone), 'doctor must not name or probe the old comm folder');
  // Settings for the removed support are one note (info), naming each key, never an error.
  const ignoredRow = leftover('Config', 'ignored settings');
  assert.equal(ignoredRow?.result, 'info');
  for (const key of ['modules.teamcity-ci', 'modules.exchange', 'jobs.ci-sync', 'jobs.exchange-fetch']) assert.ok(ignoredRow.detail.includes(key), key);
  assert.match(ignoredRow.detail, /safe to delete/);
  assert.ok(!doctorRows.some((row) => row.result === 'fail' && row.section === 'Config'), 'a leftover setting is not a failure');

  assert.equal(stateOkRep.find('Workspace', 'private state')?.result, 'ok');
  assert.match(stateIncRep.find('Workspace', 'private state')?.detail, /^restore incomplete/);

  // Packs: each contract pack's state, and a command naming a file that is not there (a pack that is not built).
  const packs = packsRep.find;
  assert.equal(packs('Packs', 'pack fx-built')?.result, 'ok');
  assert.equal(packs('Packs', 'pack fx-built').detail, 'active');
  assert.equal(packs('Packs', 'pack fx-off')?.result, 'info');
  assert.match(packs('Packs', 'pack fx-off').detail, /^off/);
  assert.equal(packs('Packs', 'pack fx-unbuilt')?.result, 'ok', 'the pack is active; only its command is unbuilt');
  assert.equal(packs('Packs', 'pack fx-unbuilt command fx-unbuilt-cmd')?.result, 'warn');
  assert.equal(packs('Packs', 'pack fx-unbuilt command fx-unbuilt-cmd').detail, "pack 'fx-unbuilt' is not built: run its build step");
  assert.equal(packs('Packs', 'pack fx-built command fx-built-cmd'), undefined, 'a built pack has no command warning');

  // Wave 2: plugin/statusline/agy-sync progression scenarios (isolated copies so each state runs concurrently).
  const pluginsWrongFx = makeFixture('plugins-wrong');
  const pluginsEmptyRateFx = makeFixture('plugins-empty-rate');
  const setupPluginsBase = (fx) => {
    jsonFile(path.join(fx.ws, '.claude', 'settings.json'), { enabledPlugins: { 'dodd@dodd': true } });
    jsonFile(path.join(fx.claudeDir, 'settings.json'), {
      statusLine: { type: 'command', command: buildStatuslineCommand({ coreDir: core }) },
    });
    fs.mkdirSync(path.join(fx.agyHome, 'config'), { recursive: true });
  };
  setupPluginsBase(pluginsFx);
  setupPluginsBase(pluginsWrongFx);
  setupPluginsBase(pluginsEmptyRateFx);

  const wrongCache = path.join(pluginsWrongFx.claudeDir, 'plugins', 'cache', 'dodd');
  jsonFile(path.join(wrongCache, '.claude-plugin', 'plugin.json'), { name: 'dodd' });
  jsonFile(path.join(pluginsWrongFx.claudeDir, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'dodd@dodd': [
    { scope: 'project', projectPath: path.join(tmp, 'another-workspace'), installPath: wrongCache },
    { scope: 'user', installPath: path.join(wrongCache, 'missing') },
  ] } });
  jsonFile(path.join(pluginsEmptyRateFx.claudeDir, 'state', 'rate-limits.json'), { rate_limits: null });

  const installedFx = makeFixture('plugins-installed');
  setupPluginsBase(installedFx);
  const cache = path.join(installedFx.claudeDir, 'plugins', 'cache', 'dodd');
  jsonFile(path.join(cache, '.claude-plugin', 'plugin.json'), { name: 'dodd' });
  jsonFile(path.join(installedFx.claudeDir, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'dodd@dodd': [{ scope: 'project', projectPath: installedFx.ws, installPath: cache }] } });
  const explicitHome = path.join(installedFx.dir, 'explicit-antigravity');
  fs.mkdirSync(path.join(explicitHome, 'config'), { recursive: true });
  const syncArgs = ['--ws', installedFx.ws, '--only', 'plugin', '--json'];

  const [enabledRep, wrongRep, emptyRateRep, statusline, sync, explicit] = await Promise.all([
    doctorReport(pluginsFx),
    doctorReport(pluginsWrongFx),
    doctorReport(pluginsEmptyRateFx),
    runScript(installedFx, 'statusline.mjs', [], { input: JSON.stringify({ rate_limits: { five_hour: { used_percentage: 12 } } }) }),
    runScript(installedFx, 'agy-sync.mjs', syncArgs),
    runScript(installedFx, 'agy-sync.mjs', [...syncArgs, '--agy-home', explicitHome, '--check']),
  ]);

  const enabled = enabledRep.find;
  assert.equal(claude(enabled, 'dodd plugin installation')?.result, 'warn');
  assert.match(claude(enabled, 'dodd plugin installation').detail, /claude plugin install dodd@dodd/);
  assert.match(claude(enabled, 'statusline quota writer').detail, /configured/);
  assert.equal(claude(enabled, 'quota telemetry').result, 'info');
  assert.match(claude(enabled, 'quota telemetry').detail, /terminal/);
  assert.doesNotMatch(claude(enabled, 'quota telemetry').detail, /claude-sync/);
  assert.match(enabled('Antigravity', 'plugin').detail, /--agy-home/);
  assert.ok(enabled('Antigravity', 'home').detail.includes(pluginsFx.agyHome));

  assert.equal(claude(wrongRep.find, 'dodd plugin installation').result, 'warn');
  assert.equal(claude(emptyRateRep.find, 'quota telemetry').result, 'info', 'a statusline file without quota windows is not telemetry');

  assert.equal(statusline.status, 0, statusline.stderr);
  assert.match(statusline.stdout, /5h:12%/);
  assert.equal(sync.status, 0, sync.stderr);
  assert.equal(JSON.parse(sync.stdout).agyHome, installedFx.agyHome);
  assert.equal(JSON.parse(explicit.stdout).agyHome, explicitHome);
  assert.equal(JSON.parse(explicit.stdout).pieces.plugin.status, 'missing');

  const [observedRep, defaultRep] = await Promise.all([
    doctorReport(installedFx, ['--agy-home', explicitHome]),
    doctorReport(installedFx),
  ]);
  const observed = observedRep.find;
  assert.equal(claude(observed, 'dodd plugin installation').result, 'ok');
  assert.equal(claude(observed, 'quota telemetry').result, 'ok');
  assert.match(claude(observed, 'quota telemetry').detail, /observed/i);
  assert.ok(observed('Antigravity', 'home').detail.includes(explicitHome));
  assert.ok(defaultRep.find('Antigravity', 'plugin').detail.includes(installedFx.agyHome));
  assert.equal(fs.existsSync(path.join(installedFx.home, '.gemini')), false, 'default Antigravity home was untouched');

  // A workspace that runs the council's job had the skills for developing Dodd in the dodd plugin: it is told where they are now.
  {
    const maintainer = async (name, job, plugins) => {
      const fx = makeFixture(name);
      setupPluginsBase(fx);
      if (job) fs.writeFileSync(path.join(fx.ws, 'dodd.config.yaml'), 'jobs:\n  council-queue-reporter: { enabled: true }\n');
      if (plugins) jsonFile(path.join(fx.ws, '.claude', 'settings.json'), { enabledPlugins: { 'dodd@dodd': true, ...plugins } });
      return claude((await doctorReport(fx)).find, 'dodd-maintainer plugin');
    };
    const [told, has, normal] = await Promise.all([maintainer('maint-told', true), maintainer('maint-has', true, { 'dodd-maintainer@dodd': true }), maintainer('maint-normal', false)]);
    assert.equal(told?.result, 'info');
    assert.match(told.detail, /claude plugin install dodd-maintainer@dodd --scope project/);
    assert.deepEqual([has, normal], [undefined, undefined], 'nothing to say to one that has it, or to a normal install');
  }

  // The installed plugin is a cached copy: an older version, or changed hooks under the same version, is a
  // warning with the exact update command; a matching copy is ok; an unreadable version is skipped, never failed.
  {
    const corePlugin = path.join(core, 'plugins', 'dodd');
    const coreVersion = JSON.parse(fs.readFileSync(path.join(corePlugin, '.claude-plugin', 'plugin.json'), 'utf8')).version;
    const copyPlugin = (fx, name, { version, hooks = 'copy', registered } = {}) => {
      setupPluginsBase(fx);
      const dir = path.join(fx.claudeDir, 'plugins', 'cache', name);
      jsonFile(path.join(dir, '.claude-plugin', 'plugin.json'), version === undefined ? { name: 'dodd' } : { name: 'dodd', version });
      if (hooks === 'copy') {
        fs.cpSync(path.join(corePlugin, 'hooks'), path.join(dir, 'hooks'), { recursive: true });
        fs.copyFileSync(path.join(corePlugin, 'run-hook.mjs'), path.join(dir, 'run-hook.mjs'));
      } else if (hooks === 'edited') {
        fs.cpSync(path.join(corePlugin, 'hooks'), path.join(dir, 'hooks'), { recursive: true });
        fs.appendFileSync(path.join(dir, 'hooks', 'hooks.json'), '\n');
        fs.writeFileSync(path.join(dir, 'hooks', 'extra-hook.mjs'), '// changed without a version bump\n');
        fs.copyFileSync(path.join(corePlugin, 'run-hook.mjs'), path.join(dir, 'run-hook.mjs'));
      }
      jsonFile(path.join(fx.claudeDir, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'dodd@dodd': [{ scope: 'user', installPath: dir, ...(registered ? { version: registered } : {}) }] } });
    };
    const fxs = { current: makeFixture('plugin-current'), stale: makeFixture('plugin-stale'), drift: makeFixture('plugin-drift'), unknown: makeFixture('plugin-unknown'), none: makeFixture('plugin-none'), crlf: makeFixture('plugin-crlf'), tests: makeFixture('plugin-tests') };
    copyPlugin(fxs.current, 'dodd', { version: coreVersion });
    copyPlugin(fxs.stale, 'dodd', { version: '0.16.0', registered: '0.16.0' });
    copyPlugin(fxs.drift, 'dodd', { version: coreVersion, hooks: 'edited' });
    copyPlugin(fxs.unknown, 'dodd', {});
    copyPlugin(fxs.crlf, 'dodd', { version: coreVersion });
    copyPlugin(fxs.tests, 'dodd', { version: coreVersion });
    fs.writeFileSync(path.join(fxs.tests.claudeDir, 'plugins', 'cache', 'dodd', 'hooks', 'older.selftest.mjs'), '// only a self-test differs\n');
    for (const file of fs.readdirSync(path.join(fxs.crlf.claudeDir, 'plugins', 'cache', 'dodd', 'hooks')).filter((n) => n.endsWith('.json'))) {
      const p = path.join(fxs.crlf.claudeDir, 'plugins', 'cache', 'dodd', 'hooks', file);
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/\r?\n/g, '\r\n'));
    }
    const reps = Object.fromEntries(await Promise.all(Object.entries(fxs).map(async ([k, fx]) => [k, await doctorReport(fx)])));
    const version = (k) => claude(reps[k].find, 'dodd plugin version');
    assert.equal(version('current')?.result, 'ok', JSON.stringify(version('current')));
    assert.match(version('current').detail, new RegExp(coreVersion.replace(/\./g, '\\.')));
    assert.equal(version('stale')?.result, 'warn', JSON.stringify(version('stale')));
    assert.match(version('stale').detail, new RegExp(`installed 0\\.16\\.0, this core ships ${coreVersion.replace(/\./g, '\\.')}`));
    assert.ok(version('stale').detail.includes(`claude plugin update dodd@dodd --scope user with CLAUDE_CONFIG_DIR set to ${fxs.stale.claudeDir}`), version('stale').detail);
    assert.ok(!version('stale').detail.includes('CLAUDE_CONFIG_DIR="'), 'no bash-only env prefix in the command');
    assert.equal(version('drift')?.result, 'warn', JSON.stringify(version('drift')));
    assert.match(version('drift').detail, /hooks differ/);
    assert.equal(version('unknown')?.result, 'skip', JSON.stringify(version('unknown')));
    assert.equal(version('none'), undefined, 'no installed copy: no version row (the installation row already says so)');
    assert.equal(version('crlf')?.result, 'ok', 'line endings alone are not drift');
    assert.equal(version('tests')?.result, 'ok', 'a self-test alone is not drift: a release does not ask for a new version for it');
    for (const k of Object.keys(fxs)) assert.notEqual(reps[k].find('Claude Code', 'dodd plugin version')?.result, 'fail', k);
  }

  // Each installed copy gets its own update advice, also when a user and a project entry share one path. The project's
  // command belongs in the project's folder: elsewhere it can update another project's entry and still say it worked.
  {
    const coreVersion = JSON.parse(fs.readFileSync(path.join(core, 'plugins', 'dodd', '.claude-plugin', 'plugin.json'), 'utf8')).version;
    const advice = async (name, scopes, { source, version = '0.16.0', hooks = false } = {}) => {
      const fx = makeFixture(`plugin-advice-${name}`);
      setupPluginsBase(fx);
      const plugins = path.join(fx.claudeDir, 'plugins');
      const installPath = path.join(plugins, 'cache', 'dodd');
      jsonFile(path.join(installPath, '.claude-plugin', 'plugin.json'), { name: 'dodd', version });
      if (hooks) for (const name of ['hooks', 'run-hook.mjs']) fs.cpSync(path.join(core, 'plugins', 'dodd', name), path.join(installPath, name), { recursive: true });
      if (source) jsonFile(path.join(plugins, 'known_marketplaces.json'), { dodd: { source } });
      jsonFile(path.join(plugins, 'installed_plugins.json'), { version: 2, plugins: { 'dodd@dodd': scopes.map((scope) => ({ scope, installPath, version, ...(scope === 'user' ? {} : { projectPath: fx.ws }) })) } });
      const rows = (await doctorReport(fx)).rows.filter((r) => r.check === 'dodd plugin version');
      return { rows: rows.map((r) => r.detail), results: rows.map((r) => r.result), folder: `run from this project's folder (${fx.ws})`, command: (scope) => `claude plugin update dodd@dodd --scope ${scope} with CLAUDE_CONFIG_DIR set to ${fx.claudeDir}` };
    };
    const here = { source: 'directory', path: core };
    const [both, user, project, local, inPlace, drifted, elsewhere, github, fine] = await Promise.all([
      advice('both', ['user', 'project']), advice('user', ['user']), advice('project', ['project']), advice('local', ['local']),
      advice('in-place', ['user', 'project'], { source: here }), advice('in-place-drift', ['user'], { source: here, version: coreVersion }),
      advice('elsewhere', ['user'], { source: { source: 'directory', path: tmp } }), advice('github', ['user'], { source: { source: 'github', repo: 'o/r' } }),
      advice('fine', ['user', 'project'], { version: coreVersion, hooks: true }),
    ]);
    assert.deepEqual([fine.rows, fine.results], [[`user and project scope: ${coreVersion}, hooks match this core`], ['ok']], 'one shared copy with nothing to do: one line');
    assert.equal(both.rows.length, 2, 'one line per installed copy');
    assert.ok(both.rows[0].startsWith('user scope: ') && both.rows[0].includes(both.command('user')) && !both.rows[0].includes(both.folder), both.rows[0]);
    assert.ok(both.rows[1].startsWith('project scope: ') && both.rows[1].includes(`${both.command('project')}, ${both.folder}`), both.rows[1]);
    assert.equal(user.rows.length, 1);
    assert.ok(user.rows[0].endsWith(`${user.command('user')}, then restart the session`), 'one user copy: the short advice');
    for (const [one, scope] of [[project, 'project'], [local, 'local']]) {
      assert.equal(one.rows.length, 1);
      assert.ok(one.rows[0].endsWith(`${one.command(scope)}, ${one.folder}, then restart the session`), one.rows[0]);
    }
    // A marketplace that is this core's own folder: Claude Code reads the plugin there, not in the recorded copy.
    assert.equal(inPlace.rows.length, 2);
    for (const row of [...inPlace.rows, ...drifted.rows]) {
      assert.match(row, /reads the plugin from this core's folder.*new session or \/reload-plugins/);
      assert.match(row, /"Read from".*claude plugin update dodd@dodd/, 'an older Claude Code still gets the command');
      assert.doesNotMatch(row, /only with the plugin update/);
    }
    assert.ok(inPlace.rows[1].includes(inPlace.folder));
    assert.deepEqual([...inPlace.results, ...drifted.results], ['info', 'info', 'info'], 'nothing is wrong, and a new session does not change the record');
    for (const one of [elsewhere, github]) assert.match(one.rows[0], /only with the plugin update: claude plugin update/);
  }

  // A release artifact's Core rows: integrity against dodd-release.json instead of git. A fixture
  // tree is assembled into an artifact by the release library, then tampered with step by step.
  const art = path.join(tmp, 'artifact core');
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(art, rel)), { recursive: true });
    fs.writeFileSync(path.join(art, rel), text);
  };
  const SQLITE = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node';
  const SHARP = 'node_modules/@img/sharp-fixture/lib/sharp.node';
  put('package.json', '{"name":"fixture","version":"1.2.3"}\n');
  put('packages/core-lib/package.json', '{"name":"@dodd/core-lib"}\n');
  put('apps/control-plane/.next/BUILD_ID', 'fixture-build\n');
  // A prerendered route as Next ships it, and below the copy a running dashboard leaves in its route cache.
  const ICON = '<svg/>\n';
  const ICON_META = { status: 200, headers: { 'cache-control': 'public, max-age=31536000', 'content-type': 'image/svg+xml' }, routeCache: { isFallback: false } };
  put('apps/control-plane/.next/server/app/icon.svg.body', ICON);
  put('apps/control-plane/.next/server/app/icon.svg.meta', JSON.stringify(ICON_META));
  put(SQLITE, 'native\n');
  put(SHARP, 'sharp native\n');
  createLink(art, { path: 'node_modules/@dodd/core-lib', target: '../../packages/core-lib', type: 'dir' });
  const host = { platform: process.platform, arch: process.arch };
  await assembleArtifact({ root: art, outDir: path.join(tmp, 'artifact out'), buildIdFile: 'apps/control-plane/.next/BUILD_ID', release: {
    kind: 'core', name: 'dodd-core', repo: 'Dodd-Zone/dodd', version: '1.2.3', commit: 'ab'.repeat(20), sourceDateEpoch: 1700000000,
    ...host, node: { version: process.version, abi: process.versions.modules },
  } });
  const otherAbi = { version: 'v0.0.0', abi: '1' };
  const sameAbi = { version: process.version, abi: process.versions.modules };
  const artRows = (opts = {}) => Object.fromEntries(artifactCoreRows(art, { checkModes: false, node: otherAbi, ...opts }).map((r) => [r.check, r]));
  let a = artRows();
  assert.equal(a['release artifact']?.result, 'info');
  assert.match(a['release artifact'].detail, /^dodd-core 1\.2\.3 for .* \(tag v1\.2\.3, commit abababababab\)/);
  assert.equal(a.integrity?.result, 'ok', a.integrity?.detail);
  assert.match(a.integrity.detail, /^7 files and 1 links match dodd-release\.json/);
  assert.equal(a.platform, undefined);
  // The launcher's quick check: a valid manifest for this platform with the release's build.
  assert.equal(artifactStartProblem(art), null);
  const artAlias = path.join(tmp, 'artifact alias');
  fs.symlinkSync(art, artAlias, 'junction');
  assert.equal(artifactStartProblem(artAlias), null, 'the start check passes through a link to the core');
  fs.unlinkSync(artAlias);
  assert.match(artifactStartProblem(art, { host: 'plan9-x64' }), /built for .*, this machine is plan9-x64/);
  // What the running core writes is not a change: Next's runtime cache and trace, ensure-native's aside copy.
  put('apps/control-plane/.next/cache/fetch-cache/x', 'runtime\n');
  put('apps/control-plane/.next/trace', 'runtime trace\n');
  put(`${SQLITE}.shared-12-34`, 'old binary\n');
  assert.equal(artRows().integrity.result, 'ok', 'runtime files are not extra');
  // A normal dashboard run also leaves Next's route cache (served icon.svg) under .next/server and, beside
  // .next, the remote-access launcher's owner records (a folder per launch, with an ignore file).
  const ROUTES = 'apps/control-plane/.next/server/route-cache/';
  const ENTRY = `${ROUTES}APP_ROUTE/46324d98b8e71cdc62410a339bc8cac206ca0a652c8fd0a60955b78d02081b73/$/icon.svg`;
  put(`${ENTRY}.body`, ICON);
  put(`${ENTRY}.meta`, JSON.stringify({ ...ICON_META, routeCacheLastModified: 1700000000000 }));
  put('apps/control-plane/..next.dodd-owners/.gitignore', '*\n');
  put('apps/control-plane/..next.dodd-owners/owner-1234/state.json', '{}\n');
  fs.mkdirSync(path.join(art, 'apps/control-plane/..next.dodd-owners/owner-empty'), { recursive: true });
  fs.mkdirSync(path.join(art, ROUTES, 'APP_ROUTE/empty'), { recursive: true });
  assert.equal(artRows().integrity.result, 'ok', artRows().integrity.detail);
  // The route cache is judged by content: a copy passes only while it says what the shipped file says.
  const flagged = (rel, text, why) => {
    const before = fs.existsSync(path.join(art, rel)) ? fs.readFileSync(path.join(art, rel)) : null;
    put(rel, text);
    const row = artRows().integrity;
    assert.equal(row.result, 'fail', why);
    assert.ok(row.detail.startsWith(`1 not in the release (${rel})`), `${why}: ${row.detail}`);
    if (before) put(rel, before);
    else fs.rmSync(path.join(art, rel));
  };
  flagged(`${ENTRY}.body`, '<svg></svg>\n', 'a body with other bytes');
  flagged(`${ENTRY}.meta`, JSON.stringify({ ...ICON_META, status: 404 }), 'a meta with another status');
  flagged(`${ENTRY}.meta`, JSON.stringify({ ...ICON_META, headers: { ...ICON_META.headers, 'content-type': 'text/plain' } }), 'a meta with another header value');
  flagged(`${ENTRY}.meta`, JSON.stringify({ ...ICON_META, headers: { ...ICON_META.headers, 'x-other': '1' } }), 'a meta with an added header');
  flagged(`${ENTRY}.meta`, '{', 'a meta that is not JSON');
  flagged(`${ENTRY}.html`, ICON, 'another file type');
  flagged(`${ENTRY.replace('icon.svg', 'other.svg')}.body`, ICON, 'an entry with no shipped counterpart');
  flagged(`${ROUTES}icon.svg.body`, ICON, 'an entry outside the folders Next uses');
  put(`${ENTRY}.meta`, JSON.stringify({ routeCacheLastModified: 1, headers: Object.fromEntries(Object.entries(ICON_META.headers).reverse()), status: 200 }));
  assert.equal(artRows().integrity.result, 'ok', 'the time and the key order do not count');
  // A path that climbs out is never the running core's, under any of its folders.
  const manifest = JSON.parse(fs.readFileSync(path.join(art, 'dodd-release.json'), 'utf8'));
  assert.equal(isRouteCacheCopy(art, manifest, `${ENTRY}.body`), true);
  for (const sep of ['/', '\\']) {
    assert.equal(isRouteCacheCopy(art, manifest, `${ENTRY.replace('icon.svg', ['x', '..', 'icon.svg'].join(sep))}.body`), false);
    assert.equal(isRuntimeFile(`apps/control-plane/.next/cache/${['x', '..', '..', 'BUILD_ID'].join(sep)}`), false);
  }
  assert.equal(isRouteCacheCopy(art, manifest, `${ROUTES}../`), false);
  assert.equal(isRuntimeFile('apps/control-plane/..next.dodd-owners/.gitignore'), true);
  assert.equal(isRuntimeFile('apps/control-plane/..next.dodd-owners/owner-empty/'), true);
  // Anchored: the same names elsewhere, and build output next to them, are still extra.
  for (const rel of [`node_modules/x/${ENTRY}.body`, ROUTES.slice(0, -1), 'apps/control-plane/.next/server/app/route-cache/icon.svg.body']) assert.equal(isRouteCacheCopy(art, manifest, rel), false, rel);
  assert.equal(isRuntimeFile('apps/control-plane/..next.dodd-owners'), false);
  assert.equal(isRuntimeFile('apps/control-plane/..next.dodd-owners-x/a'), false);
  assert.equal(isRuntimeFile('apps/other/..next.dodd-owners/a'), false);
  put('apps/control-plane/.next/server/chunks/planted.js', 'planted\n');
  assert.match(artRows().integrity.detail, /^1 not in the release \(apps\/control-plane\/\.next\/server\/chunks\/planted\.js\)/, 'an extra file beside the runtime paths is still flagged, alone');
  fs.rmSync(path.join(art, 'apps/control-plane/.next/server/chunks'), { recursive: true });
  fs.rmSync(path.join(art, 'apps/control-plane/.next/server/route-cache'), { recursive: true });
  fs.rmSync(path.join(art, 'apps/control-plane/..next.dodd-owners'), { recursive: true });
  // The ignore list is anchored: the same names elsewhere, or under another part of .next, are extra.
  assert.equal(isRuntimeFile('node_modules/x/apps/control-plane/.next/cache/a.js'), false);
  assert.equal(isRuntimeFile('apps/control-plane/.next/trace/x'), false);
  assert.equal(isRuntimeFile('apps/control-plane/.next/server/x.js'), false);
  assert.equal(isRuntimeFile('node_modules/better-sqlite3/build/Release/other.node.shared-1-2', [SQLITE]), false, 'an aside copy counts only for a native binary itself');
  assert.equal(isRuntimeFile(`${SQLITE}.shared-1-x`, [SQLITE]), false);
  put('apps/control-plane/.next/server/x.js', 'planted\n');
  assert.match(artRows().integrity.detail, /1 not in the release \(apps\/control-plane\/\.next\/server\/x\.js\)/);
  fs.rmSync(path.join(art, 'apps/control-plane/.next/server/x.js'));
  // better-sqlite3's binary replaced for another Node ABI is ensure-native's repair: integrity holds
  // but never says every file matches. With the build's own ABI it is a change.
  put(SQLITE, 'rebuilt\n');
  a = artRows();
  assert.equal(a.integrity.result, 'ok', a.integrity.detail);
  assert.match(a.integrity.detail, /^6 of 7 files and 1 links match dodd-release\.json; node_modules\/better-sqlite3\/build\/Release\/better_sqlite3\.node was replaced by ensure-native/);
  assert.equal(a['native modules']?.result, 'info');
  assert.equal(artRows({ node: sameAbi }).integrity.result, 'fail', 'the same ABI needs no repair');
  // With the installer's receipt, the repair must be the one it recorded.
  assert.equal(artRows({ repaired: { [SQLITE]: '0'.repeat(64) } }).integrity.result, 'fail');
  const digest = crypto.createHash('sha256').update('rebuilt\n').digest('hex');
  assert.equal(artRows({ repaired: { [SQLITE]: digest } }).integrity.result, 'ok');
  // doctor passes no record itself: it is read from the receipt in the folder. One without this binary says nothing about it.
  const receipt = (repaired) => put('.dodd-release-receipt.json', JSON.stringify({ repaired }));
  receipt({ [SQLITE]: digest });
  assert.equal(artRows().integrity.result, 'ok');
  receipt({ [SQLITE]: '0'.repeat(64) });
  assert.equal(artRows().integrity.result, 'fail', 'changed again since the recorded repair');
  receipt({});
  assert.equal(artRows().integrity.result, 'ok');
  fs.rmSync(path.join(art, '.dodd-release-receipt.json'));
  // Any other changed native binary (sharp's) is a change, whatever the ABI.
  put(SHARP, 'junk\n');
  a = artRows();
  assert.equal(a.integrity.result, 'fail');
  assert.match(a.integrity.detail, /1 changed \(node_modules\/@img\/sharp-fixture\/lib\/sharp\.node\)/);
  put(SHARP, 'sharp native\n');
  // Changed, extra and missing files and a missing link fail, each named.
  put('package.json', '{"name":"fixture","version":"9.9.9"}\n');
  put('ops/added.mjs', 'export {};\n');
  fs.mkdirSync(path.join(art, 'ops', 'empty-added'), { recursive: true });
  fs.mkdirSync(path.join(art, 'apps/control-plane/.next/cache/images'), { recursive: true });
  fs.rmSync(path.join(art, 'apps/control-plane/.next/BUILD_ID'));
  fs.rmSync(path.join(art, 'node_modules/@dodd/core-lib'), { recursive: false, force: true });
  a = artRows();
  assert.equal(a.integrity.result, 'fail');
  for (const re of [/1 changed \(package\.json\)/, /1 missing \(apps\/control-plane\/\.next\/BUILD_ID\)/, /1 not in the release \(ops\/added\.mjs\)/, /2 empty folder\(s\) not in the release \(node_modules\/@dodd, ops\/empty-added\)/, /1 link\(s\) missing \(node_modules\/@dodd\/core-lib\)/, /reinstall this release/]) assert.match(a.integrity.detail, re);
  assert.match(artifactStartProblem(art), /shipped dashboard build .*missing.* is not the release's \(fixture-build\)/);
  put('apps/control-plane/.next/BUILD_ID', 'another-build\n');
  assert.match(artifactStartProblem(art), /\(apps\/control-plane\/\.next\/BUILD_ID: another-build\) is not the release's/);
  // Another platform's artifact, and an unreadable or empty manifest.
  assert.equal(artRows({ host: 'plan9-x64' }).platform?.result, 'fail');
  fs.writeFileSync(path.join(art, 'dodd-release.json'), '{}\n');
  assert.match(artifactStartProblem(art), /not a valid release manifest/);
  fs.writeFileSync(path.join(art, 'dodd-release.json'), '{ not json');
  assert.match(artifactStartProblem(art), /cannot be read/);
  a = artRows();
  assert.equal(a['release manifest']?.result, 'fail');
  assert.equal(a.integrity, undefined);

  // Two services on one port is said before a start fails.
  const portFx = makeFixture('one-port');
  portFx.env.DODD_MCP_PORT = '39461';
  const onePort = (await doctorReport(portFx, ['--port', '39461'])).find('Dashboard', 'MCP HTTP');
  assert.equal(onePort?.result, 'fail', JSON.stringify(onePort));
  assert.match(onePort.detail, /two services on one port.*DODD_MCP_PORT is 39461.*Unset/);
  // So are a value that is no port and one that a moved dashboard may not use, each with what to do.
  portFx.env.DODD_MCP_PORT = 'abc';
  const noPort = (await doctorReport(portFx, ['--port', '39461'])).find('Dashboard', 'MCP HTTP');
  assert.ok(noPort.result === 'fail' && /invalid DODD_MCP_PORT \(abc\).*does not start\. Unset/.test(noPort.detail), JSON.stringify(noPort));
  portFx.env.DODD_MCP_PORT = '38474';
  const keptPort = (await doctorReport(portFx, ['--port', '39461'])).find('Dashboard', 'MCP HTTP');
  assert.ok(keptPort.result === 'warn' && /38472 to 38475.*does not start\. Unset/.test(keptPort.detail), JSON.stringify(keptPort));

  // A port that a silent program has is named, unless the server is off on purpose; so is what to do about one that answers something else.
  let answer = null;
  const holder = net.createServer((s) => { s.on('error', () => {}); s.resume(); answer ? s.end(answer) : s.destroy(); });
  await new Promise((r) => holder.listen(0, '127.0.0.1', r));
  portFx.env.DODD_MCP_PORT = String(holder.address().port);
  const mcpRow = async () => (await doctorReport(portFx, ['--port', '39461'])).find('Dashboard', 'MCP HTTP');
  let taken = await mcpRow();
  assert.ok(taken.result === 'warn' && /is in use.*stop that program or set DODD_MCP_PORT/.test(taken.detail), JSON.stringify(taken));
  portFx.env.DODD_MCP_HTTP = '0';
  taken = await mcpRow();
  assert.ok(taken.result === 'skip' && !/stop/.test(taken.detail), JSON.stringify(taken));
  delete portFx.env.DODD_MCP_HTTP;
  answer = 'HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n';
  taken = await mcpRow();
  assert.ok(taken.result === 'fail' && /http 404.*stop the program that has port \d+ or set DODD_MCP_PORT/.test(taken.detail), JSON.stringify(taken));
  // The MCP server of another workspace is a healthy Dodd: nobody is told to stop it.
  const theirs = JSON.stringify({ ok: true, service: 'dodd-mcp', workspace: path.join(tmp, 'another') });
  answer = `HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(theirs)}\r\nconnection: close\r\n\r\n${theirs}`;
  taken = await mcpRow();
  assert.ok(taken.result === 'fail' && /not this workspace: set DODD_MCP_PORT to a free port/.test(taken.detail) && !/stop/.test(taken.detail), JSON.stringify(taken));
  await new Promise((r) => holder.close(r));

  // A launcher that `dodd start` refuses is named here too, but not where a pack's adapter starts the workspace.
  const launcherFx = makeFixture('launcher');
  fs.writeFileSync(path.join(launcherFx.ws, 'start.bat'), '@echo off\r\necho mine\r\n');
  const edited = (await doctorReport(launcherFx)).find('Workspace', 'launchers');
  assert.ok(edited?.result === 'fail' && /start\.bat is not a launcher that this Dodd knows.*rename it/.test(edited.detail), JSON.stringify(edited));
  fs.writeFileSync(path.join(launcherFx.ws, 'dodd.config.yaml'), 'launch: { strategy: fixture }\n');
  assert.equal((await doctorReport(launcherFx)).find('Workspace', 'launchers'), undefined);
  // Nor in a staging copy, which has launchers of its own, also when the core lies in a folder named dev; and a core without
  // its templates still reports instead of ending.
  const devCore = path.join(tmp, 'dev', 'core');
  fs.cpSync(scripts, path.join(devCore, 'ops', 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(scripts, '..', '..', 'package.json'), path.join(devCore, 'package.json'));
  for (const dir of ['packages', 'apps', 'node_modules']) fs.symlinkSync(path.resolve(scripts, '..', '..', dir), path.join(devCore, dir), 'junction');
  const fromDev = async () => JSON.parse((await runAsync([path.join(devCore, 'ops', 'scripts', 'doctor.mjs'), '--ws', launcherFx.ws, '--quick', '--json'], { env: launcherFx.env })).stdout).rows;
  const launchersOf = (rows) => rows.find((r) => r.section === 'Workspace' && r.check === 'launchers');
  fs.writeFileSync(path.join(launcherFx.ws, 'dodd.config.yaml'), '{}\n');
  const damaged = launchersOf(await fromDev());
  assert.ok(damaged?.result === 'fail' && /this Dodd is damaged/.test(damaged.detail), JSON.stringify(damaged));
  fs.writeFileSync(path.join(launcherFx.ws, 'dodd.config.yaml'), 'instance: { staging: true }\n');
  const stagingRows = await fromDev();
  assert.ok(stagingRows.length > 10 && launchersOf(stagingRows) === undefined, JSON.stringify(launchersOf(stagingRows)));
  for (const dir of ['packages', 'apps', 'node_modules']) fs.unlinkSync(path.join(devCore, dir));

  // A pack whose git status fails is not reported as a clean release.
  const brokenFx = makeFixture('broken-index');
  const brokenPack = path.join(brokenFx.dir, 'pack-repo');
  jsonFile(path.join(brokenPack, 'package.json'), { version: '1.0.0' });
  fs.mkdirSync(path.join(brokenPack, 'modules', 'm'), { recursive: true });
  fs.writeFileSync(path.join(brokenPack, 'modules', 'm', 'dodd.module.yaml'), 'name: m\n');
  const packGit = (...a) => execFileSync('git', ['-C', brokenPack, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { env: brokenFx.env, stdio: 'pipe' });
  packGit('init', '-q');
  packGit('add', '-A');
  packGit('commit', '-q', '-m', 'init');
  fs.writeFileSync(path.join(brokenPack, '.git', 'index'), 'not an index');
  fs.writeFileSync(path.join(brokenFx.ws, 'dodd.config.yaml'), `moduleRoots:\n  - ${JSON.stringify(path.join(brokenPack, 'modules'))}\n`);
  const release = (await doctorReport(brokenFx)).find('Packs', 'pack-repo release');
  assert.equal(release?.result, 'warn', JSON.stringify(release));
  assert.match(release.detail, /not known: git status failed/);

  console.log('doctor install selftest passed');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
