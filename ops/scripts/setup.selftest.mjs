// node ops/scripts/setup.selftest.mjs
// `dodd setup` on temp folders only: a temp HOME/USERPROFILE, a temp org, a stub runner for the
// harness sync, packs and start (one real claude-sync into a temp config dir). Never the real
// ~/.dodd, harness config or dashboard.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { coreRulesText } from '../../packages/core-lib/src/core-rules.mjs';
import { launchStrategy } from './lib/launch-strategy.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { addModuleRoot } from './lib/module-roots.mjs';
import { GITIGNORE, INSTALLS_SCHEMA, SetupError, acquireLock, holderGone, fillTemplate, layoutPaths, parseArgs, readInstalls, recordInstall, setup } from './setup.mjs';

const core = fileURLToPath(new URL('../../', import.meta.url));
const entry = path.join(core, 'ops', 'scripts', 'dodd.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-setup-'));
const yaml = yamlLib(core);
const lf = (s) => s.replace(/\r\n/g, '\n');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
/** The record stores real paths (macOS's /var is /private/var). */
const R = (p) => fs.realpathSync.native(p);
let n = 0;
const step = (name) => { n++; console.log(`ok ${n} - ${name}`); };
// Harness homes and the workspace from this shell must never leak into a test run.
const cleanEnv = (extra = {}) => {
  const env = { ...process.env, DODD_NO_BROWSER: '1', ...extra };
  for (const k of ['DODD_HOME', 'JARVIS_HOME', 'DODD_CORE', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'AGY_HOME', 'ANTIGRAVITY_HOME', 'GEMINI_HOME']) if (!(k in extra)) delete env[k];
  return env;
};

/** setup() with scripted answers and a recording runner. */
async function runSetup(argv, { home, answers = [], env = cleanEnv(), runner, gitAvailable = false, inLayout, core: from = core } = {}) {
  const lines = [];
  const calls = [];
  const asked = [];
  const code = await setup(parseArgs(['--core', from, ...argv]), {
    out: (s) => lines.push(s), env, home, gitAvailable, inLayout,
    ask: async (q, def) => { asked.push(q); return answers.length ? answers.shift() : def; },
    run: (file, args, opts) => { calls.push({ script: path.basename(file), args }); return runner ? runner(file, args, opts) : { status: 1, stdout: '', stderr: '' }; },
  });
  return { code, lines, calls, asked, text: lines.join('\n') };
}
const unlinkCore = (org) => { const l = path.join(org, 'dodd-core'); if (fs.lstatSync(l, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(l); };
/** Remove every link under `dir` without following it (junctions included). */
function unlinkAll(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, e.name);
    if (fs.lstatSync(at).isSymbolicLink()) fs.unlinkSync(at);
    else if (e.isDirectory()) unlinkAll(at);
  }
}
/** A minimal core (what setup reads) at `dir`, so refusal tests never point at a real folder. */
function fakeCore(dir) {
  fs.cpSync(path.join(core, 'templates', 'workspace'), path.join(dir, 'templates', 'workspace'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'packages', 'core-lib', 'src'), { recursive: true });
  fs.copyFileSync(path.join(core, 'packages/core-lib/src/pack-catalog.json'), path.join(dir, 'packages/core-lib/src/pack-catalog.json'));
  fs.copyFileSync(path.join(core, 'CLAUDE.core.md'), path.join(dir, 'CLAUDE.core.md'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"fixture","version":"0.0.0"}\n');
  return dir;
}

async function main() {
  // 1. Paths for both path styles, whatever this host is.
  const w = layoutPaths({ platform: 'win32', home: 'C:\\Profiles\\ann', core: 'C:\\src\\dodd' });
  assert.deepEqual(w, { org: 'C:\\Profiles\\ann\\dodd', ws: 'C:\\Profiles\\ann\\dodd\\dodd', coreLink: 'C:\\Profiles\\ann\\dodd\\dodd-core',
    marketplace: 'C:/Profiles/ann/dodd/dodd-core', installs: 'C:\\Profiles\\ann\\.dodd\\installs.json' });
  assert.equal(layoutPaths({ platform: 'win32', home: 'C:\\Profiles\\ann', core: 'D:\\org\\dodd-core' }).org, 'D:\\org', 'a core at <org>/dodd-core names its org');
  assert.equal(layoutPaths({ platform: 'win32', home: 'C:\\h', core: 'C:\\src\\dodd', org: 'E:\\Org', ws: 'e:\\org\\Work' }).ws, 'e:\\org\\Work', 'Windows compares the org case-insensitively');
  const p = layoutPaths({ platform: 'linux', home: '/srv/ann', core: '/srv/ann/dodd/dodd-core', ws: '/srv/ann/dodd/work' });
  assert.deepEqual(p, { org: '/srv/ann/dodd', ws: '/srv/ann/dodd/work', coreLink: '/srv/ann/dodd/dodd-core', marketplace: '/srv/ann/dodd/dodd-core', installs: '/srv/ann/.dodd/installs.json' });
  assert.throws(() => layoutPaths({ platform: 'linux', home: '/h', core: '/h/dodd/dodd-core', ws: '/elsewhere/ws' }), (e) => e.code === 'workspace-outside-org');
  assert.throws(() => layoutPaths({ platform: 'darwin', home: '/Profiles/a', core: '/x', org: '/O', ws: '/o/ws' }), (e) => e.code === 'workspace-outside-org', 'POSIX is case-sensitive');
  step('layout paths: Windows and POSIX forms, org from the core folder, workspace must sit in the org');
  for (const platform of ['win32', 'linux', 'darwin']) {
    const root = platform === 'win32' ? 'C:/org' : '/org';
    const layout = (name, org = root) => layoutPaths({ platform, core: '/src', home: '/home', org, ws: org + '/' + name });
    for (const name of ['CON', 'NuL.txt', 'PRN.a.b', 'aux .log', 'com1', 'LPT9.dat', 'com¹', 'conout$']) {
      assert.throws(() => layout(name), { code: 'workspace-reserved' }, platform + ': ' + name);
    }
    for (const name of ['nul:', 'x:stream', 'a::$DATA']) assert.throws(() => layout(name), { code: 'workspace-reserved' }, platform + ': ' + name);
    if (platform === 'win32') assert.throws(() => layout('work', root + '/Aux.bak/team'), { code: 'workspace-reserved' });
    else assert.doesNotThrow(() => layout('work', root + '/Aux/team'), 'a device name in an existing parent folder is Windows-only');
    assert.throws(() => layout('work', root + '/Aux.bak'), { code: 'workspace-reserved' }, platform + ': the org folder is created by setup');
    for (const name of ['COM0', 'LPT0.txt', 'nul.txt']) {
      const core = root + '/' + name + '/src';
      if (platform === 'win32') assert.throws(() => layoutPaths({ platform, home: root, core }), { code: 'workspace-reserved' });
      else assert.doesNotThrow(() => layoutPaths({ platform, home: root, core }));
    }
    for (const name of ['console', 'null.txt', 'com10', 'notes.con']) assert.doesNotThrow(() => layout(name));
  }
  step('device names and colons are refused in the folders setup creates on every platform, in parents only on Windows');

  // 2. Template filling: launchers unchanged (CRLF for .bat), paths and the name filled, both still parse.
  const bat = fillTemplate('start.bat', 'a\nb\r\n', {});
  assert.equal(bat, 'a\r\nb\r\n');
  assert.equal(fillTemplate('start.sh', 'a\r\nb\n', {}), 'a\nb\n');
  const settings = JSON.parse(fillTemplate('.claude/settings.json', read(core, 'templates/workspace/.claude/settings.json'), { marketplace: 'C:/Profiles/ann/dodd/dodd-core' }));
  assert.equal(settings.extraKnownMarketplaces.dodd.source.path, 'C:/Profiles/ann/dodd/dodd-core');
  const cfg = yaml.parse(fillTemplate('dodd.config.yaml', read(core, 'templates/workspace/dodd.config.yaml'), { name: 'Ann "A" O\'Brien: x #1' }));
  assert.equal(cfg.identity.name, 'Ann "A" O\'Brien: x #1');
  assert.deepEqual(cfg.moduleRoots, []);
  step('template filling keeps launchers, fills the marketplace path and a quoted name');

  // 3. Arguments.
  assert.deepEqual(parseArgs(['--sync', 'all']).sync, ['claude-code', 'codex', 'antigravity']);
  assert.deepEqual(parseArgs(['--sync', 'none', '--packs', 'none']).packs, []);
  assert.throws(() => parseArgs(['--sync', 'vim']), SetupError);
  assert.throws(() => parseArgs(['--org']), SetupError);
  assert.throws(() => parseArgs(['--name', 'a\nb']), SetupError);
  step('argument parsing');

  // 4. --yes on a fresh home: link, workspace, git init, installs.json; the launchers pass the template fingerprint check.
  const home = path.join(tmp, 'home dir');
  const org = path.join(tmp, 'org one');
  const ws = path.join(org, 'dodd');
  const first = await runSetup(['--yes', '--org', org, '--name', 'Test User'], { home, gitAvailable: true });
  assert.equal(first.code, 0, first.text);
  assert.equal(first.asked.length, 0, '--yes asks nothing');
  assert.ok(fs.lstatSync(path.join(org, 'dodd-core')).isSymbolicLink(), 'a clone elsewhere is linked as <org>/dodd-core');
  assert.equal(fs.realpathSync(path.join(org, 'dodd-core')).toLowerCase(), fs.realpathSync(core).toLowerCase());
  for (const f of ['start.bat', 'start.sh', 'open.bat', 'open.sh', '.gitattributes', '.claude/rules/content.md']) {
    assert.equal(lf(read(ws, f)), lf(read(core, 'templates/workspace', f)), `${f} is the template's`);
  }
  assert.equal(read(ws, 'start.bat').includes('\r\n'), true, '.bat keeps CRLF');
  assert.equal(read(ws, '.gitignore'), GITIGNORE.join('\n') + '\n');
  assert.equal(yaml.parse(read(ws, 'dodd.config.yaml')).identity.name, 'Test User');
  assert.equal(JSON.parse(read(ws, '.claude/settings.json')).extraKnownMarketplaces.dodd.source.path, path.join(org, 'dodd-core').split(path.sep).join('/'));
  assert.deepEqual(read(ws, 'CLAUDE.md').match(/^@.*$/gm), ['@.claude/rules/dodd-core.md'], "Dodd's rules are the only import: an older Dodd's Codex sync finds them only through one, and nothing outside the workspace is imported");
  assert.equal(read(ws, '.claude/rules/dodd-core.md'), coreRulesText(read(core, 'CLAUDE.core.md'), JSON.parse(read(core, 'package.json')).version), "Dodd's rules are in the workspace");
  assert.ok(!fs.existsSync(path.join(ws, '.dodd')), 'no state folder yet');
  if (spawnSync('git', ['--version']).status === 0) assert.ok(fs.existsSync(path.join(ws, '.git')), 'git init ran');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(ws, 'start.sh')).mode & 0o111, 0o111, 'start.sh is executable');
  assert.deepEqual(await launchStrategy(ws, path.join(org, 'dodd-core')), { name: 'standard' }, 'the stock launchers pass the fingerprint check');
  const installs = JSON.parse(read(home, '.dodd', 'installs.json'));
  assert.equal(installs.schema, INSTALLS_SCHEMA);
  assert.equal(installs.default, R(org));
  assert.equal(installs.installs.length, 1);
  assert.deepEqual({ ...installs.installs[0], at: null }, { org: R(org), workspace: R(ws), kind: fs.existsSync(path.join(core, '.git')) ? 'git' : 'source', version: JSON.parse(read(core, 'package.json')).version, at: null });
  assert.match(first.text, /DODD_NO_BROWSER is set, so nothing was started/);
  assert.equal(first.calls.length, 0, 'no packs, sync or start under --yes without --packs/--sync and DODD_NO_BROWSER');
  assert.match(first.lines.slice(-3).join('\n'), /^To stop Dodd: .+\nTo start it again: .+ start --background\b/, 'the last lines under DODD_NO_BROWSER, too');
  step('--yes makes the org, the workspace and the install record; launchers pass launch-strategy');

  // The branch commit-content needs, whatever Git's own default is; a repository that is there keeps its branch.
  if (spawnSync('git', ['--version']).status === 0) {
    const before = process.env.GIT_CONFIG_GLOBAL;
    const head = (dir) => spawnSync('git', ['symbolic-ref', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim();
    process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
    fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[init]\n\tdefaultBranch = trunk\n');
    try {
      const gitOrg = path.join(tmp, 'org git');
      const again = () => runSetup(['--yes', '--org', gitOrg], { home: path.join(tmp, 'home git'), gitAvailable: true });
      assert.match((await again()).text, /git init: done/);
      assert.equal(head(path.join(gitOrg, 'dodd')), 'refs/heads/main', 'a new workspace starts on main');
      spawnSync('git', ['checkout', '--quiet', '-b', 'mine'], { cwd: path.join(gitOrg, 'dodd') });
      assert.doesNotMatch((await again()).text, /git init/);
      assert.equal(head(path.join(gitOrg, 'dodd')), 'refs/heads/mine', 'a second setup leaves the branch alone');
      fs.rmSync(path.join(gitOrg, 'dodd', '.git', 'objects'), { recursive: true });
      await again();
      assert.equal(head(path.join(gitOrg, 'dodd')), 'refs/heads/mine', 'so does one that finds a .git which Git cannot read');
      const outer = path.join(tmp, 'outer repo');
      fs.mkdirSync(outer);
      spawnSync('git', ['init', '--quiet'], { cwd: outer });
      await runSetup(['--yes', '--org', path.join(outer, 'org')], { home: path.join(tmp, 'home git'), gitAvailable: true });
      assert.ok(!fs.existsSync(path.join(outer, 'org', 'dodd', '.git')) && head(outer) === 'refs/heads/trunk', 'nothing is made or renamed inside another repository');
    } finally { if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; }
    step('git init: a new workspace is on main, a repository that is there keeps its branch');
  }

  // 5. A changed launcher would fail that check, so setup must never write one: prove the check bites.
  const probe = path.join(tmp, 'probe');
  fs.mkdirSync(probe);
  fs.writeFileSync(path.join(probe, 'start.sh'), read(ws, 'start.sh').replace('dodd-core', 'my-core'));
  await assert.rejects(launchStrategy(probe, core), /custom-launcher-use-workspace-shim/);
  step('a launcher with a filled-in path fails the template fingerprint check');

  // 6. Re-run on an existing, edited workspace: adds what is missing, keeps every existing byte.
  fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), read(ws, 'dodd.config.yaml') + '# mine\n');
  fs.writeFileSync(path.join(ws, '.claude/rules/content.md'), 'my notes\n');
  fs.writeFileSync(path.join(ws, 'start.sh'), '#!/bin/sh\necho custom\n');
  fs.rmSync(path.join(ws, 'open.sh'));
  const before = Object.fromEntries(['dodd.config.yaml', '.claude/rules/content.md', 'start.sh', 'CLAUDE.md'].map((f) => [f, read(ws, f)]));
  const again = await runSetup(['--yes', '--org', org], { home, gitAvailable: true });
  assert.equal(again.code, 0, again.text);
  for (const [f, text] of Object.entries(before)) assert.equal(read(ws, f), text, `${f} kept`);
  assert.equal(lf(read(ws, 'open.sh')), lf(read(core, 'templates/workspace/open.sh')), 'a missing file is added back');
  assert.match(again.text, /1 file\(s\) created/);
  assert.match(again.text, /Kept your version of: \.claude\/rules\/content\.md, start\.sh/);
  assert.doesNotMatch(again.text, /Kept[^\n]*dodd\.config\.yaml/, 'the config is the user\'s to edit: no notice');
  // Dodd's rules: an older copy is written again, an edited one stays, and with the old import the update does it.
  const copy = path.join(ws, '.claude/rules/dodd-core.md'), good = read(copy), mine = read(ws, 'CLAUDE.md');
  fs.writeFileSync(copy, coreRulesText('older rules\n'));
  await runSetup(['--yes', '--org', org], { home });
  assert.equal(read(copy), good, 'an older copy is written again');
  const newer = coreRulesText('newer rules\n', '99.0.0');
  fs.writeFileSync(copy, newer);
  const left = await runSetup(['--yes', '--org', org], { home });
  assert.equal(read(copy), newer, "a newer Dodd's copy stays");
  assert.match(left.text, /^Dodd's rules: \.claude\/rules\/dodd-core\.md is from Dodd 99\.0\.0, newer than this Dodd \(.+\), so it stays as it is\.$/m);
  fs.writeFileSync(copy, `${good}mine\n`);
  await runSetup(['--yes', '--org', org], { home });
  assert.equal(read(copy), `${good}mine\n`, 'an edited copy stays');
  fs.rmSync(copy);
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '@../dodd-core/CLAUDE.core.md\n');
  const waits = /^Dodd's rules: this workspace doesn't have the ones of this Dodd yet, and setup doesn't change your (CLAUDE\.md|own file)\. Run this once: node ".+migrate\.mjs" --ws ".+" --apply$/m;
  const old = await runSetup(['--yes', '--org', org], { home });
  assert.ok(!fs.existsSync(copy) && read(ws, 'CLAUDE.md') === '@../dodd-core/CLAUDE.core.md\n', 'with the old import the rules would load twice: left to the migration');
  assert.equal(waits.exec(old.text)?.[1], 'CLAUDE.md', 'setup says so, with the command');
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  for (const there of [good, "<!-- Dodd's own rules -->\n"]) {
    fs.writeFileSync(copy, there);
    assert.match((await runSetup(['--yes', '--org', org], { home })).text, /^Dodd's rules: CLAUDE\.md still imports the ones in the folder of Dodd, and setup doesn't change your CLAUDE\.md\. Run this once: node ".+migrate\.mjs" --ws ".+" --apply$/m, 'the old import beside a copy is named, too');
    assert.equal(read(copy), there);
  }
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), mine);
  fs.writeFileSync(copy, 'My own notes.\n');
  const foreign = await runSetup(['--yes', '--org', org], { home });
  assert.equal(read(copy), 'My own notes.\n', "the owner's own file of that name is left to the migration, too");
  assert.equal(waits.exec(foreign.text)?.[1], 'own file', 'and setup says so');
  fs.rmSync(copy);
  assert.doesNotMatch((await runSetup(['--yes', '--org', org], { home })).text, /Dodd's rules:/, 'nothing is said when setup writes them itself');
  fs.rmSync(copy);
  fs.writeFileSync(path.join(home, 'between.md'), `@${path.join(core, 'CLAUDE.core.md')}\n`);
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '@~/between.md\n');
  await runSetup(['--yes', '--org', org], { home });
  assert.equal(read(copy), good, 'rules that come through a file in the home folder do not keep the copy away');
  fs.writeFileSync(copy, `${good.split('\n')[0]}\n`);
  await runSetup(['--yes', '--org', org], { home });
  assert.equal(read(copy), `${good.split('\n')[0]}\n`, 'a copy cut down to its first line stays');
  fs.writeFileSync(copy, good);
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), mine);
  const third = await runSetup(['--yes', '--org', org], { home });
  assert.match(third.text, /already complete/);
  assert.equal(JSON.parse(read(home, '.dodd', 'installs.json')).installs.length, 1, 'a re-run replaces its own record');
  step('a re-run adds missing files and never overwrites an existing one');

  // 7. A hand-copied workspace with the marketplace placeholder gets the path filled, nothing else.
  const org2 = path.join(tmp, "org two $& $$ $'");
  const ws2 = path.join(org2, 'dodd');
  fs.mkdirSync(path.join(ws2, '.claude'), { recursive: true });
  fs.copyFileSync(path.join(core, 'templates/workspace/.claude/settings.json'), path.join(ws2, '.claude/settings.json'));
  fs.writeFileSync(path.join(ws2, 'dodd.config.yaml'), 'identity:\n  name: Keep Me\n');
  const filled = await runSetup(['--yes', '--org', org2], { home });
  assert.equal(filled.code, 0, filled.text);
  assert.equal(JSON.parse(read(ws2, '.claude/settings.json')).extraKnownMarketplaces.dodd.source.path, path.join(org2, 'dodd-core').split(path.sep).join('/'));
  assert.equal(read(ws2, 'dodd.config.yaml'), 'identity:\n  name: Keep Me\n');
  const rec = JSON.parse(read(home, '.dodd', 'installs.json'));
  assert.equal(rec.default, R(org2));
  assert.deepEqual(rec.installs.map((i) => i.org), [R(org), R(org2)], 'other orgs stay recorded');
  step('the marketplace placeholder is filled in an existing workspace; other installs stay');

  // The template's CLAUDE.md imports the copy, so a new workspace has it even when a folder above brings the rules.
  const orgRules = path.join(tmp, 'org with rules');
  fs.mkdirSync(orgRules, { recursive: true });
  fs.writeFileSync(path.join(orgRules, 'CLAUDE.md'), `@${path.join(core, 'CLAUDE.core.md')}\n`);
  const homeRules = path.join(tmp, 'home of rules');
  fs.mkdirSync(path.join(homeRules, '.claude'), { recursive: true });
  fs.copyFileSync(path.join(orgRules, 'CLAUDE.md'), path.join(homeRules, '.claude', 'CLAUDE.md'));
  const above = await runSetup(['--yes', '--org', orgRules], { home: homeRules });
  assert.equal(above.code, 0, above.text);
  assert.ok(fs.existsSync(path.join(orgRules, 'dodd', '.claude/rules/dodd-core.md')), 'the import leads to a file');

  // 8. Refusals: a non-Dodd default folder under --yes, another core in the org, a cancelled prompt.
  const home3 = path.join(tmp, 'home three');
  fs.mkdirSync(path.join(home3, 'dodd'), { recursive: true });
  fs.writeFileSync(path.join(home3, 'dodd', 'notes.txt'), 'x');
  await assert.rejects(runSetup(['--yes'], { home: home3 }), (e) => e.code === 'org-not-dodd');
  await assert.rejects(runSetup([], { home: home3, answers: [false] }), (e) => e.code === 'org-not-dodd');
  assert.ok(fs.existsSync(path.join(home3, 'dodd', 'notes.txt')) && fs.readdirSync(path.join(home3, 'dodd')).length === 1, 'nothing written into a refused folder');
  const named = await runSetup(['--yes', '--org', path.join(home3, 'dodd'), '--no-start'], { home: home3 });
  assert.equal(named.code, 0, '--org names a non-Dodd folder: --yes may use it');
  assert.ok(fs.existsSync(path.join(home3, 'dodd', 'notes.txt')));

  const org4 = path.join(tmp, 'org four');
  fs.mkdirSync(path.join(org4, 'dodd-core'), { recursive: true });
  await assert.rejects(runSetup(['--yes', '--org', org4], { home: home3 }), (e) => e.code === 'org-has-other-core');

  const org5 = path.join(tmp, 'org five');
  await assert.rejects(runSetup(['--org', org5], { home: home3, answers: [true, 'Ann', false] }), (e) => e.code === 'cancelled');
  assert.ok(!fs.existsSync(path.join(org5, 'dodd')), 'declining the workspace writes nothing to it');
  unlinkCore(org5);
  step('refusals: non-Dodd default folder, another core, a declined prompt');

  // 9. Harness sync: --yes never changes harness config unless --sync names it; a yes applies after the preview.
  const home6 = path.join(tmp, 'home six');
  fs.mkdirSync(path.join(home6, '.claude'), { recursive: true });
  const org6 = path.join(tmp, 'org six');
  const okPreview = (file, args) => ({ status: args.includes('--check') ? 1 : 0, stdout: '', stderr: '' });
  const none = await runSetup(['--yes', '--org', path.join(tmp, 'org none')], { home: path.join(tmp, 'home none') });
  assert.match(none.text, /No agent found: looked for the settings folders of Claude Code, Codex and Antigravity\./);
  assert.match(none.text, /start it once, then connect it: node ".*org none.*dodd\.mjs" sync claude-code --ws ".*org none.*" /, 'with quotes around a path with a space');
  assert.match((await runSetup(['--yes', '--org', path.join(tmp, 'org-none')], { home: path.join(tmp, 'home none') })).text, /connect it: node ".*org-none[^"]*dodd\.mjs" sync claude-code --ws "[^"]*" /, 'and around one without: Git Bash drops bare backslashes');
  assert.doesNotMatch((await runSetup(['--yes', '--org', path.join(tmp, 'org none'), '--sync', 'none'], { home: path.join(tmp, 'home none') })).text, /No agent/, '--sync none is an answer');
  const quiet = await runSetup(['--yes', '--org', org6], { home: home6, runner: okPreview });
  assert.doesNotMatch(quiet.text, /No agent/);
  assert.deepEqual(quiet.calls.map((c) => [c.script, c.args.at(-1)]), [['claude-sync.mjs', '--check']], '--yes alone only checks');
  assert.match(quiet.text, /claude-code: not changed \(--yes without --sync\)/);
  const asked = await runSetup(['--org', org6], { home: home6, runner: okPreview, answers: [true] });
  assert.deepEqual(asked.calls.map((c) => [c.script, c.args.at(-1)]), [['claude-sync.mjs', '--check'], ['claude-sync.mjs', '--dry-run'], ['claude-sync.mjs', '--yes']]);
  assert.ok(asked.asked.some((q) => /Apply these claude-code changes/.test(q)));
  const no = await runSetup(['--org', org6], { home: home6, runner: okPreview, answers: [false] });
  assert.deepEqual(no.calls.map((c) => c.args.at(-1)), ['--check', '--dry-run'], 'a no after the preview changes nothing');
  // A file that the sync must leave alone: it exits 1, the rest is still applied, and the harness isn't reported as done.
  const oneLeft = await runSetup(['--org', org6], { home: home6, runner: (file, args) => ({ status: args.includes('--check') || args.includes('--dry-run') || args.includes('--yes') ? 1 : 0, stdout: '', stderr: '' }), answers: [true] });
  assert.deepEqual(oneLeft.calls.map((c) => c.args.at(-1)), ['--check', '--dry-run', '--yes'], 'what can be written still is');
  assert.match(oneLeft.text, /Not finished: claude-code\./);
  assert.equal(oneLeft.code, 1, 'a script sees that it is not finished');
  assert.doesNotMatch(oneLeft.text, /^Done\./m);
  assert.doesNotMatch(oneLeft.text, /claude-code: done/);
  const named6 = await runSetup(['--yes', '--org', org6, '--sync', 'codex,antigravity'], { home: home6, runner: okPreview });
  assert.deepEqual(named6.calls.map((c) => `${c.script} ${c.args.slice(4).join(' ')}`.trim()),
    ['codex-sync.mjs --check', 'codex-sync.mjs --dry-run', 'codex-sync.mjs', 'agy-sync.mjs --check', 'agy-sync.mjs --dry-run', 'agy-sync.mjs']);
  for (const c of named6.calls) assert.deepEqual(c.args.slice(0, 4), ['--ws', path.join(org6, 'dodd'), '--core', path.join(org6, 'dodd-core')]);
  const inSync = await runSetup(['--yes', '--org', org6, '--sync', 'claude-code'], { home: home6, runner: () => ({ status: 0, stdout: '', stderr: '' }) });
  assert.match(inSync.text, /claude-code: already set up/);
  assert.equal(inSync.calls.length, 1);
  step('harness sync: preview, consent, --yes needs --sync, an in-sync harness is left alone');

  // 10. One real claude-sync, into a temp config dir only.
  const claudeDir = path.join(home6, '.claude');
  const real = await runSetup(['--yes', '--org', org6, '--sync', 'claude-code'], {
    home: home6, env: cleanEnv({ CLAUDE_CONFIG_DIR: claudeDir, HOME: home6, USERPROFILE: home6 }),
    runner: (file, args, { env, capture }) => {
      const r = spawnSync(process.execPath, [file, ...args], { env, encoding: 'utf8' });
      return { status: r.status ?? 1, stdout: capture ? r.stdout : '', stderr: r.stderr };
    },
  });
  assert.equal(real.code, 0, real.text);
  assert.match(real.text, /claude-code: done/);
  assert.equal(JSON.parse(read(claudeDir, '.claude.json')).mcpServers.dodd.type, 'http');
  assert.match(JSON.parse(read(claudeDir, 'settings.json')).statusLine.command, /statusline\.mjs/);
  step('a real claude-sync writes only the temp config dir');

  // 11. Packs: outside the versions layout setup points at the manual steps; unknown ids are refused.
  const packs = await runSetup(['--org', org6, '--sync', 'none'], { home: home6, gitAvailable: true });
  assert.match(packs.text, /not in the versions layout, so packs install by hand/);
  assert.equal(packs.calls.length, 0);
  const org8 = path.join(tmp, 'org eight');
  await assert.rejects(runSetup(['--yes', '--org', org8, '--packs', 'nope'], { home: home6 }), (e) => e.code === 'usage');
  assert.ok(!fs.existsSync(org8), 'an unknown pack id is refused before anything is written');
  addModuleRoot(core, path.join(org6, 'dodd'), '../packages/dodd-pack-github/modules');
  assert.equal(addModuleRoot(core, path.join(org6, 'dodd'), '../packages/dodd-pack-github/modules'), false, 'added once');
  // No key, and a key with nothing under it: both get a list.
  for (const [name, before] of [['no key', '# mine\nidentity:\n  name: Ada\n'], ['empty key', 'moduleRoots:\nidentity:\n  name: Ada\n'], ['empty file', '']]) {
    const dir = path.join(tmp, `roots ${name}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'dodd.config.yaml'), before);
    assert.equal(addModuleRoot(core, dir, '../packages/x/modules'), true, name);
    assert.deepEqual(yaml.parse(fs.readFileSync(path.join(dir, 'dodd.config.yaml'), 'utf8')).moduleRoots, ['../packages/x/modules'], name);
  }
  const crlf = path.join(tmp, 'roots crlf');
  fs.mkdirSync(crlf, { recursive: true });
  fs.writeFileSync(path.join(crlf, 'dodd.config.yaml'), '# mine\r\nmoduleRoots:\r\n  - a\r\n');
  addModuleRoot(core, crlf, '../packages/x/modules');
  assert.equal(fs.readFileSync(path.join(crlf, 'dodd.config.yaml'), 'utf8'), '# mine\r\nmoduleRoots:\r\n  - a\r\n  - ../packages/x/modules\r\n', 'CRLF kept');
  // Switched-off entries under an empty key stay, also in the template without its `[]`.
  const template = fs.readFileSync(path.join(core, 'templates', 'workspace', 'dodd.config.yaml'), 'utf8').replace(/^moduleRoots: \[\]/m, 'moduleRoots:');
  for (const [name, before] of [['switched off', 'moduleRoots:\n  # - ../packages/one/modules\n  # - ../packages/two/modules  (off until Friday)\nidentity:\n  name: Ada\n'],
    ['off at the end', 'moduleRoots: # mine\n# - ../packages/one/modules\n'], ['template', template]]) {
    const dir = path.join(tmp, `roots ${name}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'dodd.config.yaml'), before);
    assert.equal(addModuleRoot(core, dir, '../packages/x/modules'), true, name);
    const after = fs.readFileSync(path.join(dir, 'dodd.config.yaml'), 'utf8');
    for (const comment of before.match(/#.*/g)) assert.ok(after.includes(comment.trim()), `${name} keeps ${comment}:\n${after}`);
    assert.deepEqual(yaml.parse(after).moduleRoots, ['../packages/x/modules'], name);
  }
  // A text or a shared list is left alone.
  for (const [name, before] of [['a text', 'moduleRoots: ../a\n'], ['an alias', 'x: &r [a]\nmoduleRoots: *r\n'], ['an anchor', 'moduleRoots: &r [a]\nx: *r\n']]) {
    const dir = path.join(tmp, `roots ${name}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'dodd.config.yaml'), before);
    assert.throws(() => addModuleRoot(core, dir, '../packages/x/modules'), (e) => e.failed === 'form', name);
    assert.equal(fs.readFileSync(path.join(dir, 'dodd.config.yaml'), 'utf8'), before, name);
  }
  // A link is written through, and the file keeps its rights (links need a right Windows often lacks).
  const linked = path.join(tmp, 'roots linked');
  fs.mkdirSync(linked, { recursive: true });
  const target = path.join(tmp, 'roots target.yaml');
  fs.writeFileSync(target, 'moduleRoots: []\n', { mode: 0o600 });
  fs.chmodSync(target, 0o600);
  let canLink = true;
  try { fs.symlinkSync(target, path.join(linked, 'dodd.config.yaml'), 'file'); } catch (e) { if (e.code !== 'EPERM') throw e; canLink = false; }
  if (canLink) {
    addModuleRoot(core, linked, '../packages/x/modules');
    assert.ok(fs.lstatSync(path.join(linked, 'dodd.config.yaml')).isSymbolicLink(), 'still a link');
    assert.match(fs.readFileSync(target, 'utf8'), /packages\/x\/modules/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(target).mode & 0o777, 0o600, 'rights kept');
  }
  // A relative link, reached through a workspace folder that is itself a link.
  const linkedWs = path.join(tmp, 'roots home', 'ws');
  fs.mkdirSync(linkedWs, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'roots home', 'shared.yaml'), 'moduleRoots: []\n');
  const via = path.join(tmp, 'roots via');
  fs.symlinkSync(linkedWs, via, 'junction');
  if (process.platform !== 'win32') { // Windows reads a relative link from the path it was reached by
    fs.symlinkSync(path.join('..', 'shared.yaml'), path.join(linkedWs, 'dodd.config.yaml'), 'file');
    addModuleRoot(core, via, '../packages/x/modules');
    assert.match(fs.readFileSync(path.join(tmp, 'roots home', 'shared.yaml'), 'utf8'), /packages\/x\/modules/);
    assert.ok(fs.lstatSync(path.join(linkedWs, 'dodd.config.yaml')).isSymbolicLink());
  }
  fs.unlinkSync(via);
  // Reading and writing fail with their own word, and the file stays.
  const stuck = path.join(tmp, 'roots stuck');
  fs.mkdirSync(stuck, { recursive: true });
  const stuckFile = path.join(stuck, 'dodd.config.yaml');
  fs.writeFileSync(stuckFile, 'moduleRoots: [\n');
  assert.throws(() => addModuleRoot(core, stuck, '../packages/x/modules'), (e) => e.failed === 'read');
  fs.writeFileSync(stuckFile, 'moduleRoots: []\n');
  fs.mkdirSync(`${stuckFile}.${process.pid}.tmp`); // the write cannot make its temp file
  assert.throws(() => addModuleRoot(core, stuck, '../packages/x/modules'), (e) => e.failed === 'written');
  assert.equal(fs.readFileSync(stuckFile, 'utf8'), 'moduleRoots: []\n');
  const cfg6 = read(org6, 'dodd', 'dodd.config.yaml');
  assert.deepEqual(yaml.parse(cfg6).moduleRoots, ['../packages/dodd-pack-github/modules']);
  assert.match(cfg6, /# Extra module roots/, 'comments survive');
  // In the layout (stubbed): packs.mjs install runs per chosen pack; setup adds its moduleRoots line and fragment import.
  const org9 = path.join(tmp, 'org nine');
  const packRuns = [];
  const viaPacks = await runSetup(['--org', org9, '--sync', 'none', '--no-git'], {
    home: home6, gitAvailable: true, inLayout: true, answers: [true, 'Pat', true, '2, widget'],
    runner: (file, args) => {
      if (path.basename(file) !== 'packs.mjs') return { status: 1, stdout: '', stderr: '' };
      packRuns.push(args);
      const repo = args[1] === 'github' ? 'dodd-pack-github' : 'dodd-pack-widget';
      fs.mkdirSync(path.join(org9, 'packages', repo), { recursive: true });
      if (repo === 'dodd-pack-github') fs.writeFileSync(path.join(org9, 'packages', repo, 'CLAUDE.fragment.md'), '# pack\n');
      return { status: 0, stdout: `${repo} 1.0.0: installed\nAdd it to moduleRoots in the workspace's dodd.config.yaml:\n  - ../packages/${repo}/modules\n`, stderr: '' };
    },
  });
  assert.equal(viaPacks.code, 0, viaPacks.text);
  assert.match(viaPacks.text, /what each one does: "Packs" in .*README\.md/);
  assert.deepEqual(packRuns.map((a) => a.slice(0, 2)), [['install', 'github'], ['install', 'widget']], 'a number and an id both pick a pack');
  assert.deepEqual(packRuns[0].slice(2), ['--ws', path.join(org9, 'dodd'), '--core', path.join(org9, 'dodd-core'), '--url', 'https://github.com/Dodd-Zone/dodd-pack-github.git', '--yes']);
  assert.deepEqual(yaml.parse(read(org9, 'dodd', 'dodd.config.yaml')).moduleRoots, ['../packages/dodd-pack-github/modules', '../packages/dodd-pack-widget/modules']);
  assert.match(read(org9, 'dodd', 'CLAUDE.md'), /^@\.\.\/packages\/dodd-pack-github\/CLAUDE\.fragment\.md$/m);
  assert.doesNotMatch(read(org9, 'dodd', 'CLAUDE.md'), /dodd-pack-widget/, 'no fragment, no import');
  const packsAgain = await runSetup(['--org', org9, '--sync', 'none', '--no-git', '--packs', 'github'], { home: home6, gitAvailable: true, inLayout: true, runner: () => assert.fail('an installed pack is not installed again') });
  assert.match(packsAgain.text, /github is already installed/);
  fs.mkdirSync(path.join(org9, 'packages', 'dodd-pack-github', 'modules'));
  const cfg9 = path.join(org9, 'dodd', 'dodd.config.yaml');
  fs.writeFileSync(cfg9, read(cfg9).replace('  - ../packages/dodd-pack-github/modules\n', ''));
  fs.writeFileSync(path.join(org9, 'dodd', 'CLAUDE.md'), read(org9, 'dodd', 'CLAUDE.md').replace('@../packages/dodd-pack-github/CLAUDE.fragment.md', ''));
  const rewire = await runSetup(['--org', org9, '--sync', 'none', '--no-git', '--packs', 'github'], { home: home6, gitAvailable: true, inLayout: true, runner: () => assert.fail('no reinstall') });
  assert.match(rewire.text, /added \.\.\/packages\/dodd-pack-github\/modules to moduleRoots/);
  assert.ok(yaml.parse(read(cfg9)).moduleRoots.includes('../packages/dodd-pack-github/modules'));
  assert.match(read(org9, 'dodd', 'CLAUDE.md'), /^@\.\.\/packages\/dodd-pack-github\/CLAUDE\.fragment\.md$/m, 'the import comes back on a re-run');
  // A chosen pack that is not there afterwards: named at the end, no "Done", exit code 1. The others are installed all the same.
  const org10 = path.join(tmp, 'org ten');
  const failing = (repoOf) => (file, args) => {
    const repo = repoOf(args[1]);
    if (!repo) return { status: 1, stdout: '', stderr: 'fetch failed\n' };
    fs.mkdirSync(path.join(org10, 'packages', repo), { recursive: true });
    return { status: 0, stdout: `Add it to moduleRoots:\n  - ../packages/${repo}/modules\n`, stderr: '' };
  };
  const chosen = ['--yes', '--org', org10, '--sync', 'none', '--no-git', '--packs', 'widget,github'];
  for (const extra of [[], ['--no-start']]) {
    const partly = await runSetup([...chosen, ...extra], { home: home6, gitAvailable: true, inLayout: true, runner: failing((id) => (id === 'github' ? 'dodd-pack-github' : null)) });
    assert.equal(partly.code, 1, partly.text);
    assert.match(partly.text, /widget was not installed: fetch failed/);
    assert.match(partly.text, /^Not finished: the pack widget\. /m);
    assert.doesNotMatch(partly.text, /Done\./);
  }
  assert.deepEqual(yaml.parse(read(org10, 'dodd', 'dodd.config.yaml')).moduleRoots, ['../packages/dodd-pack-github/modules']);
  // What helps depends on the reason; "run setup again" is said only where it does.
  const ending = (r) => [r.code, r.text.match(/^Not (?:finished|installed): .*$/gm), /Done\./.test(r.text)];
  assert.deepEqual(ending(await runSetup(chosen, { home: home6, gitAvailable: false, inLayout: true })), [1, ['Not finished: the pack widget. Install Git, then run setup again.'], false]);
  for (const gitAvailable of [true, false]) {
    const source = await runSetup(chosen, { home: home6, gitAvailable, inLayout: false });
    assert.deepEqual(ending(source), [1, ["Not finished: the pack widget. This core is a source install, where setup can't install packs: add it by hand (docs/setup.md, section 4)."], false]);
    assert.match(source.text, /^Packs: this core is not in the versions layout, so/m);
  }
  const elsewhere = () => ({ status: 1, stdout: '', stderr: "platform-unsupported: the pack 'widget' runs only on Windows, not on this system; nothing was installed\n" });
  const notHere = "Not installed: the pack widget. It isn't made for this system, so there is nothing to do.";
  assert.deepEqual(ending(await runSetup(chosen, { home: home6, gitAvailable: true, inLayout: true, runner: elsewhere })), [1, [notHere], false], 'a script that named the pack sees that it is not there');
  const picked = await runSetup(['--org', org10, '--sync', 'none', '--no-git', '--no-start'], { home: home6, gitAvailable: true, inLayout: true, runner: elsewhere, answers: ['widget'] });
  assert.match(picked.asked[0], /^Packs to install/);
  assert.deepEqual(ending(picked), [0, [notHere], true], 'a person who picked it from the list has nothing left to do');
  const mended = await runSetup(chosen, { home: home6, gitAvailable: true, inLayout: true, runner: failing(() => 'dodd-pack-widget') });
  assert.deepEqual([mended.code, /Done\. /.test(mended.text)], [0, true], mended.text);
  step('packs: a chosen pack that failed is named, and setup does not say Done');
  step('packs: manual outside the layout, installed through packs.mjs inside it, unknown ids refused, moduleRoots keeps comments');

  // 12. Start: DODD_NO_BROWSER prints; without it, setup runs `dodd open` (a stub here: nothing starts).
  const saved = process.env.DODD_NO_BROWSER;
  delete process.env.DODD_NO_BROWSER;
  try {
    const env = cleanEnv();
    delete env.DODD_NO_BROWSER;
    const started = await runSetup(['--yes', '--org', org6], { home: home6, env, runner: (f, a) => ({ status: a[0] === 'open' ? 0 : 1, stdout: '', stderr: '' }) });
    assert.deepEqual(started.calls.at(-1), { script: 'dodd.mjs', args: ['open', '--ws', path.join(org6, 'dodd'), '--core', path.join(org6, 'dodd-core')] });
    const skipped = await runSetup(['--yes', '--org', org6, '--no-start'], { home: home6, env, runner: () => ({ status: 1, stdout: '', stderr: '' }) });
    assert.ok(!skipped.calls.some((c) => c.script === 'dodd.mjs'));

    // The last lines: how to run Dodd where there is no command `dodd`. A clone is run by its script.
    const last = (r) => r.lines.slice(-3);
    const byScript = (action) => `node "${path.join(org6, 'dodd-core', 'ops', 'scripts', 'dodd.mjs')}" ${action} --ws "${path.join(org6, 'dodd')}"`;
    for (const r of [started, skipped]) assert.deepEqual(last(r), [`To stop Dodd: ${byScript('stop')}`, `To start it again: ${byScript('start --background')}`, 'Where Dodd\'s texts write "dodd <command>", type it like these two lines.']);
    const failed = await runSetup(['--yes', '--org', org6], { home: home6, env, runner: () => ({ status: 1, stdout: '', stderr: '' }) });
    assert.deepEqual([failed.code, failed.lines.at(-1)], [1, 'Starting the dashboard (http://localhost:38472).'], 'after a failed start its own message is the last one');
    // An installed release: npx, which works without the command.
    const orgN = path.join(tmp, 'npx org'), release = path.join(orgN, 'dodd-core');
    fakeCore(release);
    fs.writeFileSync(path.join(release, 'dodd-release.json'), '{}');
    const byNpx = await runSetup(['--yes', '--org', orgN], { home: path.join(tmp, 'home-npx'), env, core: release, runner: () => ({ status: 0, stdout: '', stderr: '' }) });
    assert.match(byNpx.lines[0], /\(artifact\)/);
    assert.deepEqual(last(byNpx).slice(0, 2), ['To stop Dodd: npx @dodd-zone/dodd@latest stop', 'To start it again: npx @dodd-zone/dodd@latest start --background']);
    assert.match(last(byNpx)[2], /npm install -g @dodd-zone\/dodd/);
  } finally { if (saved !== undefined) process.env.DODD_NO_BROWSER = saved; }
  step('start runs dodd open, never under DODD_NO_BROWSER or --no-start; the last lines say how to run Dodd without the command dodd');

  // 13. Node and platform gates; a broken installs.json is replaced.
  await assert.rejects(setup(parseArgs(['--yes']), { home: home6, nodeVersion: '22.11.0', out() {} }), (e) => e.code === 'node-too-old');
  await assert.rejects(setup(parseArgs(['--yes']), { home: home6, platform: 'aix', out() {} }), (e) => e.code === 'unsupported-platform');
  const broken = path.join(tmp, 'broken', 'installs.json');
  fs.mkdirSync(path.dirname(broken));
  const v2 = JSON.stringify({ schema: 'dodd.installs/2', default: 'A', installs: [{ org: 'A' }, { org: 'B' }] });
  for (const text of ['{not json', '{"schema":"dodd.installs/1"}', v2, '']) {
    fs.writeFileSync(broken, text);
    assert.throws(() => recordInstall(broken, { org: 'X', ws: 'X/dodd', kind: 'artifact', version: '1.0.0' }), (e) => e.code === 'installs-unreadable', text);
    assert.equal(read(broken), text, 'a refused record is left as it was');
    assert.ok(!fs.existsSync(broken + '.lock'), 'the lock is released');
  }
  // Setup refuses it before writing anything.
  const home13 = path.join(tmp, 'home thirteen');
  fs.mkdirSync(path.join(home13, '.dodd'), { recursive: true });
  fs.writeFileSync(path.join(home13, '.dodd', 'installs.json'), v2);
  const org13 = path.join(tmp, 'org thirteen');
  await assert.rejects(runSetup(['--yes', '--org', org13], { home: home13 }), (e) => e.code === 'installs-unreadable');
  assert.ok(!fs.existsSync(org13), 'nothing written when the record is refused');
  assert.equal(read(home13, '.dodd', 'installs.json'), v2);
  // Odd entries are kept and skipped; the entry's other fields and the CLI's path keys are kept.
  const y = path.join(R(tmp), 'Y');
  fs.writeFileSync(broken, JSON.stringify({ schema: INSTALLS_SCHEMA, default: null, installs: [null, 7, { org: y, kind: 'artifact', channel: 'beta' }] }));
  const kept = recordInstall(broken, { org: path.join(y, '.', 'sub', '..'), ws: path.join(y, 'dodd'), kind: 'git', version: '1.0.0' });
  assert.deepEqual(kept.installs.slice(0, 2), [null, 7]);
  assert.equal(kept.installs.length, 3, 'Y and its spelling Y/./sub/.. are one org');
  assert.equal(kept.installs[2].channel, 'beta', 'the entry keeps fields setup does not own');
  // A junction to an org is the same org: one entry, the real path as the default.
  const orgJ = path.join(tmp, 'org j');
  fs.mkdirSync(orgJ);
  fs.symlinkSync(orgJ, path.join(tmp, 'org j link'), 'junction');
  recordInstall(broken, { org: orgJ, ws: path.join(orgJ, 'dodd'), kind: 'git', version: '1' });
  const viaLink = recordInstall(broken, { org: path.join(tmp, 'org j link'), ws: path.join(tmp, 'org j link', 'dodd'), kind: 'git', version: '1' });
  assert.equal(viaLink.installs.filter((i) => i?.org === R(orgJ)).length, 1, 'a junction does not add a second entry');
  assert.equal(viaLink.default, R(orgJ));
  // The core's lock file (locks.mjs), taken as the CLI takes it: a live holder makes setup stop;
  // a dead holder's lock, one older than 35 minutes (a reused pid), or an unreadable one past its grace is taken over.
  const z = path.join(R(tmp), 'Z');
  const lockFile = broken + '.lock';
  const lockRec = (pid) => JSON.stringify({ pid, startedAt: new Date().toISOString(), by: 'dodd-cli' });
  const record = () => recordInstall(broken, { org: z, ws: path.join(z, 'dodd'), kind: 'git', version: '1' });
  const setAge = (f, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(f, t, t); };
  fs.writeFileSync(lockFile, lockRec(process.pid));
  assert.throws(record, (e) => e.code === 'installs-busy', 'a live holder');
  assert.equal(JSON.parse(read(lockFile)).pid, process.pid, 'a live lock is never moved or deleted');
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date(Date.now() - 40 * 60 * 1000).toISOString(), by: 'dodd-cli' }));
  assert.equal(record().default, z, 'a lock started 40 minutes ago is stale even with a live pid');
  const dead = Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
  fs.writeFileSync(lockFile, lockRec(dead));
  assert.equal(record().default, z, 'a dead holder is taken over');
  fs.writeFileSync(lockFile, 'torn');
  assert.throws(record, (e) => e.code === 'installs-busy', 'an unreadable lock in its grace is being written');
  setAge(lockFile, 2 * 60 * 1000);
  fs.writeFileSync(lockFile + '.takeover', '1\n');
  setAge(lockFile + '.takeover', 60 * 1000);
  assert.equal(record().default, z, 'an unreadable lock past its grace is taken over; a crashed taker\'s guard is cleared');
  assert.ok(!fs.existsSync(lockFile) && !fs.existsSync(lockFile + '.takeover'), 'no lock or guard left');
  // The record the CLI reads, and its staleness rule: no startedAt with a live pid is held.
  const release = acquireLock(lockFile);
  const held = JSON.parse(read(lockFile));
  assert.deepEqual(Object.keys(held).sort(), ['by', 'pid', 'startedAt']);
  assert.equal(held.by, 'dodd-setup');
  assert.equal(held.pid, process.pid);
  release();
  assert.ok(!fs.existsSync(lockFile), 'released');
  assert.equal(holderGone({ pid: process.pid }), false);
  assert.equal(holderGone({ pid: process.pid, startedAt: new Date(Date.now() - 36 * 60 * 1000).toISOString() }), true);
  assert.equal(holderGone({ pid: dead, startedAt: new Date().toISOString() }), true);
  assert.equal(holderGone({ unreadable: true }), true);
  // Six processes on one dead owner's lock (the CLI's race): never two holders at once, and each gets it in turn.
  const holder = path.join(tmp, 'holder.mjs');
  const dlock = path.join(tmp, 'dead-race', 'installs.json.lock');
  fs.mkdirSync(path.dirname(dlock));
  fs.writeFileSync(dlock, JSON.stringify({ pid: dead, startedAt: new Date().toISOString() }));
  fs.writeFileSync(holder, `import fs from 'node:fs';
import { acquireLock } from ${JSON.stringify(new URL('./setup.mjs', import.meta.url).href)};
const [lock, mark] = process.argv.slice(2);
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
for (let i = 0; i < 2000; i++) {
  let release;
  try { release = acquireLock(lock); } catch (e) { if (e.code !== 'installs-busy') { process.stderr.write(String(e.code || e.message)); process.exit(1); } wait(3); continue; }
  try { fs.writeFileSync(mark, String(process.pid), { flag: 'wx' }); } catch { process.stderr.write('two holders'); process.exit(2); }
  wait(20);
  fs.rmSync(mark);
  release();
  process.exit(0);
}
process.stderr.write('never got the lock'); process.exit(3);\n`);
  const holders = await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve) => {
    const c = spawn(process.execPath, [holder, dlock, path.join(tmp, 'dead-race', 'held')], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, err }));
  })));
  assert.deepEqual(holders.filter((h) => h.code !== 0).map((h) => h.err), [], 'one holder at a time, and every process got the lock');
  assert.ok(!fs.existsSync(dlock) && !fs.existsSync(dlock + '.takeover'));
  // 24 processes x 30 tries at once (Windows answers EPERM on a create that races a delete): each records or reports busy, never a raw error, and the record stays whole.
  const racer = path.join(tmp, 'racer.mjs');
  fs.writeFileSync(racer, `import { recordInstall } from ${JSON.stringify(new URL('./setup.mjs', import.meta.url).href)};
const [file, org] = process.argv.slice(2);
let ok = 0;
for (let i = 0; i < 30; i++) {
  try { recordInstall(file, { org, ws: org + '/dodd', kind: 'git', version: '1' }); ok++; }
  catch (e) { if (e.code !== 'installs-busy') { process.stderr.write(String(e.code || e.message)); process.exit(1); } }
}
process.exit(ok ? 0 : 3);\n`);
  const raceFile = path.join(tmp, 'race', 'installs.json');
  const runs = await Promise.all(Array.from({ length: 24 }, (_, i) => new Promise((resolve) => {
    const c = spawn(process.execPath, [racer, raceFile, path.join(R(tmp), `race-${i}`)], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, err }));
  })));
  assert.deepEqual(runs.filter((r) => r.code !== 0 && r.code !== 3).map((r) => r.err), [], 'no raw lock errors in a race');
  const raced = JSON.parse(read(raceFile));
  assert.equal(raced.installs.length, runs.filter((r) => r.code === 0).length, 'every org that recorded is there once');
  assert.ok(raced.installs.length >= 1 && !fs.existsSync(raceFile + '.lock'));
  assert.equal(readInstalls(path.join(tmp, 'none', 'installs.json')).installs.length, 0, 'a missing record is empty');
  step('Node 24 and platform gates; a broken installs.json is refused untouched; odd entries, other fields and the lock');

  // 14. Through dodd.mjs, with a temp HOME/USERPROFILE: the real entry point, non-interactive rules.
  const home7 = path.join(tmp, 'home seven');
  const org7 = path.join(tmp, 'org seven');
  const env7 = cleanEnv({ HOME: home7, USERPROFILE: home7, DODD_CORE: path.join(tmp, 'some other core') });
  const cli = (...a) => spawnSync(process.execPath, [entry, 'setup', ...a], { env: env7, encoding: 'utf8', input: '' });
  const noTty = cli('--org', org7);
  assert.equal(noTty.status, 2, noTty.stderr);
  assert.match(noTty.stderr, /run it in a terminal, or pass --yes/);
  assert.ok(!fs.existsSync(org7));
  const ok = cli('--yes', '--org', org7, '--no-git');
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.equal(JSON.parse(read(home7, '.dodd', 'installs.json')).default, R(org7), 'installs.json under the temp HOME');
  assert.ok(!fs.existsSync(path.join(org7, 'dodd', '.git')), '--no-git');
  assert.equal(fs.realpathSync(path.join(org7, 'dodd-core')).toLowerCase(), fs.realpathSync(core).toLowerCase(), 'the core it runs from, not DODD_CORE');
  const outside = cli('--yes', '--org', org7, '--ws', path.join(tmp, 'elsewhere'));
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /directly in the org folder/);
  step('dodd.mjs setup: --yes end to end, DODD_CORE ignored, no terminal without --yes, --ws outside the org refused');

  // 15. Council round 1: user text with replacement patterns, reserved and core folders, unproven orgs.
  for (const name of ["Jo$'", 'x$&y', 'a$$b', '$1 $`']) {
    assert.equal(yaml.parse(fillTemplate('dodd.config.yaml', read(core, 'templates/workspace/dodd.config.yaml'), { name })).identity.name, name);
    const at = `C:/o/${name}/dodd-core`;
    assert.equal(JSON.parse(fillTemplate('.claude/settings.json', read(core, 'templates/workspace/.claude/settings.json'), { marketplace: at })).extraKnownMarketplaces.dodd.source.path, at);
  }
  const home15 = path.join(tmp, 'home fifteen');
  const org15 = path.join(tmp, "org $' fifteen");
  const named15 = await runSetup(['--yes', '--org', org15, '--name', "Jo$'s $& $$"], { home: home15 });
  assert.equal(named15.code, 0, named15.text);
  assert.equal(yaml.parse(read(org15, 'dodd', 'dodd.config.yaml')).identity.name, "Jo$'s $& $$");
  assert.equal(JSON.parse(read(org15, 'dodd', '.claude/settings.json')).extraKnownMarketplaces.dodd.source.path, path.join(org15, 'dodd-core').split(path.sep).join('/'));
  for (const platform of ['win32', 'linux']) {
    const P = platform === 'win32' ? path.win32 : path.posix;
    const o15 = P.resolve(platform === 'win32' ? 'C:\\o' : '/o');
    for (const name of ['dodd-core', 'versions', platform === 'win32' ? 'Packages' : 'packages']) {
      assert.throws(() => layoutPaths({ platform, home: o15, core: P.join(o15, 'c'), org: o15, ws: P.join(o15, name) }), (e) => e.code === 'workspace-reserved', name);
    }
  }
  await assert.rejects(runSetup(['--yes', '--org', org15, '--ws', path.join(org15, 'dodd-core')], { home: home15 }), (e) => e.code === 'workspace-reserved');
  for (const name of ['versions.', 'dodd-core ', 'work.']) {
    assert.throws(() => layoutPaths({ platform: 'win32', home: 'C:\\h', core: 'C:\\c', org: 'C:\\o', ws: `C:\\o\\${name}` }), (e) => e.code === 'workspace-reserved', name);
  }
  fs.mkdirSync(path.join(org15, 'versions'));
  fs.symlinkSync(path.join(org15, 'versions'), path.join(org15, 'vlink'), 'junction');
  await assert.rejects(runSetup(['--yes', '--org', org15, '--ws', path.join(org15, 'vlink')], { home: home15 }), (e) => e.code === 'workspace-reserved');
  assert.deepEqual(fs.readdirSync(path.join(org15, 'versions')), [], 'nothing written into versions/ through a link');
  const orgR = path.join(tmp, 'org release');
  const relCore = fakeCore(path.join(orgR, 'versions', 'dodd-core@1.0.0'));
  await assert.rejects(runSetup(['--yes', '--org', orgR], { home: home15, core: relCore }), (e) => e.code === 'org-contains-core' && /release folder/.test(e.message) && !/move the clone/.test(e.message));
  // The org is never the core or inside it, and holds the core only as dodd-core.
  const clone = fakeCore(path.join(tmp, 'clones', 'dodd'));
  await assert.rejects(runSetup(['--yes', '--org', clone], { home: home15, core: clone }), (e) => e.code === 'org-in-core');
  await assert.rejects(runSetup(['--yes', '--org', path.join(clone, 'inner')], { home: home15, core: clone }), (e) => e.code === 'org-in-core');
  assert.ok(!fs.existsSync(path.join(clone, 'inner')) && !fs.existsSync(path.join(clone, 'dodd-core')), 'nothing written into the core');
  await assert.rejects(runSetup(['--yes', '--org', path.dirname(clone)], { home: home15, core: clone }), (e) => e.code === 'org-contains-core');
  const homeClone = path.join(tmp, 'home clone');
  const atDefault = fakeCore(path.join(homeClone, 'dodd'));
  await assert.rejects(runSetup([], { home: homeClone, core: atDefault, answers: [true] }), (e) => e.code === 'org-in-core', 'a clone at ~/dodd is not its own org');
  // A clone named dodd-core is no proof of an org: --yes needs --org, a prompt asks; a layout or a record proves it.
  const dl = fakeCore(path.join(tmp, 'downloads', 'dodd-core'));
  await assert.rejects(runSetup(['--yes'], { home: home15, core: dl }), (e) => e.code === 'org-unproven');
  await assert.rejects(runSetup([], { home: home15, core: dl, answers: [false] }), (e) => e.code === 'cancelled');
  assert.deepEqual(fs.readdirSync(path.dirname(dl)), ['dodd-core'], 'nothing written next to the clone');
  const asked15 = await runSetup(['--no-git'], { home: home15, core: dl, answers: [true] });
  assert.equal(asked15.code, 0, asked15.text);
  assert.match(asked15.asked[0], /not a recorded Dodd org/);
  const again15 = await runSetup(['--yes'], { home: home15, core: dl });
  assert.equal(again15.code, 0, 'a recorded org needs no --org');
  const laid = fakeCore(path.join(tmp, 'laid', 'dodd-core'));
  fs.mkdirSync(path.join(tmp, 'laid', 'versions'));
  fs.writeFileSync(path.join(tmp, 'laid', 'versions', 'state.json'), '{"repos":{}}');
  assert.equal((await runSetup(['--yes'], { home: path.join(tmp, 'home laid'), core: laid })).code, 0, 'a versions layout proves the org');
  // A file as --org, and a broken core link.
  fs.writeFileSync(path.join(tmp, 'a file'), 'x');
  await assert.rejects(runSetup(['--yes', '--org', path.join(tmp, 'a file')], { home: home15 }), (e) => e.code === 'org-not-folder');
  const gone = path.join(tmp, 'gone core');
  fs.mkdirSync(gone);
  const orgBroken = path.join(tmp, 'org broken');
  fs.mkdirSync(orgBroken);
  fs.symlinkSync(gone, path.join(orgBroken, 'dodd-core'), 'junction');
  fs.rmSync(gone, { recursive: true });
  await assert.rejects(runSetup(['--yes', '--org', orgBroken], { home: home15 }), (e) => e.code === 'org-broken-core-link');
  // Antigravity counts as installed only with antigravity/ or config/ in its home (as agy-sync decides).
  const homeAgy = path.join(tmp, 'home agy');
  fs.mkdirSync(path.join(homeAgy, '.gemini'), { recursive: true });
  const noAgy = await runSetup(['--yes', '--org', org15], { home: homeAgy, runner: () => ({ status: 1, stdout: '', stderr: '' }) });
  assert.ok(!noAgy.calls.some((c) => c.script === 'agy-sync.mjs'), 'a bare ~/.gemini is not Antigravity');
  fs.mkdirSync(path.join(homeAgy, '.gemini', 'antigravity'));
  const agy = await runSetup(['--yes', '--org', org15], { home: homeAgy, runner: () => ({ status: 1, stdout: '', stderr: '' }) });
  assert.ok(agy.calls.some((c) => c.script === 'agy-sync.mjs'));
  step('round 1: $-patterns in names and paths, reserved/core folders, unproven orgs, file org, broken link, Antigravity detection');

  // 16. A release artifact core: setup runs ensure-native (a Node whose ABI differs from the build's gets
  // better-sqlite3 rebuilt before the first start) and records the repair in the install receipt.
  const nativeOrg = path.join(tmp, 'native org');
  const art = fakeCore(path.join(nativeOrg, 'dodd-core'));
  fs.mkdirSync(path.join(nativeOrg, 'versions'));
  fs.writeFileSync(path.join(nativeOrg, 'versions', 'state.json'), '{"repos":{}}');
  const NATIVE = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node';
  const bin = path.join(art, ...NATIVE.split('/'));
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, 'built for node 24');
  const shipped = createHash('sha256').update('built for node 24').digest('hex');
  fs.writeFileSync(path.join(art, 'dodd-release.json'), JSON.stringify({ files: [{ path: NATIVE, sha256: shipped }] }));
  const receiptFile = path.join(art, '.dodd-release-receipt.json');
  fs.writeFileSync(receiptFile, JSON.stringify({ schema: 'dodd.install-receipt/1', repaired: {} }));
  const repairing = (file, args, opts) => {
    if (path.basename(file) !== 'ensure-native.mjs') return { status: 1, stdout: '', stderr: '' };
    assert.ok(!opts.capture, 'what it says while it downloads is shown as it comes');
    fs.writeFileSync(bin, 'rebuilt for node 26');
    return { status: 0, stdout: '', stderr: '' };
  };
  const nat = await runSetup(['--yes', '--no-start', '--org', nativeOrg], { home: path.join(tmp, 'home native'), core: art, runner: repairing });
  assert.equal(nat.code, 0, nat.text);
  assert.ok(nat.calls.some((c) => c.script === 'ensure-native.mjs'), 'setup runs ensure-native for an artifact core');
  assert.match(nat.text, /Native SQLite: better-sqlite3 rebuilt for Node .*; recorded in the install receipt\./);
  assert.equal(JSON.parse(fs.readFileSync(receiptFile, 'utf8')).repaired[NATIVE], createHash('sha256').update('rebuilt for node 26').digest('hex'));
  // A repair that fails does not fail setup: it says what to run.
  const natFail = await runSetup(['--yes', '--no-start', '--org', nativeOrg], { home: path.join(tmp, 'home native'), core: art, runner: () => ({ status: 1, stdout: '', stderr: '' }) });
  assert.equal(natFail.code, 0, natFail.text);
  assert.match(natFail.text, /Native SQLite: better-sqlite3 does not load on Node .* yet; run node .*ensure-native\.mjs \(dodd start runs it too\)\./);
  // Nor does it start the dashboard, which would fetch the same file again in silence.
  const noBrowserWas = process.env.DODD_NO_BROWSER;
  delete process.env.DODD_NO_BROWSER; // it holds for the whole process, whatever `env` says
  const notStarted = await runSetup(['--yes', '--org', nativeOrg], { home: path.join(tmp, 'home native'), core: art, env: { ...cleanEnv(), DODD_NO_BROWSER: undefined }, runner: () => ({ status: 1, stdout: '', stderr: '' }) });
  if (noBrowserWas !== undefined) process.env.DODD_NO_BROWSER = noBrowserWas;
  assert.equal(notStarted.code, 1, notStarted.text);
  assert.match(notStarted.text, /The dashboard was not started: it needs better-sqlite3/);
  assert.ok(!notStarted.calls.some((c) => c.script === 'dodd.mjs'));
  // A source tree never runs it here (dodd start installs and repairs).
  assert.ok(!(await runSetup(['--yes', '--no-start', '--org', path.join(tmp, 'laid')], { home: path.join(tmp, 'home laid'), core: laid })).calls.some((c) => c.script === 'ensure-native.mjs'));
  step('an artifact core: setup repairs native SQLite for this Node and records it in the receipt; a failure only warns');
  console.log(`setup selftest: ${n} groups passed`);
}

try {
  await main();
} finally {
  // Remove the core links first, without following them, then the temp tree.
  unlinkAll(tmp);
  fs.rmSync(tmp, { recursive: true, force: true });
}
