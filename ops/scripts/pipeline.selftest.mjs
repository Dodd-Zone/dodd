// node ops/scripts/pipeline.selftest.mjs: the local release pipeline, hermetic (temp
// folders, temp git repos, no network): the dev/staging layout, the staging copy,
// pack releases for upgrade.mjs and doctor, and the updater's preflight.

import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { yamlLib } from './lib/migrations.mjs';
import { freePort } from './lib/free-port.mjs';
import { KEEP_FILE, MARKER, SERVING_FILE, copyWorkspace, identifyListener, isStagingWorkspace, layoutOf, listenerProcesses, moduleRootInside, moduleRootsFor, packCheckout, parseArgs, prodPacks, prodPathsLeft, prodToDev, readServing, refreshBlocker, resolveOrg, samePath, servingCore, servingDecision, stagingConfig, stagingLaunchers, stagingOwnFiles } from './lib/staging.mjs';
import { MAIN_REF, compareUrl, fastForward, fetchReleaseBranch, fetchTags, packRepos, releaseTagState, repoState, unreleasedChanges, upgradeNotesBetween, upgradeProblems } from './lib/releases.mjs';
import { flipLink, prepareVersion, writeState } from './lib/versions.mjs';
import { ghEnvAsUser, ghEnvFor, proposalsGhUser, repoFromRemoteUrl, resetGhTokens } from '../../packages/core-lib/src/gh-accounts.mjs';
import { inspectInstructionImports, instructionReferences } from './lib/instruction-imports.mjs';
import { cliSupersedesUpdate, installedRevision, readCliUpgrade, recordCliUpgrade, updateOutcome, updateSupersedesCliFailure, writeReceiptAtomic } from './lib/update-receipts.mjs';
import { installedIdentity } from '../../packages/core-lib/src/pack-gate.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// core-lib, which a fixture core's ops/scripts import by path (the update transaction's lock, packs.mjs's gate).
// Its dependencies come from linkCoreLibDeps, as pnpm installs them in prod.
function copyBridgeEnv(core) {
  fs.cpSync(path.join(CORE, 'packages', 'core-lib', 'src'), path.join(core, 'packages', 'core-lib', 'src'), { recursive: true });
  fs.copyFileSync(path.join(CORE, 'packages', 'core-lib', 'package.json'), path.join(core, 'packages', 'core-lib', 'package.json'));
}
const linkCoreLibDeps = (core) => flipLink(path.join(core, 'packages', 'core-lib', 'node_modules'), path.join(CORE, 'packages', 'core-lib', 'node_modules'));
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed += 1;
  else failed += 1;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `  (${detail})` : ''}`);
};
const partArg = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : null;
// For the check of the summary below: no part runs its checks, each only ends as this JSON says ({ "3": ["its last line", 7] }).
const endsArg = process.argv.includes('--ends') ? process.argv[process.argv.indexOf('--ends') + 1] : null;
if (!partArg) {
  // Run the five independent sections concurrently in child processes.
  const self = fileURLToPath(import.meta.url);
  const parts = ['1', '2', '3', '4', '5'];
  const runs = await Promise.all(parts.map((p) => new Promise((resolve) => {
    const child = spawn(process.execPath, [self, '--part', p, ...(endsArg ? ['--ends', endsArg] : [])], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code, signal) => resolve({ p, code: code ?? 1, signal, out, err }));
  })));
  let totalPassed = 0;
  let totalFailed = 0;
  for (const r of runs) {
    const lines = r.out.trimEnd().split(/\r?\n/);
    const last = lines.at(-1) ?? '';
    const m = /^(\d+)\/(\d+) pipeline checks passed$/.exec(last);
    if (m) {
      totalPassed += Number(m[1]);
      totalFailed += Number(m[2]) - Number(m[1]);
      lines.pop();
      // Its checks are all named, so an end that they don't explain is a failure of its own.
      if (r.signal || r.code !== (m[1] === m[2] ? 0 : 1)) {
        totalFailed += 1;
        lines.push(`FAIL part ${r.p} printed its last line and then ended with ${r.signal ?? `exit code ${r.code}`}`);
      }
    } else {
      // It died on the way: the checks after that point never ran.
      totalFailed += 1;
      lines.push(`FAIL part ${r.p} ended without its last line (${r.signal ?? `exit code ${r.code}`})`);
    }
    if (lines.length) console.log(lines.join('\n'));
    if (r.err) process.stderr.write(r.err);
  }
  console.log(`${totalPassed}/${totalPassed + totalFailed} pipeline checks passed`);
  process.exit(totalFailed || runs.some((r) => r.code !== 0) ? 1 : 0);
}
if (endsArg) {
  const [line, code] = JSON.parse(endsArg)[partArg] ?? ['1/1 pipeline checks passed', 0];
  console.log(line);
  process.exit(code);
}
const want = (p) => partArg === 'all' || partArg === p;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), `dodd-pipeline-${partArg}-`));
const yaml = yamlLib(CORE);
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const repo = (dir, version) => {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: path.basename(dir), version }));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `v${version}`);
  git(dir, 'tag', `v${version}`);
};
const release = (dir, version) => {
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: path.basename(dir), version }));
  git(dir, 'commit', '-q', '-am', `Release ${version}`);
  git(dir, 'tag', `v${version}`);
};

try {
  if (want('1')) {
  // ---------- the summary of this test names a part that ends badly ----------
  {
    const ends = (parts) => spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--ends', JSON.stringify(parts)], { encoding: 'utf8', windowsHide: true });
    const good = ends({});
    check('five parts that end well are a green run', good.status === 0 && good.stdout.trim() === '5/5 pipeline checks passed', good.stdout + good.stderr);
    const late = ends({ 3: ['1/1 pipeline checks passed', 7] });
    check('a part that prints its last line and still ends with an error code is named', late.status === 1 && /^FAIL part 3 printed its last line and then ended with exit code 7$/m.test(late.stdout) && /5\/6 pipeline checks passed/.test(late.stdout), late.stdout + late.stderr);
    const red = ends({ 2: ['FAIL made up\n1/2 pipeline checks passed', 1] });
    check('a part with a failed check is not counted twice', red.status === 1 && !/^FAIL part/m.test(red.stdout) && /5\/6 pipeline checks passed/.test(red.stdout), red.stdout + red.stderr);
    const early = ends({ 4: ['OK   made up', 0] });
    check('a part without its last line is named', early.status === 1 && /^FAIL part 4 ended without its last line \(exit code 0\)$/m.test(early.stdout), early.stdout + early.stderr);
  }

  // ---------- gh accounts (DODD_GH_ACCOUNTS) and remote parsing ----------
  {
    resetGhTokens();
    const asked = [];
    const token = (account) => (asked.push(account), `tok-${account}`);
    const env = { DODD_GH_ACCOUNTS: 'dodd-zone=personal-me, Other=personal-me' };
    check('a mapped owner runs with that account\'s token', ghEnvFor(['issue', 'list', '--repo', 'dodd-zone/dodd'], env, token).GH_TOKEN === 'tok-personal-me');
    check('-R, --repo= and API paths name the owner too', ghEnvFor(['run', 'list', '-R', 'dodd-zone/dodd'], env, token).GH_TOKEN && ghEnvFor(['x', '--repo=other/y'], env, token).GH_TOKEN && ghEnvFor(['api', 'repos/dodd-zone/dodd'], env, token).GH_TOKEN);
    check('an unmapped owner, or no target, keeps the active account', !ghEnvFor(['issue', 'list', '--repo', 'acme/app'], env, token).GH_TOKEN && !ghEnvFor(['api', 'user'], env, token).GH_TOKEN);
    check('no DODD_GH_ACCOUNTS changes nothing', ghEnvFor(['issue', 'list', '--repo', 'dodd-zone/dodd'], {}, token).GH_TOKEN === undefined);
    check('an explicit GH_TOKEN wins', ghEnvFor(['--repo', 'dodd-zone/dodd'], { ...env, GH_TOKEN: 'mine' }, token).GH_TOKEN === 'mine');
    check('the token is asked for once per account', asked.length === 1, asked.join());
    resetGhTokens();
    const answers = ['', 'tok-later'];
    const again = () => ghEnvFor(['--repo', 'dodd-zone/dodd'], env, () => answers.shift()).GH_TOKEN;
    check('a lookup that failed once is made again, not remembered as no token', again() === undefined && again() === 'tok-later' && again() === 'tok-later');
    // The Proposals account (modules.dodd-improve.config.ghUser): fails closed. A retired exchange setting is no fallback.
    check('the Proposals account: its own key (trimmed), else null; a leftover exchange ghUser or DODD_EXCHANGE_GH_USER is ignored',
      proposalsGhUser({ modules: { 'dodd-improve': { config: { ghUser: ' cfg-me ' } } } }, {}) === 'cfg-me' && proposalsGhUser({ modules: { 'dodd-improve': { config: {} } } }, {}) === null && proposalsGhUser(undefined, {}) === null &&
      proposalsGhUser({ modules: { exchange: { config: { ghUser: 'old-me' } } } }, { DODD_EXCHANGE_GH_USER: 'old-env' }) === null);
    resetGhTokens();
    let lookups = 0;
    const userToken = (u) => (lookups++, u === 'personal-me' ? 'tok-SENTINEL-x1' : '');
    const asMe = ghEnvAsUser('personal-me', { GH_TOKEN: 'work-token', GITHUB_TOKEN: 'w2', OTHER: '1' }, userToken);
    check('a pinned account overrides an ambient GH_TOKEN', asMe.GH_TOKEN === 'tok-SENTINEL-x1' && asMe.GITHUB_TOKEN === undefined && asMe.OTHER === '1');
    let err = '';
    try {
      ghEnvAsUser('nobody', {}, userToken);
    } catch (e) {
      err = e.message;
    }
    check('no token for the pinned account: a clear error, never a fallback', err.includes("'nobody'") && err.includes('gh auth login') && !err.includes('tok-') && !/exchange/i.test(err), err);
    try {
      ghEnvAsUser('nobody', {}, userToken);
    } catch {
      /* expected */
    }
    ghEnvAsUser('personal-me', {}, userToken);
    check('a failed lookup is not cached, a found token is', lookups === 3, String(lookups));
    let thrown = '';
    try {
      ghEnvAsUser('nobody', {}, () => { throw new Error('boom tok-SENTINEL-x1'); });
    } catch (e) {
      thrown = e.message;
    }
    check('a lookup that throws gives the same message, without its text', thrown.includes('gh auth login') && !thrown.includes('SENTINEL'), thrown);
    check('remote parsing: https, ssh and an ssh host alias', repoFromRemoteUrl('https://github.com/dodd-zone/dodd.git') === 'dodd-zone/dodd' && repoFromRemoteUrl('git@github.com:dodd-zone/dodd.git') === 'dodd-zone/dodd' && repoFromRemoteUrl('git@github-personal:dodd-zone/dodd.git') === 'dodd-zone/dodd' && repoFromRemoteUrl('not a url') === null);
  }

  // ---------- host instruction imports (read-only, no host tools required) ----------
  {
    const dir = path.join(TMP, 'instruction-imports');
    const shared = path.join(dir, 'shared');
    const home = path.join(dir, 'home');
    fs.mkdirSync(shared, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    const put = (file, body) => fs.writeFileSync(path.join(dir, file), body);
    put('CLAUDE.md', '@shared/CLAUDE.core.md\n');
    put('AGENTS.md', '@shared/Codex.core.md\n');
    put('shared/Codex.core.md', 'Read `CLAUDE.core.md` in this checkout.\n');
    put('shared/CLAUDE.core.md', '# Shared conventions\n');
    let result = inspectInstructionImports(dir);
    check('dual-host instruction roots resolve relative nested bridges', result.roots.length === 2 && result.issues.length === 0 && result.files.length === 4);
    const common = result.files.find((file) => file.file === path.join(shared, 'CLAUDE.core.md'));
    check('shared instruction targets are deduplicated with both roots retained', common?.roots.length === 2 && result.files.filter((file) => file.file === common.file).length === 1);
    check('an absent optional Codex.core root is not an error', !result.roots.some((entry) => entry.file === path.join(dir, 'Codex.core.md')) && result.issues.length === 0);
    put('shared/Codex.core.md', 'Read `missing/CLAUDE.core.md` in this checkout.\n');
    result = inspectInstructionImports(dir);
    const missing = result.issues[0];
    check('missing bridge diagnostics identify host, root, source line and target', result.issues.length === 1 && missing.kind === 'missing' && missing.host === 'Codex' && missing.root === path.join(dir, 'AGENTS.md') && missing.from === path.join(shared, 'Codex.core.md') && missing.line === 1 && missing.file === path.join(shared, 'missing', 'CLAUDE.core.md'), JSON.stringify(result.issues));
    put('shared/Codex.core.md', '@../AGENTS.md\n');
    result = inspectInstructionImports(dir);
    check('cyclic instruction imports terminate with a host-specific cycle diagnostic', result.issues.length === 1 && result.issues[0].kind === 'cycle' && result.issues[0].host === 'Codex');
    put('shared/Codex.core.md', 'Read `CLAUDE.core.md` in this checkout.\n');
    const examples = ['# Examples', '```text', '@missing-a.md', '```', '~~~markdown', 'Read `AGENTS.md` in an example.', '~~~', '    @missing-b.md', '> @missing-c.md', 'Use `docs/missing.md` for details.', 'Read `docs/missing.md` for details.', ''].join('\n');
    put('CLAUDE.md', '@shared/CLAUDE.core.md\n' + examples);
    check('fenced, indented and quoted examples and arbitrary prose are ignored', instructionReferences(examples).length === 0 && inspectInstructionImports(dir).issues.length === 0);
    put('home/CLAUDE.fragment.md', '# Home fragment\n');
    put('AGENTS.md', '@shared/Codex.core.md\n@~/CLAUDE.fragment.md\n');
    check('home imports resolve using the selected home without shell expansion', inspectInstructionImports(dir, { home }).files.some((file) => file.file === path.join(home, 'CLAUDE.fragment.md')));
    fs.mkdirSync(path.join(dir, 'with spaces'));
    put('with spaces/CLAUDE.fragment.md', '# Quoted path\n');
    put('Codex.core.md', '@"with spaces/CLAUDE.fragment.md"\n');
    check('present Codex.core roots and quoted import paths are supported', inspectInstructionImports(dir, { home }).roots.length === 3 && inspectInstructionImports(dir, { home }).issues.length === 0);
    const snapshot = () => fs.readdirSync(dir, { recursive: true }).filter((file) => fs.statSync(path.join(dir, file)).isFile()).sort().map((file) => [file, fs.readFileSync(path.join(dir, file), 'utf8'), fs.statSync(path.join(dir, file)).mtimeMs]);
    const before = JSON.stringify(snapshot());
    inspectInstructionImports(dir, { home });
    check('instruction diagnostics do not create or rewrite files', JSON.stringify(snapshot()) === before);
    put('Codex.core.md', '@with spaces\n');
    check('only complete import lines count, without partial path guessing', instructionReferences('@with spaces\n').length === 0);
    put('Codex.core.md', '@shared/CLAUDE.core.md\n');
    check('instruction traversal is bounded explicitly', inspectInstructionImports(dir, { home, maxDepth: 0 }).issues.some((entry) => entry.kind === 'limit'));
    const empty = path.join(TMP, 'no-instruction-hosts');
    fs.mkdirSync(empty);
    check('no optional host roots is an empty read-only result', inspectInstructionImports(empty).roots.length === 0 && inspectInstructionImports(empty).issues.length === 0);
  }

  // ---------- layout ----------
  const org = path.join(TMP, 'org');
  const prod = layoutOf(path.join(org, 'dodd-core'));
  check('layout from the prod core: dev/ beside it, staging at dev/dodd', prod.dev === path.join(org, 'dev') && prod.stagingWs === path.join(org, 'dev', 'dodd') && !prod.inDev);
  const dev = layoutOf(path.join(org, 'dev', 'dodd-core'));
  check('layout from the dev core: the same org, prod workspace at <org>/dodd', dev.org === org && dev.inDev && dev.prodWs === path.join(org, 'dodd'));
  check('dev mirrors prod: <org>/packages/x is <org>/dev/packages/x', prod.devOf(path.join(org, 'packages', 'dodd-acme')) === path.join(org, 'dev', 'packages', 'dodd-acme'));
  {
    // git prints real paths: on macOS the temp org /var/... comes back as /private/var/....
    // A linked org folder stands in for that on every platform.
    const realOrg = path.join(TMP, 'real-org');
    const linkedOrg = path.join(TMP, 'linked-org');
    fs.mkdirSync(path.join(realOrg, 'packages', 'dodd-acme'), { recursive: true });
    fs.symlinkSync(realOrg, linkedOrg, process.platform === 'win32' ? 'junction' : 'dir');
    const linked = layoutOf(path.join(linkedOrg, 'dodd-core'));
    const got = linked.devOf(path.join(fs.realpathSync.native(realOrg), 'packages', 'dodd-acme'));
    check('dev mirrors prod when git spells the org by its real path', got === path.join(linkedOrg, 'dev', 'packages', 'dodd-acme'), got);
    if (process.platform === 'win32') fs.rmdirSync(linkedOrg); else fs.unlinkSync(linkedOrg); // the link only, never its target
  }

  // ---------- staging from a worktree: the org from the dev clone, one dashboard at a time ----------
  {
    const sorg = path.join(TMP, 'sorg');
    const devCore = path.join(sorg, 'dev', 'dodd-core');
    const prodCore = path.join(sorg, 'dodd-core');
    repo(devCore, '1.0.0');
    repo(prodCore, '1.0.0');
    const wt = path.join(TMP, '.wt', 'dodd-core', 'feat-x');
    git(devCore, 'worktree', 'add', '-q', '-b', 'feat/x', wt);
    const fromClone = resolveOrg(devCore);
    check('org from the dev clone', samePath(fromClone.org, sorg) && !fromClone.worktree, JSON.stringify(fromClone));
    const fromWt = resolveOrg(wt);
    check('org from a .wt worktree comes from its dev clone, not its own location', samePath(fromWt.org, sorg) && fromWt.worktree && samePath(fromWt.base, devCore), JSON.stringify(fromWt));
    check('org from the prod core', samePath(resolveOrg(prodCore).org, sorg));
    check('an explicit --org wins', samePath(resolveOrg(wt, { org: path.join(TMP, 'elsewhere') }).org, path.join(TMP, 'elsewhere')));
    const stray = path.join(TMP, 'stray', 'repo');
    repo(stray, '1.0.0');
    check('a checkout outside any org layout asks for --org', /--org/.test(resolveOrg(stray).error || ''));
    const SL = layoutOf(fromWt.base, undefined, { org: fromWt.org });
    check('the layout from a worktree names the real dev clone and staging copy', samePath(SL.devCore, devCore) && SL.inDev && samePath(path.dirname(SL.stagingWs), path.join(sorg, 'dev')) && path.basename(SL.stagingWs) === 'dodd');
    check('start from a worktree serves that worktree', samePath(servingCore(SL, wt).core, wt));
    check('start from the dev clone serves the dev clone', samePath(servingCore(SL, devCore).core, devCore));
    check('start from the prod core serves the dev clone', samePath(servingCore(SL, prodCore).core, devCore));
    check('--core <worktree> is served', samePath(servingCore(SL, prodCore, wt).core, wt));
    check('--core <prod core> is refused', /prod core/.test(servingCore(SL, devCore, prodCore).error || ''));
    check('--core of another clone is refused', /not to the dev clone/.test(servingCore(SL, devCore, stray).error || ''));

    // --pack: the copy's moduleRoots go to the pack worktree and back.
    const devPack = path.join(sorg, 'dev', 'packages', 'p');
    repo(devPack, '0.1.0');
    fs.mkdirSync(path.join(devPack, 'modules'));
    fs.writeFileSync(path.join(devPack, 'modules', '.keep'), '');
    git(devPack, 'add', '-A');
    git(devPack, 'commit', '-q', '-m', 'modules');
    const packWt = path.join(TMP, '.wt', 'p', 'feat-y');
    git(devPack, 'worktree', 'add', '-q', '-b', 'feat/y', packWt);
    const sws = SL.stagingWs;
    fs.mkdirSync(sws, { recursive: true });
    const pk = packCheckout(SL, packWt);
    check('--pack <worktree of a dev pack clone> is accepted', !pk.error && samePath(pk.base, devPack) && samePath(pk.top, packWt), JSON.stringify(pk));
    check('--pack of the dev core is refused', !!packCheckout(SL, wt).error);
    const toWt = moduleRootsFor(['../packages/p/modules'], sws, [pk]);
    check('--pack points moduleRoots at the pack worktree', toWt.changed && samePath(path.resolve(sws, toWt.roots[0]), path.join(packWt, 'modules')), toWt.roots[0]);
    const back = moduleRootsFor(toWt.roots, sws, []);
    check('a start without --pack puts moduleRoots back on the dev pack clone', back.changed && back.roots[0] === '../packages/p/modules', back.roots[0]);
    check('moduleRoots already on the dev clone are left alone', !moduleRootsFor(['../packages/p/modules'], sws, []).changed);

    // Arguments.
    const a = parseArgs(['start', '--core', wt, '--pack', 'a', '--pack', 'b', '--replace', '--port', '38999', '--org', sorg]);
    check('arguments: --core, repeated --pack, --replace, --port, --org', a.cmd === 'start' && a.core === wt && a.packs.join() === 'a,b' && a.replace && a.port === 38999 && a.org === sorg && !a.errors.length, JSON.stringify(a));
    check('arguments: defaults', parseArgs(['status']).port === 38473 && !parseArgs(['status']).replace && parseArgs(['status']).packs.length === 0);
    check('arguments: an option without a value', parseArgs(['start', '--core']).errors.some((e) => /--core needs a value/.test(e)) && parseArgs(['start', '--core', '--replace']).errors.length === 1);
    check('arguments: an unknown option', parseArgs(['start', '--cores', 'x']).errors.some((e) => /unknown option --cores/.test(e)));
    check('arguments: the prod port is refused', parseArgs(['start', '--port', '38472']).errors.some((e) => /prod/.test(e)));

    // One dashboard at a time.
    const rec = { pid: 4242, childPid: 4243, core: wt, branch: 'feat/x', packs: [], port: 38473, startedAt: '2026-11-07T00:00:00Z' };
    const processes = new Map([
      [4242, { pid: 4242, ppid: 1, cmd: 'node ops/scripts/staging.mjs start' }],
      [4243, { pid: 4243, ppid: 4242, cmd: `node "${wt}/apps/control-plane/node_modules/next/dist/bin/next" dev` }],
      [4244, { pid: 4244, ppid: 4243, cmd: 'next-server (v15)' }],
      [5678, { pid: 5678, ppid: 1, cmd: 'next-server (v15)' }],
    ]);
    const identify = (pid, reportedWorkspace) => identifyListener({
      pids: [pid], processes, record: rec, port: 38473, workspace: sws, reportedWorkspace,
    });
    const preview = identify(5678, path.join(sorg, 'release-preview'));
    const uncertain = identify(5678);
    const verified = identify(4244);
    const win = listenerProcesses(38473, { platform: 'win32', run: () => JSON.stringify({ pids: [4244, 4244], processes: [...processes.values()] }) });
    const mac = listenerProcesses(38473, {
      platform: 'darwin',
      run: (cmd) => cmd === 'lsof' ? '4244\n' : [...processes.values()].map((row) => `${row.pid} ${row.ppid} ${row.cmd}`).join('\n'),
    });
    // Linux finds the listener without lsof: a call of it fails here.
    const linux = listenerProcesses(38473, {
      platform: 'linux', linuxPids: () => [4244],
      run: (cmd) => { if (cmd !== 'ps') throw new Error(cmd); return [...processes.values()].map((row) => `${row.pid} ${row.ppid} ${row.cmd}`).join('\n'); },
    });
    for (const [host, data] of [['Windows', win], ['macOS', mac], ['Linux', linux]]) {
      check(`${host} process lookup preserves the listener's ancestry`, identifyListener({
        ...data, record: rec, port: 38473, workspace: sws,
      }).kind === 'staging');
    }
    check('refresh permits a different dashboard on the port despite a live serving record', !refreshBlocker(preview, 38473));
    check('refresh blocks the verified staging dashboard', /using the staging copy/.test(refreshBlocker(verified, 38473)));
    check('refresh blocks a manually started dashboard using the staging copy', /using the staging copy/.test(refreshBlocker(identify(5678, sws), 38473)));
    const nested = path.join(sws, '.dodd', 'nested-preview');
    fs.mkdirSync(nested, { recursive: true });
    check('refresh blocks a dashboard serving a workspace inside the staging copy', /using the staging copy/.test(refreshBlocker(identify(5678, nested), 38473)));
    check('refresh blocks a dashboard serving a folder that contains the staging copy', /using the staging copy/.test(refreshBlocker(identify(5678, path.dirname(sws)), 38473)));
    check('refresh fails closed when ownership is unknown', /cannot verify/.test(refreshBlocker(uncertain, 38473)));
    const decide = (listener, options = {}) => servingDecision({ listener, record: rec, core: devCore, port: 38473, ...options });
    const blocked = decide(preview, { core: wt, replace: true });
    check('start names the foreign PID and refuses to replace it', blocked.action === 'refuse' && /pid 5678/.test(blocked.message), blocked.message);
    check('a free port starts', decide({ kind: 'free', pids: [] }).action === 'start');
    const other = decide(verified);
    check('running from another checkout: refused, naming it', other.action === 'refuse' && other.message.includes(wt) && /--replace/.test(other.message) && /take turns/.test(other.message), other.message);
    check('--replace replaces it', decide(verified, { replace: true }).action === 'replace');
    check('the same checkout already running is refused as such', /already serves this checkout/.test(decide(verified, { core: wt }).message));
    check('the same core with another pack counts as another checkout', /take turns/.test(decide(verified, { core: wt, packs: [packWt] }).message));
    check('a busy port with unverified ownership is refused even with --replace', decide(uncertain, { replace: true }).action === 'refuse');

    // The real script: a listener on the port and a serving record pointing at
    // the listener PID even though no staging script started it.
    fs.mkdirSync(path.join(sws, '.dodd'), { recursive: true });
    fs.writeFileSync(path.join(sws, MARKER), '{}\n');
    const net = await import('node:net');
    const server = net.createServer((socket) => socket.end());
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const lport = server.address().port;
    fs.writeFileSync(path.join(sws, SERVING_FILE), JSON.stringify({ ...rec, pid: process.pid, port: lport }));
    const run = await new Promise((resolve) => {
      const c = spawn(process.execPath, [path.join(CORE, 'ops', 'scripts', 'staging.mjs'), 'start', '--org', sorg, '--port', String(lport)], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      c.stdout.on('data', (d) => (out += d));
      c.stderr.on('data', (d) => (out += d));
      c.on('exit', (code) => resolve({ code, out }));
    });
    server.close();
    check('staging.mjs start refuses a listener with no verified workspace', run.code === 1 && /cannot verify/.test(run.out) && !/take turns/.test(run.out), run.out.slice(0, 300));
    check('the refusal leaves the other checkout\'s serving record in place', readServing(sws)?.core === wt);
  }

  // ---------- staging on a versions-layout install: the core and a pack behind junctions ----------
  // <vorg>/dodd-core and <vorg>/packages/p are junctions to versions/<repo>@<version>, each
  // a detached worktree of a bare store. git names a checkout by its real folder, the
  // release folder; staging must name the junction, whose dev twin is dev/<same path>.
  {
    fs.mkdirSync(path.join(TMP, 'vorg'));
    const vorg = fs.realpathSync.native(path.join(TMP, 'vorg')); // long names, as git prints them
    const V = path.join(vorg, 'versions');
    fs.mkdirSync(V);
    const prodCore = path.join(vorg, 'dodd-core');
    const prodPack = path.join(vorg, 'packages', 'p');
    const withModules = (dir, version) => {
      fs.mkdirSync(path.join(dir, 'modules'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'modules', '.keep'), '');
      repo(dir, version);
    };
    repo(path.join(TMP, 'vsrc', 'dodd-core'), '1.0.0');
    withModules(path.join(TMP, 'vsrc', 'p'), '0.1.0');
    const repos = {};
    for (const [name, link] of [['dodd-core', prodCore], ['p', prodPack]]) {
      const store = path.join(V, `${name}.git`);
      git(TMP, 'clone', '-q', '--bare', path.join(TMP, 'vsrc', name), store);
      repos[name] = { link, store, current: name === 'p' ? '0.1.0' : '1.0.0', previous: null };
    }
    writeState(V, { repos });
    fs.mkdirSync(path.join(vorg, 'packages'));
    const coreFolder = prepareVersion(V, { name: 'dodd-core', store: repos['dodd-core'].store }, '1.0.0');
    const packFolder = prepareVersion(V, { name: 'p', store: repos.p.store }, '0.1.0');
    flipLink(prodCore, coreFolder);
    flipLink(prodPack, packFolder);
    const plain = path.join(vorg, 'packages', 'q'); // a pack installed as a plain checkout
    withModules(plain, '0.1.0');
    const vws = path.join(vorg, 'dodd');
    fs.mkdirSync(vws);
    fs.writeFileSync(path.join(vws, 'dodd.config.yaml'), 'moduleRoots:\n  - ../packages/p/modules\n  - ../packages/q/modules\n');
    check('versions fixture: git names the pack by its release folder', samePath(git(path.join(prodPack, 'modules'), 'rev-parse', '--show-toplevel'), packFolder));

    const fromRelease = resolveOrg(coreFolder);
    check('org from the prod core\'s release folder (where a script run through the junction finds itself)', !fromRelease.error && samePath(fromRelease.org, vorg) && fromRelease.base === prodCore && !fromRelease.worktree, JSON.stringify(fromRelease));
    const VL = layoutOf(prodCore, vws);
    const packs = prodPacks(VL, ['../packages/p/modules', '../packages/q/modules', '../packages/p']);
    check('a pack behind a versions junction is named by its packages path, once', packs.length === 2 && packs[0] === prodPack && path.relative(vorg, packs[0]) === path.join('packages', 'p'), packs.join());
    check('its dev clone is dev/packages/<pack>, not dev/versions/<pack>@<version>', VL.devOf(packs[0]) === path.join(vorg, 'dev', 'packages', 'p'), VL.devOf(packs[0]));
    check('a pack that is a plain checkout keeps its own folder', samePath(packs[1], plain) && path.relative(vorg, packs[1]) === path.join('packages', 'q'), packs[1]);

    // A workspace in Git with modules of its own: it is no pack, and a clone of it would stand where the staging copy goes.
    fs.mkdirSync(path.join(vws, 'ops', 'modules'), { recursive: true });
    git(vws, 'init', '-q');
    const own = prodPacks(VL, ['ops/modules', '../packages/p/modules']);
    check('a workspace with modules of its own is not taken for a pack', own.length === 1 && own[0] === prodPack, own.join());

    // The real script: status names the pack by its packages path in prod and in dev.
    const out = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'staging.mjs'), 'status', '--org', vorg], { encoding: 'utf8' });
    const text = `${out.stdout}${out.stderr}`;
    const devRow = `${path.join('packages', 'p')}: not cloned (${path.join(vorg, 'dev', 'packages', 'p')})`;
    check('staging.mjs status lists the pack as packages/<pack> in prod and dev, and no release folder', out.status === 0 && text.includes(`  ${path.join('packages', 'p')}: detached at v0.1.0 (release v0.1.0)`) && text.includes(devRow) && !text.includes('p@0.1.0'), text.slice(0, 600));
  }

  // ---------- the staging copy ----------
  const ws = path.join(org, 'dodd');
  fs.mkdirSync(path.join(ws, 'content', 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.git', 'objects'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'node_modules', 'x'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.dodd', 'jobs'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'content', 'tasks', 'T-0001-x.md'), '---\nid: T-0001\n---\n');
  fs.writeFileSync(path.join(ws, '.env'), 'X=1\n');
  fs.writeFileSync(path.join(ws, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(ws, '.dodd', 'run-state.db'), 'db');
  fs.writeFileSync(path.join(ws, '.dodd', 'run-state.db-wal'), 'wal');
  fs.writeFileSync(path.join(ws, '.dodd', 'jobs', 'run.lock'), '123');
  fs.writeFileSync(path.join(ws, 'start.bat'), 'stop-running.ps1 -Port 38472\n');
  const settings = { extraKnownMarketplaces: { dodd: { source: { source: 'directory', path: path.join(org, 'dodd-core').split(path.sep).join('/') } } } };
  fs.mkdirSync(path.join(ws, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(ws, '.claude', 'settings.json'), JSON.stringify(settings, null, 2));
  // This machine's own state, in both names of the state folder; the same names elsewhere are ordinary.
  for (const rel of ['.dodd/remote/tunnel-token', '.dodd/run/control-token', '.dodd/services/api.json', '.jarvis/remote/tunnel-token', '.dodd/cache/sessions-index/index.db', '.dodd/cache/kept/documents-38472.json', 'content/old-ws/.dodd/remote/tunnel-token', 'content/old-ws/.dodd/cache/sessions-index/index.db', '.dodd/packs/x/remote/keep', 'content/remote/keep', 'content/run/keep', 'content/cache/keep']) {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), 'x');
  }
  const backedUp = [];
  const reserved = ['System Volume Information', '$Recycle.Bin', '_DevDrive-Check'];
  for (const name of reserved) fs.mkdirSync(path.join(ws, name));
  fs.mkdirSync(path.join(ws, 'content', '_devdrive-check'));
  const stats = await copyWorkspace(ws, prod.stagingWs, { backupDb: async (a, b) => { backedUp.push(path.basename(a)); fs.copyFileSync(a, b); } });
  const st = prod.stagingWs;
  check('staging preserves ordinary workspace folders even with volume names', reserved.every(name => fs.existsSync(path.join(st, name))) && fs.existsSync(path.join(st, 'content', '_devdrive-check')));
  const mounted = path.join(org, 'mounted');
  const copy = path.join(org, 'mounted-copy');
  for (const name of reserved) fs.mkdirSync(path.join(mounted, name), { recursive: true });
  fs.mkdirSync(path.join(mounted, 'content', '_devdrive-check'), { recursive: true });
  const stat = fs.statSync;
  try {
    const mountedReal = fs.realpathSync.native(mounted);
    fs.statSync = (dir, ...args) => dir === mountedReal ? { dev: -1 } : stat(dir, ...args);
    const result = await copyWorkspace(mounted, copy);
    check('staging reports excluded direct volume folders and keeps nested data', result.skipped.length === 3 &&
      reserved.every(name => result.skipped.includes(name) && !fs.existsSync(path.join(copy, name))) &&
      fs.existsSync(path.join(copy, 'content', '_devdrive-check')));
  } finally { fs.statSync = stat; }
  // A junction to an ordinary workspace on another device is not a volume root: the
  // folder is judged by what the junction resolves to, not by the junction's own device.
  const plain = path.join(org, 'plain-ws');
  const junction = path.join(org, 'plain-junction');
  for (const name of reserved) fs.mkdirSync(path.join(plain, name), { recursive: true });
  fs.symlinkSync(plain, junction, 'junction');
  try {
    fs.statSync = (dir, ...args) => dir === junction ? { dev: -1 } : stat(dir, ...args);
    const result = await copyWorkspace(junction, path.join(org, 'junction-copy'));
    check('a junction to an ordinary workspace on another device keeps folders with volume names', result.skipped.length === 0 &&
      reserved.every(name => fs.existsSync(path.join(org, 'junction-copy', name))), result.skipped.join());
  } finally { fs.statSync = stat; }
  check('the copy has the content and the secrets file', fs.existsSync(path.join(st, 'content', 'tasks', 'T-0001-x.md')) && fs.existsSync(path.join(st, '.env')));
  check('the copy leaves out remote access, process state and caches, and names them', !['.dodd/cache', '.dodd/cache/kept', 'content/old-ws/.dodd/cache', '.dodd/remote', '.dodd/run', '.dodd/services', '.jarvis/remote', 'content/old-ws/.dodd/remote'].some((d) => fs.existsSync(path.join(st, d))) && [...stats.machine].sort().join() === '.dodd/cache,.dodd/remote,.dodd/run,.dodd/services,.jarvis/remote,content/old-ws/.dodd/cache,content/old-ws/.dodd/remote', JSON.stringify(stats.machine));
  check('folders named remote, run or cache elsewhere are copied', ['.dodd/packs/x/remote/keep', 'content/remote/keep', 'content/run/keep', 'content/cache/keep'].every((f) => fs.existsSync(path.join(st, f))));
  check('the copy has no .git (it cannot push to the workspace repo) and no node_modules', !fs.existsSync(path.join(st, '.git')) && !fs.existsSync(path.join(st, 'node_modules')));
  check('databases go through the backup, side files and locks are left out', backedUp.join() === 'run-state.db' && stats.dbs === 1 && !fs.existsSync(path.join(st, '.dodd', 'run-state.db-wal')) && !fs.existsSync(path.join(st, '.dodd', 'jobs', 'run.lock')));
  // path-rewrite works on Windows path forms (move-workspace's selftest is Windows-only too).
  if (process.platform === 'win32') {
    const toDev = prodToDev(prod);
    const rewritten = toDev(fs.readFileSync(path.join(st, '.claude', 'settings.json'), 'utf8'));
    check('prod core paths become dev core paths', rewritten.includes('/org/dev/dodd-core') && !/\/org\/dodd-core/.test(rewritten), rewritten);
  }
  const cfg = stagingConfig('# mine\ninstance:\n  name: work\n  kind: work\njobs:\n  a:\n    enabled: true\n', yaml, { prodName: 'dodd' });
  const parsed = yaml.parse(cfg);
  check('the staging config: its own name, marked staging, scheduler paused, the rest kept', parsed.instance.name === 'work-staging' && parsed.instance.kind === 'work' && parsed.instance.staging === true && parsed.scheduler.paused === true && parsed.jobs.a.enabled === true && cfg.includes('# mine'), cfg);
  check('refreshing twice does not stack -staging', yaml.parse(stagingConfig(cfg, yaml, {})).instance.name === 'work-staging');
  const launch = stagingLaunchers(38473);
  check('all staging shortcuts select the staging workspace and leave the production port alone',
    Object.keys(launch).length === 4 && Object.values(launch).every(text => text.includes('--ws') && !text.includes('38472')));
  check('a workspace is staging by its marker or its config', !isStagingWorkspace(ws) && (fs.mkdirSync(path.join(st, '.dodd'), { recursive: true }), fs.writeFileSync(path.join(st, MARKER), '{}'), isStagingWorkspace(st)));
  const asConfig = (text) => {
    const dir = fs.mkdtempSync(path.join(TMP, 'staging-config-'));
    fs.writeFileSync(path.join(dir, 'dodd.config.yaml'), text);
    return isStagingWorkspace(dir);
  };
  check('the staging mark counts anywhere in the instance block, with either line ending, and only there', ['\n', '\r\n'].every((eol) => {
    const block = (...lines) => ['instance:', ...lines, 'jobs:', '  staging: true', ''].join(eol);
    return asConfig(block('  staging: true', '  name: a')) && asConfig(block('  name: a', '  staging: true', '  kind: b')) && asConfig(block('  name: a', '  kind: b', '  staging: true')) && !asConfig(block('  name: a')) && !asConfig(block('  staging: false'));
  }));

  // What a refresh carries over: the keep list's files, and staging-only top-level files to .staging-dropped/.
  fs.writeFileSync(path.join(st, KEEP_FILE), '# kept\nproject-context.yaml\nnotes/plan.md\n.dodd/remote/tunnel-token\n.DODD/./Run/control-token\nlinked/tunnel-token\nto-real/tunnel-token\nto-state/remote/tunnel-token\nto-ws/.dodd/remote/tunnel-token\nto-ws/content/remote/keep\nto-notes/plan.md\nto-file.md\n');
  for (const rel of ['.dodd/remote/tunnel-token', '.dodd/run/control-token']) {
    fs.mkdirSync(path.dirname(path.join(st, rel)), { recursive: true });
    fs.writeFileSync(path.join(st, rel), 'x');
  }
  // Links inside the copy, and out of it into the real workspace.
  const links = { linked: path.join(st, '.dodd', 'remote'), 'to-real': path.join(ws, '.dodd', 'remote'), 'to-state': path.join(ws, '.dodd'), 'to-ws': ws, 'to-notes': path.join(st, 'notes') };
  fs.mkdirSync(path.join(st, 'notes'), { recursive: true });
  for (const [name, target] of Object.entries(links)) fs.symlinkSync(target, path.join(st, name), 'junction'); // a symlink where there are no junctions
  // A link to a single file needs special rights on Windows.
  if (process.platform !== 'win32') { links['to-file.md'] = path.join(ws, 'start.bat'); fs.symlinkSync(links['to-file.md'], path.join(st, 'to-file.md')); }
  fs.writeFileSync(path.join(st, 'project-context.yaml'), 'version: 1\n');
  fs.writeFileSync(path.join(st, 'notes', 'plan.md'), 'plan\n');
  fs.writeFileSync(path.join(st, 'scratch.txt'), 'only here\n');
  const own = stagingOwnFiles(st, ws);
  const keys = Object.keys(own.keep).map((k) => k.split(path.sep).join('/')).sort();
  check('a refresh keeps the listed files and the list, and saves other staging-only files', keys.join() === '.staging-dropped/scratch.txt,notes/plan.md,project-context.yaml,staging-keep.txt,to-notes/plan.md' && own.dropped.join() === 'scratch.txt', keys.join());
  // .DODD is a second folder where names are case-sensitive, and absent there.
  const refused = own.refused.map((k) => k.split(path.sep).join('/').toLowerCase());
  check('the keep list cannot bring back remote access or process state, by name or through a link', ['.dodd/remote/tunnel-token', 'linked/tunnel-token', 'to-real/tunnel-token', 'to-state/remote/tunnel-token', 'to-ws/.dodd/remote/tunnel-token'].every((f) => refused.includes(f)) && refused.includes('.dodd/run/control-token') === fs.existsSync(path.join(st, '.DODD')), own.refused.join());
  check('the keep list keeps no file that a link leads to outside the copy', refused.includes('to-ws/content/remote/keep') && (process.platform === 'win32' || refused.includes('to-file.md')) && !refused.includes('to-notes/plan.md'), own.refused.join());
  for (const name of Object.keys(links)) fs.unlinkSync(path.join(st, name));
  check('files prod also has, and the staging launchers, are not carried over', !keys.includes('.env') && !keys.some((k) => /start\.bat/.test(k)));

  // ---------- refresh: swap in a finished copy, long paths, no prod paths left ----------
  {
    const Database = createRequire(path.join(CORE, 'packages', 'run-state', 'package.json'))('better-sqlite3');
    const rorg = path.join(TMP, 'rorg');
    const rws = path.join(rorg, 'dodd');
    const RL = layoutOf(path.join(rorg, 'dev', 'dodd-core'), rws, { org: rorg });
    fs.mkdirSync(RL.devCore, { recursive: true });
    const put = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(rws, rel)), { recursive: true });
      fs.writeFileSync(path.join(rws, rel), text);
    };
    const makeDb = (file) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const db = new Database(file);
      db.exec("create table t (v text); insert into t values ('kept')");
      db.close();
    };
    const fwd = (p) => p.split(path.sep).join('/');
    put('dodd.config.yaml', 'instance:\n  name: refreshing\n');
    put('content/tasks/settings.yaml', `projects:\n  META:\n    dir: ${fwd(rws)}\n`);
    put('content/projects/meta/project.yaml', `repos:\n  - base: ${fwd(rws)}/content\n`);
    put('.claude/settings.json', JSON.stringify({ note: rws }));
    put('.dodd/remote/tunnel-token', 'x');
    put('.dodd/run/control-token', 'x');
    makeDb(path.join(rws, '.dodd', 'run-state.db'));
    // A database whose destination is about 254 characters long (a nested backup copy's cache.db
    // in real life), once inside upgrade-backups/ (not copied) and once in a real folder.
    const deep = (base) => {
      let room = 256 - path.join(RL.stagingWs + '.new', base, 'cache.db').length;
      const segs = [];
      for (; room > 2; room -= 51) segs.push('d'.repeat(Math.min(50, room - 1)));
      return path.join(base, ...segs, 'cache.db');
    };
    const nestedDb = path.join(rws, '.dodd', 'upgrade-backups', 'old', 'content', deep('m'));
    const lp = process.platform === 'win32' ? '\\\\?\\' : '';
    fs.mkdirSync(lp + path.dirname(nestedDb), { recursive: true });
    fs.writeFileSync(lp + nestedDb, 'not copied');
    fs.mkdirSync(path.join(rws, '.dodd', 'upgrade-backups', 'old', '.dodd'), { recursive: true });
    makeDb(path.join(rws, deep(path.join('content', 'missions'))));
    const rport = await freePort();
    const refresh = () => spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'staging.mjs'), 'refresh', '--org', rorg, '--ws', rws, '--port', String(rport)], { encoding: 'utf8' });

    const ok = refresh();
    const out = `${ok.stdout}${ok.stderr}`;
    check('refresh completes with a database at a 250+ character path and a nested backup copy', ok.status === 0, out.slice(0, 500));
    const rows = (file) => {
      const db = new Database(file, { readonly: true });
      try {
        return db.prepare('select v from t').all().map((r) => r.v).join();
      } finally {
        db.close();
      }
    };
    check('the deep database arrived whole', fs.existsSync(path.join(RL.stagingWs, deep(path.join('content', 'missions')))) && rows(path.join(RL.stagingWs, deep(path.join('content', 'missions')))) === 'kept');
    check('nested backup copies under .dodd/ are not copied', !fs.existsSync(path.join(RL.stagingWs, '.dodd', 'upgrade-backups')) && rows(path.join(RL.stagingWs, '.dodd', 'run-state.db')) === 'kept' && /upgrade-backups/.test(out), out.slice(0, 400));
    const read = (rel) => fs.readFileSync(path.join(RL.stagingWs, rel), 'utf8');
    check('task settings and project.yaml no longer name the prod workspace', !read('content/tasks/settings.yaml').includes(fwd(rws)) && read('content/tasks/settings.yaml').includes(fwd(RL.stagingWs)) && read('content/projects/meta/project.yaml').includes(`${fwd(RL.stagingWs)}/content`), read('content/tasks/settings.yaml'));
    check('.claude/ is left as copied (a read-only reference)', read('.claude/settings.json').includes(JSON.stringify(rws).slice(1, -1)));
    check('no leftover folders beside the copy', !fs.existsSync(`${RL.stagingWs}.new`) && !fs.existsSync(`${RL.stagingWs}.old`));
    check('the finished copy has no config file naming the prod workspace', prodPathsLeft(RL.stagingWs, RL).length === 0);
    check('the check finds the config files that still name it', prodPathsLeft(rws, RL).sort().join() === 'content/projects/meta/project.yaml,content/tasks/settings.yaml', prodPathsLeft(rws, RL).join());
    check('the deep path is long enough to break SQLite', path.join(RL.stagingWs + '.new', deep(path.join('content', 'missions'))).length >= 254);

    const machineState = ['remote', 'run'].map((d) => path.join(RL.stagingWs, '.dodd', d));
    check('refresh leaves out remote access and process state, and says so', machineState.every((d) => !fs.existsSync(d)) && /not copied, because .*: \.dodd\/remote, \.dodd\/run$/m.test(out), out.slice(0, 600));
    // A copy an older version made still has them, even on its keep list: the next refresh drops them.
    for (const d of machineState) {
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'old-token'), 'x');
    }
    fs.writeFileSync(path.join(RL.stagingWs, KEEP_FILE), '.dodd/remote/old-token\n');
    const again = refresh();
    check('a refresh removes them from an older copy, also when the keep list names them', again.status === 0 && machineState.every((d) => !fs.existsSync(d)) && /not kept.*old-token/.test(again.stdout), `${again.stdout}${again.stderr}`.slice(0, 600));

    // A failed refresh keeps the old copy: a "database" that is not SQLite stops the copy half way.
    fs.writeFileSync(path.join(RL.stagingWs, 'only-on-staging.txt'), 'old copy');
    put('content/zzz-broken.db', 'this is not a database');
    const bad = refresh();
    check('a failed refresh exits non-zero and says the old copy is kept', bad.status === 1 && /old staging copy is kept/.test(`${bad.stdout}${bad.stderr}`), `${bad.stdout}${bad.stderr}`.slice(0, 400));
    check('the old copy is intact and nothing half-built is left', fs.readFileSync(path.join(RL.stagingWs, 'only-on-staging.txt'), 'utf8') === 'old copy' && fs.existsSync(path.join(RL.stagingWs, MARKER)) && !fs.existsSync(`${RL.stagingWs}.new`));
  }

  }
  if (want('2')) {
  // ---------- managed pack roots: setup reports drift, refresh and replacement keep the prior staging ----------
  {
    const org = path.join(TMP, 'root-drift');
    const L = layoutOf(path.join(org, 'dodd-core'), undefined, { org });
    const cfgName = 'dodd.config.yaml';
    const prodCfg = path.join(L.prodWs, cfgName);
    const stageCfg = path.join(L.stagingWs, cfgName);
    const artifactRoot = path.join(L.dev, 'packages', 'fixture-artifact', 'modules');
    const gitPack = path.join(L.dev, 'packages', 'fixture-git');
    const write = (file, text) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const module = (root, name) => write(path.join(root, name, 'dodd.module.yaml'), `name: ${name}\n`);
    const source = path.join(org, 'fixture-source');
    repo(L.prodCore, '0.1.0');
    repo(L.devCore, '0.1.0');
    fs.mkdirSync(path.join(L.devCore, 'node_modules'));
    repo(source, '0.1.0');
    module(path.join(source, 'modules'), 'fixture-git');
    git(source, 'rm', '-q', 'package.json');
    git(source, 'add', '-A');
    git(source, 'commit', '-qm', 'Add fixture module');
    git(TMP, 'clone', '-q', source, path.join(org, 'packages', 'fixture-git'));
    module(path.join(org, 'packages', 'fixture-artifact', 'modules'), 'prod-only');
    write(path.join(L.prodWs, 'content', 'fixture.md'), 'good copy\n');
    const gitConfig = 'moduleRoots:\n  - ../packages/fixture-git/modules\n  - ../packages-optional/absent\n';
    const artifactEntry = '../packages/fixture-artifact/modules';
    const mixedConfig = gitConfig + `  - ${artifactEntry}\n`;
    write(prodCfg, mixedConfig);

    const { createConnection } = await import('node:net');
    const port = await freePort();
    const args = (command, ...flags) => [path.join(CORE, 'ops/scripts/staging.mjs'), command, '--org', org, '--port', String(port), ...flags];
    const run = (...flags) => spawnSync(process.execPath, args(...flags), { encoding: 'utf8', windowsHide: true, timeout: 20_000 });

    const setup = run('setup');
    check('setup reports the missing staging artifact root after cloning the Git pack',
      setup.status === 1 && setup.stderr.includes(artifactRoot) && /provision a compatible artifact/.test(setup.stderr)
      && setup.stdout.includes(`${path.join('dev', 'packages', 'fixture-git')}: cloning`) && fs.existsSync(path.join(gitPack, '.git')),
      setup.stdout + setup.stderr);
    write(prodCfg, gitConfig);
    const setupGit = run('setup');
    check('setup stages the normal Git pack', setupGit.status === 0 && fs.existsSync(path.join(gitPack, '.git')), setupGit.stderr);
    const good = run('refresh');
    check('refresh ignores a missing root outside the staging package tree', good.status === 0, good.stderr);
    const goodConfig = fs.readFileSync(stageCfg, 'utf8');
    const markerFile = path.join(L.stagingWs, MARKER);
    const goodMarker = fs.readFileSync(markerFile, 'utf8');

    write(prodCfg, mixedConfig);
    const refused = run('refresh');
    check('refresh reports the missing root and keeps the prior configuration and marker',
      refused.status === 1 && refused.stderr.includes(artifactRoot) && /old staging copy is kept/.test(refused.stderr)
      && fs.readFileSync(stageCfg, 'utf8') === goodConfig && fs.readFileSync(markerFile, 'utf8') === goodMarker
      && !fs.existsSync(L.stagingWs + '.new'), refused.stdout + refused.stderr);

    const absoluteArtifact = path.join(org, 'packages', 'fixture-artifact', 'modules').split(path.sep).join('/');
    write(prodCfg, gitConfig + `  - ${JSON.stringify(absoluteArtifact)}\n`);
    const absolute = run('refresh');
    check('refresh checks the staging destination of an absolute production pack root',
      absolute.status === 1 && absolute.stderr.includes(artifactRoot), absolute.stdout + absolute.stderr);
    const aliases = [
      ['dot-segment production root', absoluteArtifact.replace('/packages/', '/./packages/')],
      ['production root reached through parent segments', absoluteArtifact.replace('/packages/', '/packages/../../root-drift/packages/')],
      ...(process.platform === 'win32' ? [
        ['mixed-separator production root', absoluteArtifact.replace('/packages/', '\\packages/')],
        ['extended-length staging root', path.toNamespacedPath(artifactRoot)],
      ] : []),
    ];
    const devAlias = path.join(org, 'dev-pack-alias');
    fs.mkdirSync(path.dirname(artifactRoot), { recursive: true });
    fs.symlinkSync(path.dirname(artifactRoot), devAlias, process.platform === 'win32' ? 'junction' : 'dir');
    aliases.push(['linked staging package with a missing tail', path.join(devAlias, 'modules')]);
    const dangling = path.join(L.dev, 'packages', 'dangling-fixture');
    fs.symlinkSync(path.join(L.dev, 'packages', 'missing-target'), dangling, process.platform === 'win32' ? 'junction' : 'dir');
    aliases.push(['dangling link in the staging package tree', path.join(dangling, 'modules')]);
    const danglingAlias = path.join(org, 'dangling-package-alias');
    fs.symlinkSync(path.join(L.dev, 'packages', 'missing-target'), danglingAlias, process.platform === 'win32' ? 'junction' : 'dir');
    aliases.push(['dangling alias into the staging package tree', path.join(danglingAlias, 'modules')]);
    if (process.platform === 'win32') {
      const dirLink = path.join(org, 'dev-pack-dir-link');
      try {
        fs.symlinkSync(path.dirname(artifactRoot), dirLink, 'dir');
        aliases.push(['Windows directory symlink with a missing tail', path.join(dirLink, 'modules')]);
      } catch (e) {
        if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
        console.log('SKIP Windows directory symlink fixture (creation requires Developer Mode or permission)');
      }
    }
    for (const [label, root] of aliases) {
      write(prodCfg, gitConfig + `  - ${JSON.stringify(root)}\n`);
      const result = run('refresh');
      check(`refresh refuses a missing managed root via ${label}`,
        result.status === 1 && /unavailable staging moduleRoots/.test(result.stderr), result.stdout + result.stderr);
    }
    const recovery = L.stagingWs + '.old';
    const recoveryFile = path.join('content', 'fixture.md');
    fs.renameSync(L.stagingWs, recovery);
    write(prodCfg, mixedConfig);
    const failedRecovery = run('refresh');
    const recoveryKept = fs.existsSync(path.join(recovery, recoveryFile));
    check('refused refresh preserves the only staging recovery directory',
      failedRecovery.status === 1 && recoveryKept && !fs.existsSync(L.stagingWs)
      && fs.readFileSync(path.join(recovery, recoveryFile), 'utf8') === 'good copy\n', failedRecovery.stdout + failedRecovery.stderr);

    write(prodCfg, gitConfig + `  - ${JSON.stringify(aliases[0][1])}\n`);
    module(artifactRoot, 'fixture-artifact');
    const provisioned = run('refresh');
    const roots = (file) => yaml.parse(fs.readFileSync(file, 'utf8')).moduleRoots;
    const { tsImport } = createRequire(path.join(CORE, 'packages/job-config/package.json'))('tsx/esm/api');
    const { listModules } = await tsImport(pathToFileURL(path.join(CORE, 'packages/job-config/src/modules.ts')).href, import.meta.url);
    const discovered = listModules(roots(stageCfg).map((root) => path.resolve(L.stagingWs, root)), {
      workspaceRoot: L.stagingWs, coreRoot: L.devCore, coreVersion: '0.1.0',
    });
    check('refresh after provisioning discovers the separate artifact and Git pack',
      provisioned.status === 0 && discovered.modules.map((m) => m.name).sort().join() === 'fixture-artifact,fixture-git',
      provisioned.stderr);
    write(path.join(L.prodWs, recoveryFile), 'new copy\n');
    const refreshedAgain = run('refresh');
    check('a normal refresh can swap in a new copy beside the preserved recovery',
      refreshedAgain.status === 0 && fs.readFileSync(path.join(L.stagingWs, recoveryFile), 'utf8') === 'new copy\n'
      && recoveryKept && fs.readFileSync(path.join(recovery, recoveryFile), 'utf8') === 'good copy\n', refreshedAgain.stdout + refreshedAgain.stderr);
    const linkedRecovery = path.join(org, 'fixture-linked-recovery');
    if (recoveryKept) fs.renameSync(recovery, linkedRecovery);
    else write(path.join(linkedRecovery, recoveryFile), 'good copy\n');
    fs.symlinkSync(linkedRecovery, recovery, process.platform === 'win32' ? 'junction' : 'dir');
    const refreshByLink = run('refresh');
    check('refresh leaves a recovery link and its target alone',
      refreshByLink.status === 0 && fs.lstatSync(recovery, { throwIfNoEntry: false })?.isSymbolicLink()
      && fs.readFileSync(path.join(linkedRecovery, recoveryFile), 'utf8') === 'good copy\n', refreshByLink.stdout + refreshByLink.stderr);
    // The live-listener case starts with the ordinary, provisioned path so a
    // failed alias assertion above cannot interfere with the replacement test.
    const stageDoc = yaml.parseDocument(fs.readFileSync(stageCfg, 'utf8'));
    stageDoc.setIn(['moduleRoots', 2], artifactEntry);
    write(stageCfg, String(stageDoc));

    const packWorktree = path.join(TMP, 'staging-pack-worktree');
    git(gitPack, 'worktree', 'add', '-qb', 'fixture-worktree', packWorktree);
    const incompleteWorktree = path.join(TMP, 'staging-incomplete-worktree');
    git(gitPack, 'worktree', 'add', '-qb', 'fixture-incomplete', incompleteWorktree);
    git(incompleteWorktree, 'rm', '-qr', 'modules');
    const packAlias = path.join(packWorktree, 'other-pack');
    fs.symlinkSync(incompleteWorktree, packAlias, process.platform === 'win32' ? 'junction' : 'dir');
    const aliasedRoot = path.relative(L.stagingWs, path.join(packAlias, 'modules'));
    check('a missing module root reached through an alias belongs to the target checkout',
      moduleRootInside(aliasedRoot, L.stagingWs, incompleteWorktree));
    check('a link pointing out of the selected checkout cannot establish pack ownership',
      !moduleRootInside(aliasedRoot, L.stagingWs, packWorktree));
    fs.unlinkSync(packAlias);
    const next = path.join(L.devCore, 'apps/control-plane/node_modules/next/dist/bin/next');
    const stopSignal = path.join(org, 'stop-fixture');
    const startedSignal = path.join(org, 'started-fixture');
    write(next, `
      const fs = require('node:fs');
      if (fs.existsSync(${JSON.stringify(startedSignal)})) process.exit(9);
      fs.writeFileSync(${JSON.stringify(startedSignal)}, '');
      const server = require('node:net').createServer((socket) => socket.end());
      server.listen(Number(process.argv.at(-1)), '127.0.0.1', () => console.log('fixture listening'));
      setInterval(() => { if (fs.existsSync(${JSON.stringify(stopSignal)})) process.exit(0); }, 50);
      setTimeout(() => process.exit(0), 45_000).unref();
    `);
    const serving = spawn(process.execPath, args('start', '--pack', packWorktree), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const exited = new Promise((resolve) => serving.once('exit', resolve));
    const listening = () => new Promise((resolve) => {
      const socket = createConnection({ host: '127.0.0.1', port });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => resolve(false));
    });
    let output = '';
    serving.stderr.on('data', (data) => (output += data));
    try {
      const ready = await new Promise((resolve) => {
        const finish = (ok) => { clearTimeout(timer); resolve(ok); };
        const timer = setTimeout(() => finish(false), 10_000);
        serving.stdout.on('data', (data) => {
          output += data;
          if (output.includes('fixture listening')) finish(true);
        });
        serving.once('exit', () => finish(false));
      });
      const record = readServing(L.stagingWs);
      check('start serves the fixture with the selected Git pack worktree and the staged artifact',
        ready && record?.pid === serving.pid && roots(stageCfg).some((root) => samePath(path.resolve(L.stagingWs, root), path.join(packWorktree, 'modules')))
        && roots(stageCfg).some((root) => samePath(path.resolve(L.stagingWs, root), artifactRoot)), output);
      if (ready && record?.pid === serving.pid) {
        if (process.platform === 'win32') {
          const status = run('status');
          check('the serving fixture is eligible for staging replacement', status.status === 0 && /Staging dashboard: running/.test(status.stdout), status.stdout + status.stderr);
        }
        const before = fs.readFileSync(stageCfg, 'utf8');
        const incomplete = run('start', '--replace', '--pack', incompleteWorktree);
        check('replacement also checks a selected worktree of an already mapped Git pack',
          incomplete.status === 1 && /unavailable staging moduleRoots/.test(incomplete.stderr)
          && incomplete.stderr.includes(path.join(incompleteWorktree, 'modules')) && await listening()
          && readServing(L.stagingWs)?.childPid === record.childPid && fs.readFileSync(stageCfg, 'utf8') === before,
          incomplete.stdout + incomplete.stderr);
        const missingRoot = path.join(L.dev, 'packages', 'fixture-missing', 'modules');
        const config = before.replace('fixture-artifact', 'fixture-missing');
        write(stageCfg, config);
        const replacement = run('start', '--replace', '--pack', packWorktree);
        check('start --replace diagnoses the missing root and preserves the serving process and config',
          replacement.status === 1 && replacement.stderr.includes(missingRoot) && await listening()
          && serving.exitCode === null && readServing(L.stagingWs)?.childPid === record.childPid
          && fs.readFileSync(stageCfg, 'utf8') === config, replacement.stdout + replacement.stderr);
        write(stageCfg, config.replace('fixture-missing', 'fixture-artifact'));
        git(packWorktree, 'rm', '-qr', 'modules');
        const returned = moduleRootsFor(roots(stageCfg), L.stagingWs, [], path.join(L.dev, 'packages'));
        check('a missing worktree tail can map back to a provisioned Git clone',
          returned.changed && returned.roots.some((root) => samePath(path.resolve(L.stagingWs, root), path.join(gitPack, 'modules'))));
        git(gitPack, 'rm', '-qr', 'modules');
        const noRemap = run('start', '--replace');
        check('a vanished worktree module root with no valid remap leaves the serving process running',
          noRemap.status === 1 && /unavailable staging moduleRoots/.test(noRemap.stderr) && await listening()
          && readServing(L.stagingWs)?.childPid === record.childPid, noRemap.stdout + noRemap.stderr);
        git(gitPack, 'worktree', 'remove', '--force', packWorktree);
        const gone = run('start', '--replace');
        check('a vanished checkout in the current serving record still blocks replacement',
          gone.status === 1 && gone.stderr.includes(path.join(packWorktree, 'modules')) && await listening()
          && readServing(L.stagingWs)?.childPid === record.childPid, gone.stdout + gone.stderr);
      }
    } finally {
      write(stopSignal, '');
      await exited;
    }
  }

  // ---------- artifact packs: staging provisions a pack installed without git from an explicit source, or says how ----------
  {
    const org = path.join(TMP, 'artifact-staging');
    const L = layoutOf(path.join(org, 'dodd-core'), undefined, { org });
    const write = (file, text) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const build = (pack, { dist = true } = {}) => {
      write(path.join(pack, 'modules', 'fixture-artifact', 'dodd.module.yaml'), 'name: fixture-artifact\ndashboardProvider:\n  version: 1\n  entry: ../../dist/provider.cjs\n');
      if (dist) write(path.join(pack, 'dist', 'provider.cjs'), 'exports.version = 1;\n');
    };
    repo(L.prodCore, '0.1.0');
    repo(L.devCore, '0.1.0');
    fs.mkdirSync(path.join(L.devCore, 'node_modules'));
    write(path.join(L.prodWs, 'dodd.config.yaml'), 'moduleRoots:\n  - ../packages/fixture-artifact/modules\n');
    const prod = path.join(org, 'packages', 'fixture-artifact');
    build(prod);
    const dev = path.join(L.dev, 'packages', 'fixture-artifact');
    const setup = (...flags) => spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'staging.mjs'), 'setup', '--org', org, ...flags], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    const out = (r) => r.stdout + r.stderr;
    const leftovers = () => fs.readdirSync(path.dirname(dev)).filter((n) => n.includes('.provisioning-'));
    const prodBefore = fs.readFileSync(path.join(prod, 'dist', 'provider.cjs'), 'utf8');

    const bare = setup();
    check('setup without a source stops, names the pack and the ways to provide it, and creates nothing',
      bare.status === 1 && out(bare).includes("pack 'fixture-artifact'") && out(bare).includes(dev) && /--artifact fixture-artifact\b/.test(out(bare)) && /--artifact fixture-artifact=<folder>/.test(out(bare)) && !fs.existsSync(dev), out(bare));
    const unknown = setup('--artifact', 'fixture-other');
    check('an --artifact for a pack the workspace does not configure is refused', unknown.status === 1 && /no pack of that name/.test(out(unknown)) && !fs.existsSync(dev), out(unknown));
    check('an --artifact name must be one folder name', setup('--artifact', '../escape').status === 2);

    const fromProd = setup('--artifact', 'fixture-artifact');
    check('--artifact copies the installed prod folder into the staging package tree',
      fromProd.status === 0 && /copied from the installed prod folder/.test(fromProd.stdout)
      && fs.readFileSync(path.join(dev, 'dist', 'provider.cjs'), 'utf8') === prodBefore && fs.existsSync(path.join(dev, 'modules', 'fixture-artifact', 'dodd.module.yaml')) && leftovers().length === 0, out(fromProd));
    check('prod is only read', fs.readFileSync(path.join(prod, 'dist', 'provider.cjs'), 'utf8') === prodBefore && fs.existsSync(path.join(prod, 'modules')));
    const again = setup('--artifact', 'fixture-artifact');
    check('a pack already in staging is discovered and not replaced', again.status === 0 && /already there \(not replaced\)/.test(again.stdout), out(again));
    check('setup with the pack already there needs no flag', setup().status === 0);

    // An explicit folder, a source without the configured root, and a source holding a link.
    fs.rmSync(dev, { recursive: true, force: true });
    const unpacked = path.join(TMP, 'artifact-unpacked');
    build(unpacked);
    const explicit = setup('--artifact', `fixture-artifact=${unpacked}`);
    check('--artifact name=<folder> copies that folder', explicit.status === 0 && /copied from the folder you named/.test(explicit.stdout) && fs.existsSync(path.join(dev, 'dist', 'provider.cjs')), out(explicit));
    fs.rmSync(dev, { recursive: true, force: true });
    const empty = path.join(TMP, 'artifact-empty');
    fs.mkdirSync(empty, { recursive: true });
    const noRoot = setup('--artifact', `fixture-artifact=${empty}`);
    check('a source without the configured module root is refused and nothing is left', noRoot.status === 1 && /has no 'modules' folder/.test(out(noRoot)) && !fs.existsSync(dev) && leftovers().length === 0, out(noRoot));
    const linked = path.join(TMP, 'artifact-linked');
    build(linked);
    fs.symlinkSync(empty, path.join(linked, 'outside'), process.platform === 'win32' ? 'junction' : 'dir');
    const withLink = setup('--artifact', `fixture-artifact=${linked}`);
    check('a source holding a link is refused and nothing is left', withLink.status === 1 && /is a link/.test(out(withLink)) && !fs.existsSync(dev) && leftovers().length === 0, out(withLink));

    // A source clone with no build is found but incomplete.
    build(dev, { dist: false });
    const incomplete = setup();
    check('a pack whose provider file is missing is reported, with the fix', incomplete.status === 1 && /is incomplete: dist\/provider\.cjs is missing/.test(out(incomplete)) && /--artifact fixture-artifact=<folder>/.test(out(incomplete)), out(incomplete));
  }

  }
  if (want('3')) {
  // ---------- releases ----------
  const org = path.join(TMP, 'org');
  const ws = path.join(org, 'dodd');
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true });
  const core = path.join(org, 'dodd-core');
  const pack = path.join(org, 'packages', 'dodd-acme');
  repo(core, '0.1.0');
  repo(pack, '0.2.0');
  fs.mkdirSync(path.join(pack, 'modules'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'dodd.config.yaml'), 'moduleRoots:\n  - ../packages/dodd-acme/modules\n');
  const packs = packRepos(ws, yaml);
  // Real paths: the temp folder can come back as its 8.3 short name on one side.
  const real = (p) => fs.realpathSync.native(p).toLowerCase();
  check('packs come from moduleRoots: the git checkout around each one', packs.length === 1 && real(packs[0].dir) === real(pack), JSON.stringify(packs));
  let s = repoState(pack);
  check('a clean checkout at a release: its version, the tag, nothing newer', s.current === '0.2.0' && s.atTag === '0.2.0' && !s.newer.length && !s.dirty.length && s.branch === 'main');
  {
    // A file with another time and the same text: git reads it again and, unless told not to, notes that in its index.
    const index = () => fs.readFileSync(path.join(pack, '.git', 'index')).toString('hex');
    fs.utimesSync(path.join(pack, 'package.json'), 1_700_000_000, 1_700_000_000);
    const before = index();
    // The shell says the opposite, so that the look has to say it itself; also for somebody who has the variable set.
    const shell = process.env.GIT_OPTIONAL_LOCKS;
    process.env.GIT_OPTIONAL_LOCKS = '1';
    const looked = repoState(pack);
    check('a look at a checkout leaves its .git/index alone', !looked.dirty.length && index() === before);
    git(pack, 'status', '--porcelain');
    check('which a plain git status does not', index() !== before);
    if (shell === undefined) delete process.env.GIT_OPTIONAL_LOCKS;
    else process.env.GIT_OPTIONAL_LOCKS = shell;
  }
  // A newer release exists (made on another branch, as a release from the dev clone arrives by fetch).
  git(pack, 'switch', '-q', '-c', 'next');
  release(pack, '0.3.0');
  git(pack, 'switch', '-q', 'main');
  s = repoState(pack);
  check('a tag that is not on main is not a release (S-15)', !s.newer.length && s.rejected.map((t) => t.version).join() === '0.3.0' && /not on origin\/main/.test(s.rejected[0].reason), JSON.stringify(s.rejected));
  // fetchTags keeps origin's main in this private ref; the release merge is on it.
  git(pack, 'update-ref', MAIN_REF, 'next');
  s = repoState(pack);
  check('a newer release is seen from its tag', s.newer.join() === '0.3.0' && s.latest === '0.3.0');
  check('a clean main can fast-forward to it', upgradeProblems(s, '0.3.0').length === 0, upgradeProblems(s, '0.3.0').join('; '));
  fs.writeFileSync(path.join(pack, 'local.txt'), 'x');
  check('uncommitted changes block the upgrade', upgradeProblems(repoState(pack), '0.3.0').some((p) => /uncommitted/.test(p)));
  fs.rmSync(path.join(pack, 'local.txt'));
  fastForward(pack, '0.3.0');
  s = repoState(pack);
  check('after the fast-forward: at the new release, nothing newer', s.current === '0.3.0' && s.atTag === '0.3.0' && !s.newer.length);
  fs.writeFileSync(path.join(pack, 'feature.txt'), 'x');
  git(pack, 'add', '-A');
  git(pack, 'commit', '-q', '-m', 'a change straight on main');
  check('a commit on prod is not at a release tag (doctor flags it)', repoState(pack).atTag === null);

  // ---------- the release branch: what stage has that no release has yet ----------
  {
    // An origin with main and stage, a dev clone that merges PRs as GitHub does, and a
    // prod repo set up like a release folder's: a bare repo, origin with no fetch
    // refspec, so it fetches only what it is told (versions/<repo>.git).
    const origin = path.join(TMP, 'rb-origin.git');
    const dev = path.join(TMP, 'rb-dev');
    const prod = path.join(TMP, 'rb-prod.git');
    git(TMP, 'init', '-q', '--bare', '-b', 'main', origin);
    repo(dev, '0.2.0');
    git(dev, 'tag', '-d', 'v0.2.0');
    git(dev, 'tag', '-a', '-m', 'v0.2.0', 'v0.2.0');
    git(dev, 'remote', 'add', 'origin', origin);
    git(dev, 'push', '-q', 'origin', 'main', '--tags');
    git(dev, 'switch', '-q', '-c', 'stage');
    const pr = (n, branch, title) => {
      git(dev, 'switch', '-q', '-c', branch, 'stage');
      fs.writeFileSync(path.join(dev, `${branch.replace(/\W/g, '-')}.txt`), title);
      git(dev, 'add', '-A');
      git(dev, 'commit', '-q', '-m', title);
      git(dev, 'switch', '-q', 'stage');
      git(dev, 'merge', '-q', '--no-ff', '-m', `Merge pull request #${n} from o/${branch}`, '-m', title, branch);
    };
    pr(21, 'fix/a', 'Fix A: the first change');
    pr(22, 'feat/b', 'Add B');
    git(dev, 'push', '-q', 'origin', 'stage');
    // S-15: a v* tag on stage only (never merged into main) and one on a side branch.
    git(dev, 'tag', 'v0.0.9');
    git(dev, 'switch', '-q', '-c', 'side', 'v0.2.0');
    release(dev, '0.0.8');
    git(dev, 'switch', '-q', 'stage');
    git(dev, 'push', '-q', 'origin', 'v0.0.9', 'v0.0.8');
    const localOnly = path.join(TMP, 'release-local-only');
    repo(localOnly, '1.0.0');
    const localState = releaseTagState(localOnly);
    check('S-15: a repository without origin uses its local main', localState.tags.join() === '1.0.0' && localState.mainRef === 'refs/heads/main', JSON.stringify(localState));
    git(TMP, 'init', '-q', '--bare', prod);
    git(prod, 'config', 'remote.origin.url', origin);
    // fail closed: tags fetched, main not yet (an origin but no main ref): nothing is offered.
    git(prod, 'fetch', '-q', '--tags', 'origin');
    let ts = releaseTagState(prod);
    check('S-15: with an origin but no main fetched, no tag is a release and each says why', !ts.tags.length && ts.rejected.length === 3 && /not been fetched/.test(ts.rejected[0].reason), JSON.stringify(ts));
    git(prod, 'update-ref', 'refs/remotes/origin/main', 'v0.2.0');
    ts = releaseTagState(prod);
    check('S-15: tracking main is a fallback when no private main exists', ts.tags.join() === '0.2.0' && ts.mainRef === 'refs/remotes/origin/main', JSON.stringify(ts));
    git(prod, 'update-ref', '-d', 'refs/remotes/origin/main');
    check('the tag fetch still works in a tags-only repo', fetchTags(prod).ok && releaseTagState(prod).tags.join() === '0.2.0');
    ts = releaseTagState(prod);
    check('S-15: a tag on main is a release; tags on stage only or on a side branch are rejected', ts.tags.join() === '0.2.0' && ts.rejected.map((r) => r.version).join() === '0.0.8,0.0.9' && ts.mainRef === MAIN_REF, JSON.stringify(ts));
    git(prod, 'update-ref', 'refs/remotes/origin/main', 'v0.0.9');
    ts = releaseTagState(prod);
    check('S-15: stale tracking main cannot authorize a tag excluded by private main', ts.tags.join() === '0.2.0' && ts.rejected.some((t) => t.version === '0.0.9') && ts.mainRef === MAIN_REF, JSON.stringify(ts));
    git(prod, 'update-ref', MAIN_REF, 'v0.0.9');
    git(prod, 'update-ref', 'refs/remotes/origin/main', 'v0.2.0');
    ts = releaseTagState(prod);
    check('S-15: a newer private main authorizes its tag even if tracking main is old', ts.tags.includes('0.0.9') && ts.mainRef === MAIN_REF, JSON.stringify(ts));
    git(prod, 'update-ref', MAIN_REF, 'v0.2.0');
    git(prod, 'update-ref', '-d', 'refs/remotes/origin/main');
    git(prod, 'remote', 'set-url', 'origin', path.join(TMP, 'missing-origin.git'));
    check('S-15: a failed remote fetch is explicit, not a fallback to stale refs', !fetchTags(prod).ok);
    git(prod, 'remote', 'set-url', 'origin', origin);
    check('S-15: repoState drops them from newer and keeps them in rejected', repoState(prod).newer.length === 0 && repoState(prod).latest === '0.2.0' && repoState(prod).rejected.length === 2);
    let b = fetchReleaseBranch(prod);
    check('the release branch is stage, fetched into a private ref', b.ok && b.branch === 'stage' && b.ref === 'refs/dodd/release-check/stage', JSON.stringify(b));
    check('the release folder gains no origin/* branch', git(prod, 'for-each-ref', 'refs/remotes', 'refs/heads') === '');
    let u = unreleasedChanges(prod, { ref: b.ref, branch: b.branch, latest: '0.2.0' });
    check(
      'merged PRs since the newest release: each once, newest first, titled from the merge body',
      u.count === 2 && u.changes.map((c) => `#${c.pr} ${c.title}`).join('|') === '#22 Add B|#21 Fix A: the first change' && u.base === '0.2.0' && u.prepared === null,
      JSON.stringify(u),
    );
    // A direct commit on stage counts by its subject; --prepare's Release commit is not a change.
    fs.writeFileSync(path.join(dev, 'direct.txt'), 'x');
    git(dev, 'add', '-A');
    git(dev, 'commit', '-q', '-m', 'Docs straight on stage');
    fs.writeFileSync(path.join(dev, 'package.json'), JSON.stringify({ name: 'rb-dev', version: '0.3.0' }));
    git(dev, 'commit', '-q', '-am', 'Release 0.3.0');
    git(dev, 'push', '-q', 'origin', 'stage');
    b = fetchReleaseBranch(prod);
    u = unreleasedChanges(prod, { ref: b.ref, branch: b.branch, latest: '0.2.0' });
    check('a prepared release: its version, and the Release commit is not a change', u.prepared === '0.3.0' && u.count === 3 && u.changes[0].pr === null && u.changes[0].title === 'Docs straight on stage', JSON.stringify(u));
    check('a limit keeps the list short and the count whole', unreleasedChanges(prod, { ref: b.ref, branch: b.branch, latest: '0.2.0', limit: 1 }).changes.length === 1);
    // --finish: the release PR merges into main, main is tagged, stage fast-forwards to it.
    git(dev, 'switch', '-q', 'main');
    git(dev, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #23 from o/stage', '-m', 'Release 0.3.0', 'stage');
    git(dev, 'tag', '-a', '-m', 'v0.3.0', 'v0.3.0');
    git(dev, 'switch', '-q', 'stage');
    git(dev, 'merge', '-q', '--ff-only', 'main');
    git(dev, 'push', '-q', 'origin', 'main', 'stage', '--tags');
    fetchTags(prod);
    b = fetchReleaseBranch(prod);
    u = unreleasedChanges(prod, { ref: b.ref, branch: b.branch, latest: releaseTagState(prod).tags.at(-1) });
    check('after the release: nothing waiting, nothing prepared', u.base === '0.3.0' && u.count === 0 && u.prepared === null, JSON.stringify(u));
    check('a missing ref reads as null', unreleasedChanges(prod, { ref: 'refs/dodd/release-check/nope', branch: 'nope', latest: '0.3.0' }) === null);
    // Stage moved during a release: a PR lands after "Release 0.4.0", main takes the
    // Release commit, and --finish has main merged back into stage. Only the PR waits.
    fs.writeFileSync(path.join(dev, 'package.json'), JSON.stringify({ name: 'rb-dev', version: '0.4.0' }));
    git(dev, 'commit', '-q', '-am', 'Release 0.4.0');
    const rel = git(dev, 'rev-parse', 'HEAD');
    pr(25, 'fix/late', 'A late fix');
    git(dev, 'switch', '-q', 'main');
    git(dev, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #24 from o/stage', '-m', 'Release 0.4.0', rel);
    git(dev, 'tag', '-a', '-m', 'v0.4.0', 'v0.4.0');
    git(dev, 'switch', '-q', 'stage');
    git(dev, 'merge', '-q', '--no-ff', '-m', "Merge branch 'main' into stage", 'main');
    git(dev, 'push', '-q', 'origin', 'main', 'stage', '--tags');
    fetchTags(prod);
    b = fetchReleaseBranch(prod);
    u = unreleasedChanges(prod, { ref: b.ref, branch: b.branch, latest: releaseTagState(prod).tags.at(-1) });
    check('main merged back into stage is no change; the late PR is', u.base === '0.4.0' && u.count === 1 && u.changes[0].pr === 25 && u.prepared === null, JSON.stringify(u));

    // A repo with no stage branch falls back to the remote's default branch.
    const plain = path.join(TMP, 'rb-plain.git');
    git(TMP, 'clone', '-q', '--bare', origin, plain);
    git(plain, 'branch', '-D', 'stage');
    const prod2 = path.join(TMP, 'rb-prod2.git');
    git(TMP, 'init', '-q', '--bare', prod2);
    git(prod2, 'config', 'remote.origin.url', plain);
    b = fetchReleaseBranch(prod2);
    check('no stage branch: the default branch (main)', b.ok && b.branch === 'main', JSON.stringify(b));
    // A remote that cannot be reached: the branch fetch reports it, the tags keep their own result.
    const gone = path.join(TMP, 'rb-gone.git');
    git(TMP, 'init', '-q', '--bare', gone);
    git(gone, 'config', 'remote.origin.url', path.join(TMP, 'no-such-origin.git'));
    b = fetchReleaseBranch(gone);
    check('an unreachable remote: an error, not a throw', !b.ok && typeof b.error === 'string' && b.error.length > 0, JSON.stringify(b));
    const lone = path.join(TMP, 'rb-lone.git');
    git(TMP, 'init', '-q', '--bare', lone);
    check('no origin at all: said so', fetchReleaseBranch(lone).error === 'no origin remote');

    // The compare page: GitHub only, an SSH host alias is github.com, credentials never copied.
    const urls = path.join(TMP, 'rb-urls.git');
    git(TMP, 'init', '-q', '--bare', urls);
    const at = (url) => (git(urls, 'config', 'remote.origin.url', url), compareUrl(urls, '0.27.0', 'stage'));
    check('an SSH host alias for github.com', at('git@github-someone:org/repo.git') === 'https://github.com/org/repo/compare/v0.27.0...stage', at('git@github-someone:org/repo.git'));
    const withCreds = at('https://user:pw@github-mirror/org/repo.git');
    check('https with credentials: none in the link', withCreds === 'https://github.com/org/repo/compare/v0.27.0...stage' && !withCreds.includes('pw'), withCreds);
    check('ssh:// with a port', at('ssh://git@github.com:22/org/repo.git') === 'https://github.com/org/repo/compare/v0.27.0...stage', at('ssh://git@github.com:22/org/repo.git'));
    check('another host: no link', at('https://gitlab.com/org/repo.git') === null);
    check('no release yet: the branch history', (git(urls, 'config', 'remote.origin.url', 'https://github.com/org/repo'), compareUrl(urls, null, 'stage')) === 'https://github.com/org/repo/commits/stage');
  }

  // ---------- upgrade steps per release, read at the target tag ----------
  {
    const rp = path.join(TMP, 'steps-pack');
    repo(rp, '1.0.0');
    const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(rp, f)), { recursive: true }); fs.writeFileSync(path.join(rp, f), t); };
    write('CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n## 1.1.0 (2026-01-02)\n\n- b\n\n### Upgrade notes\n\n- Old-style note.\n\n## 1.0.0 (2026-01-01)\n');
    git(rp, 'add', '-A');
    release(rp, '1.1.0');
    write('CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n## 1.3.0 (2026-01-04)\n\n- d\n\n### Upgrade notes\n\nSee the file.\n\n## 1.2.0 (2026-01-03)\n\n- c\n\n### Upgrade notes\n\nNone.\n\n## 1.1.0 (2026-01-02)\n\n- b\n\n### Upgrade notes\n\n- Old-style note.\n\n## 1.0.0 (2026-01-01)\n');
    write('changelog/1.2.0.md', '# p 1.2.0 (2026-01-03)\n\n## Upgrade steps\n\nNone.\n');
    write('changelog/1.3.0.md', '# p 1.3.0 (2026-01-04)\n\n## What changed\n\n- d\n\n## Upgrade steps\n\n- **After:** restart the dashboard.\n');
    git(rp, 'add', '-A');
    release(rp, '1.3.0');
    const notes = upgradeNotesBetween(rp, '1.0.0', '1.3.0', { name: 'steps-pack' });
    check('upgradeNotesBetween: the file\'s steps at the target tag, else the CHANGELOG block; None. left out; "<name> <version>" labels',
      notes.map((n) => n.label).join() === 'steps-pack 1.3.0,steps-pack 1.1.0' && notes[0].notes === '- **After:** restart the dashboard.' && notes[0].source === 'changelog/1.3.0.md' && notes[1].notes === '- Old-style note.', notes);
    check('upgradeNotesBetween: only the versions after the installed one', upgradeNotesBetween(rp, '1.1.0', '1.3.0', { name: 'p' }).map((n) => n.label).join() === 'p 1.3.0');
  }

  // ---------- the updater's preflight ----------
  const pre = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'update.mjs'), '--check', '--ws', ws, '--core', core, '--port', '1'], { encoding: 'utf8' });
  let preJson = null;
  try {
    preJson = JSON.parse(pre.stdout);
  } catch {
    /* reported below */
  }
  check('update.mjs --check answers with a plan and a blocker list, and creates no update state', preJson && 'plan' in preJson && Array.isArray(preJson.blockers) && !fs.existsSync(path.join(ws, '.dodd', 'updates')), pre.stdout.slice(0, 200) + pre.stderr.slice(0, 200));

  // An open Claude session's Dodd MCP server holds the core: named as such, and the only blocker.
  if (process.platform === 'win32') {
    const server = path.join(core, 'services', 'mcp', 'bin', 'dodd-mcp.mjs');
    fs.mkdirSync(path.dirname(server), { recursive: true });
    fs.writeFileSync(server, 'setInterval(() => {}, 1000);\n');
    const child = spawn(process.execPath, [server], { stdio: 'ignore' });
    try {
      await new Promise((r) => setTimeout(r, 500));
      const held = JSON.parse(spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'update.mjs'), '--check', '--ws', ws, '--core', core, '--port', '1'], { encoding: 'utf8' }).stdout);
      check('a Dodd MCP server is reported as one, and as the only blocker (mcpOnly)', held.mcpServers?.includes(child.pid) && held.mcpOnly === true && held.blockers.some((b) => b.startsWith('Dodd MCP server')), JSON.stringify(held).slice(0, 300));
      check('--check stops nothing, even with --stop-mcp', (spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'update.mjs'), '--check', '--stop-mcp', '--ws', ws, '--core', core, '--port', '1']), child.exitCode === null && !child.killed));
    } finally {
      child.kill();
    }
  }

  // ---------- what holds the checkouts: the dashboard's launcher, and short agent-hook jobs ----------
  if (process.platform === 'win32') {
    // PowerShell takes typographic quotes for an apostrophe: names with them must reach it as text.
    const hCore = path.join(TMP, 'holder core\u2019s');
    const hWs = path.join(TMP, 'holder ws \u201a\u0442\u2018');
    fs.mkdirSync(path.join(hWs, 'content'), { recursive: true });
    const stand = (file, lines) => {
      const at = path.join(hCore, file);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, lines.join('\n'));
      return at;
    };
    const updater = path.join(CORE, 'ops', 'scripts', 'update.mjs');
    const checkArgs = (port) => [updater, '--check', '--restart-only', '--ws', hWs, '--core', hCore, '--port', String(port)];
    const service = stand('service.mjs', ['setInterval(() => {}, 1000);']);
    // The dashboard listens on a free port and, like the Update now route, runs --check as its own child.
    const dashboard = stand('dashboard.mjs', [
      "import net from 'node:net'; import { execFile } from 'node:child_process';",
      'const server = net.createServer((s) => s.destroy());',
      "server.listen(0, '127.0.0.1', () => {",
      "  const args = process.argv.slice(2).map((a) => (a === 'PORT' ? String(server.address().port) : a));",
      "  execFile(process.execPath, args, { encoding: 'utf8' }, (e, out) => { process.stdout.write(out); server.close(); });",
      '});',
    ]);
    // A pack's launcher: its own service beside the dashboard.
    const launcher = stand('launcher.mjs', [
      "import { spawn } from 'node:child_process';",
      `const service = spawn(process.execPath, [${JSON.stringify(service)}], { stdio: 'ignore' });`,
      `const dashboard = spawn(process.execPath, [${JSON.stringify(dashboard)}, ...process.argv.slice(2)], { stdio: ['ignore', 'pipe', 'inherit'] });`,
      "let out = ''; dashboard.stdout.on('data', (d) => { out += d; });",
      "dashboard.on('close', () => { service.kill(); process.stdout.write(JSON.stringify({ sibling: service.pid, check: JSON.parse(out) })); });",
    ]);
    const running = [];
    const start = (args, env = {}) => {
      const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...env } });
      running.push(child);
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      child.done = new Promise((r) => child.on('close', (code) => r({ code, out })));
      return child;
    };
    const json = async (child) => { const { out } = await child.done; try { return JSON.parse(out); } catch { return { raw: out.slice(0, 300) }; } };
    const names = (result, pid) => result?.blockers?.some((b) => b.includes(`(pid ${pid})`));
    try {
      // This process (node, naming neither folder) starts both the launcher and another program, as an agent would.
      const outside = start([service]);
      const seen = await json(start([launcher, ...checkArgs('PORT')]));
      check("Update now's own check: a service the launcher runs beside the dashboard does not block", seen.check && !names(seen.check, seen.sibling), JSON.stringify(seen).slice(0, 300));
      check('…the same service outside the launcher blocks, also when one node process started both', names(seen.check, outside.pid) && seen.check.blockers.length === 1 && !seen.check.waited, JSON.stringify(seen).slice(0, 300));

      // Hook jobs: the Stop-hook script waiting on `wt hook-stop`, ended after some seconds.
      // The job runs a helper from the core, as tsx does with esbuild; the helper ends with it.
      const helper = stand('node_modules/helper.mjs', ["process.stdin.resume(); process.stdin.on('end', () => process.exit()); process.stdin.on('error', () => process.exit());"]);
      const job = stand('ops/scripts/wt.mjs', [
        "import { spawn } from 'node:child_process';",
        `spawn(process.execPath, [${JSON.stringify(helper)}], { stdio: ['pipe', 'ignore', 'ignore'] });`,
        'setTimeout(() => process.exit(), Number(process.argv[3]));',
      ]);
      const hook = stand('plugins/dodd/hooks/codex-hook.mjs', [
        "import { spawnSync } from 'node:child_process';",
        `spawnSync(process.execPath, [${JSON.stringify(job)}, 'hook-stop', process.argv[3]]);`,
      ]);
      const mixed = start([hook, 'verify', '8000']);
      await new Promise((r) => setTimeout(r, 500));
      const both = await json(start(checkArgs(1)));
      check('a hook job beside another program refuses at once', names(both, mixed.pid) && names(both, outside.pid) && !both.waited, JSON.stringify(both).slice(0, 300));
      outside.kill();
      await mixed.done;

      const ending = start([hook, 'verify', '8000']);
      await new Promise((r) => setTimeout(r, 500));
      const ended = await json(start(checkArgs(1)));
      check('a hook job that ends is waited for, and the output says so', ended.blockers?.length === 0 && /^waited \d+ s for agent hook jobs$/.test(ended.waited ?? '') && ending.exitCode === 0, JSON.stringify(ended).slice(0, 300));

      const stuck = start([job, 'hook-verify', '60000']);
      await new Promise((r) => setTimeout(r, 500));
      const refused = await start(checkArgs(1).filter((a) => a !== '--check'), { DODD_UPDATE_HOOK_WAIT_MS: '3000' }).done;
      check('a hook job that does not end refuses after the wait, and nothing is stopped', refused.code === 3 && /This update waited \d+ s for agent hook jobs\./.test(refused.out) && refused.out.includes(`(pid ${stuck.pid})`) && stuck.exitCode === null, `${refused.code} ${refused.out.slice(0, 300)}`);
    } finally {
      for (const child of running) child.kill();
    }
  }

  // ---------- independent CLI completion receipts ----------
  {
    const receiptCore = path.join(TMP, 'receipt-core');
    const receiptWs = path.join(TMP, 'receipt-workspace');
    repo(receiptCore, '1.0.0');
    git(receiptCore, 'remote', 'add', 'origin', receiptCore); // local-only fetch
    const scripts = path.join(receiptCore, 'ops', 'scripts');
    fs.mkdirSync(scripts, { recursive: true });
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'upgrade.mjs'), path.join(scripts, 'upgrade.mjs'));
    fs.cpSync(path.join(CORE, 'ops', 'scripts', 'lib'), path.join(scripts, 'lib'), { recursive: true });
    copyBridgeEnv(receiptCore);
    const jobConfig = path.join(receiptCore, 'packages', 'job-config');
    fs.mkdirSync(jobConfig, { recursive: true });
    fs.writeFileSync(path.join(jobConfig, 'package.json'), '{}');
    fs.symlinkSync(path.join(CORE, 'packages', 'job-config', 'node_modules'), path.join(jobConfig, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    fs.mkdirSync(path.join(receiptWs, 'content'), { recursive: true });
    const state = path.join(receiptWs, '.dodd');
    const statusFile = path.join(state, 'updates', 'status.json');
    const blocked = { state: 'blocked', at: '2020-01-01T00:00:00.000Z', blockers: ['fixture holder'] };
    writeReceiptAtomic(statusFile, blocked);
    const invoke = (...args) => spawnSync(process.execPath, [path.join(scripts, 'upgrade.mjs'), '--ws', receiptWs, ...args], { encoding: 'utf8' });
    const cliFile = path.join(state, 'updates', 'cli-status.json');
    const history = () => fs.existsSync(path.join(state, 'upgrades')) ? fs.readdirSync(path.join(state, 'upgrades')).filter((n) => n.endsWith('.json')) : [];
    const noOp = invoke('--yes');
    const receipt = fs.existsSync(cliFile) ? JSON.parse(fs.readFileSync(cliFile, 'utf8')) : null;
    const installed = [installedRevision(receiptCore)];
    check('a real CLI no-op writes its own successful receipt and log', noOp.status === 0 && receipt?.state === 'up-to-date' && receipt.before[0].revision === installed[0].revision && receipt.after[0].version === '1.0.0' && fs.existsSync(receipt.log), noOp.stderr.slice(0, 300));
    check('later independent CLI success demotes the old blocked attempt without replacing it', cliSupersedesUpdate(blocked, receipt, installed) && JSON.parse(fs.readFileSync(statusFile, 'utf8')).state === 'blocked');
    check('a receipt for different installed code cannot hide a failure', !cliSupersedesUpdate(blocked, receipt, [{ ...installed[0], revision: 'another-revision' }]));
    // A reader started through the core's junction (prod's <org>/dodd-core) names the
    // folder by the link, while the receipt records the real path.
    const coreLink = path.join(TMP, 'receipt-core-link');
    fs.symlinkSync(receiptCore, coreLink, process.platform === 'win32' ? 'junction' : 'dir');
    check('a reader naming the core through a junction still matches the receipt', cliSupersedesUpdate(blocked, receipt, [{ ...installed[0], dir: coreLink }]));
    const outcome = updateOutcome(state, installed);
    check('updateOutcome reads both status files and gives the same superseded flags', outcome.update?.state === 'blocked' && outcome.cli?.state === 'up-to-date' && outcome.updateSuperseded === true && outcome.cliSuperseded === false);
    // update-status.mjs (what the health widget runs) gives the same answer, read-only.
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'update-status.mjs'), path.join(scripts, 'update-status.mjs'));
    const statusBefore = fs.readFileSync(statusFile, 'utf8') + fs.readFileSync(cliFile, 'utf8');
    const asked = spawnSync(process.execPath, [path.join(scripts, 'update-status.mjs'), '--ws', receiptWs, '--json'], { encoding: 'utf8' });
    const told = asked.status === 0 ? JSON.parse(asked.stdout) : null;
    check('update-status.mjs reports the superseded update and changes nothing', told?.update?.superseded === true && told.cli?.state === 'up-to-date' && told.installed[0].revision === installed[0].revision && fs.readFileSync(statusFile, 'utf8') + fs.readFileSync(cliFile, 'utf8') === statusBefore, asked.stderr.slice(0, 300));
    const beforeCheck = fs.readFileSync(cliFile, 'utf8');
    const historyCount = history().length;
    const checked = invoke('--check', '--json');
    fs.writeFileSync(path.join(receiptWs, 'dodd.config.yaml'), 'instance:\r\n  kind: work\r\n  name: home-pc\r\n');
    const named = invoke('--check').stdout;
    fs.rmSync(path.join(receiptWs, 'dodd.config.yaml'));
    check('upgrade.mjs --check names the instance of a config with Windows line endings', named.includes('(instance home-pc)'), named.slice(0, 300));
    check('CLI --check remains receipt-read-only', checked.status === 0 && JSON.parse(checked.stdout).upToDate === true && fs.readFileSync(cliFile, 'utf8') === beforeCheck && history().length === historyCount, checked.stderr.slice(0, 200));
    // The Node floor: a Node below 24 warns on stderr (--json stays clean) and the upgrade goes on.
    const asOld = path.join(TMP, 'as-node-22.mjs');
    fs.writeFileSync(asOld, "Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '22.14.0' } });\n");
    const oldNode = spawnSync(process.execPath, ['--import', pathToFileURL(asOld).href, path.join(scripts, 'upgrade.mjs'), '--ws', receiptWs, '--check', '--json'], { encoding: 'utf8' });
    check('upgrade.mjs on Node 22 warns on stderr, keeps --json clean and does not stop', oldNode.status === 0 && /upgrade: warning: Node 22\.14\.0: Dodd targets Node 24 or newer/.test(oldNode.stderr) && JSON.parse(oldNode.stdout).upToDate === true, oldNode.stderr.slice(0, 200));
    check('upgrade.mjs on this Node (24 or newer) prints no Node warning', !/warning: Node/.test(checked.stderr), checked.stderr.slice(0, 200));
    const bad = invoke('--to', '9.9.9', '--yes');
    const failed = JSON.parse(fs.readFileSync(cliFile, 'utf8'));
    check('a real CLI failure keeps history and cannot supersede a blocked updater', bad.status !== 0 && failed.state === 'failed' && /no release/.test(failed.error) && history().length === historyCount + 1 && !cliSupersedesUpdate(blocked, failed, installed));
    check('a later completed updater makes an older CLI failure historical too', updateSupersedesCliFailure({ state: 'updated', at: new Date(Date.now() + 5000).toISOString() }, failed) && !updateSupersedesCliFailure(blocked, failed));
    // A made-up key in what upgrade.mjs says: hidden on the terminal, in the receipt and in its log.
    const madeUp = ['gh', 'p_', 'aB3dE6gH9kLm4TqW'.repeat(3).slice(0, 36)].join('');
    const secretive = invoke('--to', madeUp, '--yes');
    const hiding = JSON.parse(fs.readFileSync(cliFile, 'utf8'));
    check('upgrade.mjs hides a key in its error, its receipt and its log', secretive.status !== 0 && [secretive.stderr, hiding.error, fs.readFileSync(hiding.log, 'utf8')].every((t) => t.includes('<redacted>') && !t.includes(madeUp)), hiding.error?.replaceAll(madeUp, '<the key>'));
    const nested = recordCliUpgrade(state, { state: 'updated', startedAt: receipt.startedAt, at: new Date(Date.now() + 1000).toISOString(), parentAttempt: 'outer-attempt', before: installed, after: installed }, 'fixture nested upgrade');
    check('nested CLI success never hides its outer restart failure or in-progress attempt', !cliSupersedesUpdate({ state: 'failed', at: blocked.at }, nested, installed) && !cliSupersedesUpdate({ state: 'starting', at: blocked.at }, receipt, installed));

    if (process.platform === 'win32') {
      // The actual copied updater runs from outside the checkout. Its temporary
      // stop script is a no-op; missing start.bat deterministically fails restart.
      const stop = path.join(receiptCore, 'apps', 'control-plane', 'stop-running.ps1');
      fs.mkdirSync(path.dirname(stop), { recursive: true });
      fs.writeFileSync(stop, 'param([int]$Port)\nWrite-Output "fixture: nothing stopped"\n');
      fs.writeFileSync(path.join(scripts, 'upgrade.mjs'), [
        "import fs from 'node:fs'; import path from 'node:path';",
        "import { recordCliUpgrade, installedRevision } from './lib/update-receipts.mjs';",
        "const args = process.argv.slice(2); const opt = (key) => args[args.indexOf(key) + 1];",
        "if (args.includes('--check')) console.log(JSON.stringify({ core: { current: '1.0.0', target: '2.0.0' }, packs: [], upToDate: false }));",
        "else if (args.includes('prepare')) console.log(JSON.stringify({ txn: 'fixture-txn' }));",
        "else if (args.includes('commit')) { const after = [installedRevision(process.cwd())]; recordCliUpgrade(path.join(opt('--ws'), '.dodd'), { state: 'updated', at: new Date().toISOString(), startedAt: new Date().toISOString(), parentAttempt: opt('--update-attempt'), before: after, after }, 'fixture upgrade succeeded'); }",
      ].join('\n'));
      const copiedUpdater = path.join(TMP, 'standalone-updater.mjs');
      fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'update.mjs'), copiedUpdater);
      const outer = spawnSync(process.execPath, [copiedUpdater, '--ws', receiptWs, '--core', receiptCore, '--port', '1'], { encoding: 'utf8' });
      const final = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
      const inner = JSON.parse(fs.readFileSync(cliFile, 'utf8'));
      // V4: the new release did not start, so the transaction rolled back and the previous release did not start either.
      check('copied updater retains restart failure after nested CLI success', outer.status === 1 && final.state === 'failed' && final.upgradeState === 'rolled-back' && /did not start.*previous release did not start either/.test(final.error) && inner.state === 'updated' && inner.parentAttempt === final.attempt && !cliSupersedesUpdate(final, inner, installed), outer.stderr.slice(0, 300));
      const retained = fs.readdirSync(path.join(state, 'updates', 'history')).filter((n) => n.endsWith('.json'));
      check('updater status transitions are retained as complete atomic history files', retained.length >= 4 && retained.every((n) => JSON.parse(fs.readFileSync(path.join(state, 'updates', 'history', n), 'utf8')).attempt === final.attempt) && !fs.readdirSync(path.join(state, 'updates')).some((n) => n.endsWith('.tmp')));

      // A failed upgrade shows its "Upgrade problem:" line, never a Node warning that came last.
      const failingUpgrade = (lines) => fs.writeFileSync(path.join(scripts, 'upgrade.mjs'), [
        "const args = process.argv.slice(2);",
        "if (args.includes('--check')) { console.log(JSON.stringify({ core: { current: '1.0.0', target: '2.0.0' }, packs: [], upToDate: false })); process.exit(0); }",
        "if (args.includes('prepare')) { console.log(JSON.stringify({ txn: 'fixture-txn' })); process.exit(0); }",
        "if (!args.includes('commit')) process.exit(0);",
        ...lines,
        "console.error('(node:1) [DEP0176] DeprecationWarning: fs.R_OK is deprecated, use fs.constants.R_OK instead');",
        "console.error('(Use `node --trace-deprecation ...` to show where the warning was created)');",
        "process.exit(1);",
      ].join('\n'));
      failingUpgrade(["console.log('Migrating the workspace x:');", "console.log('Upgrade problem: doctor exited 1 (failed: some check)');"]);
      spawnSync(process.execPath, [copiedUpdater, '--ws', receiptWs, '--core', receiptCore, '--port', '1'], { encoding: 'utf8' });
      const named = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
      check('a failed upgrade reports its "Upgrade problem:" line, not the Node warning after it', /^doctor exited 1 \(failed: some check\)/.test(named.error) && !/DeprecationWarning/.test(named.error), named.error);
      failingUpgrade(["console.log('Migrating the workspace x:');", "console.log('step one broke');", "console.log('step two broke');", "console.error('[dodd] not handed to git, which failed, because nothing names them: STRAY_API_TOKEN');"]);
      spawnSync(process.execPath, [copiedUpdater, '--ws', receiptWs, '--core', receiptCore, '--port', '1'], { encoding: 'utf8' });
      const plain = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
      check('without that line, the error is the last two lines that are neither Node warnings nor notes about kept back names', /^step one broke step two broke/.test(plain.error) && !/DeprecationWarning|STRAY_API_TOKEN/.test(plain.error), plain.error);

      // A commit phase that died leaves its journal unfinished: Update now recovers it with the dashboard
      // stopped, and starts nothing when recovery does not finish (contract 4.6).
      const journalFile = path.join(state, 'updates', 'txn', 'fixture-txn', 'journal.json');
      const deadCommit = (recoverFinishes) => fs.writeFileSync(path.join(scripts, 'upgrade.mjs'), [
        "import fs from 'node:fs'; import path from 'node:path';",
        "const args = process.argv.slice(2);",
        `const journal = ${JSON.stringify(journalFile)};`,
        "if (args.includes('--check')) { console.log(JSON.stringify({ core: { current: '1.0.0', target: '2.0.0' }, packs: [], upToDate: false })); process.exit(0); }",
        "if (args.includes('prepare')) { fs.mkdirSync(path.dirname(journal), { recursive: true }); fs.writeFileSync(journal, JSON.stringify({ state: 'prepared' })); console.log(JSON.stringify({ txn: 'fixture-txn' })); process.exit(0); }",
        "if (args.includes('commit')) { fs.writeFileSync(journal, JSON.stringify({ state: 'switching' })); process.exit(70); }",
        recoverFinishes ? "if (args.includes('--recover')) { fs.writeFileSync(journal, JSON.stringify({ state: 'rolled-back' })); console.log('Transaction fixture-txn: rolled-back.'); }"
          : "if (args.includes('--recover')) { console.error('upgrade: link-not-link: fixture refusal'); process.exit(2); }",
      ].join('\n'));
      const attemptHistory = (attempt) => fs.readdirSync(path.join(state, 'updates', 'history')).map((n) => JSON.parse(fs.readFileSync(path.join(state, 'updates', 'history', n), 'utf8'))).filter((h) => h.attempt === attempt).map((h) => h.state);
      deadCommit(true);
      spawnSync(process.execPath, [copiedUpdater, '--ws', receiptWs, '--core', receiptCore, '--port', '1'], { encoding: 'utf8' });
      const recovered = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
      check('a dead commit is recovered with the dashboard stopped before anything starts',
        attemptHistory(recovered.attempt).includes('rolling-back') && recovered.upgradeState === 'rolled-back' && /recovering it with the dashboard stopped/.test(fs.readFileSync(recovered.log, 'utf8')), JSON.stringify(recovered));
      fs.rmSync(journalFile, { force: true });
      deadCommit(false);
      spawnSync(process.execPath, [copiedUpdater, '--ws', receiptWs, '--core', receiptCore, '--port', '1'], { encoding: 'utf8' });
      const stuck = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
      check('when recovery does not finish, nothing starts and the status names the recover command',
        stuck.state === 'failed' && /was not started\. Run: node ".*upgrade\.mjs" --recover --ws ".*" --yes/.test(stuck.error) && !attemptHistory(stuck.attempt).includes('starting'), JSON.stringify(stuck));
      fs.rmSync(path.dirname(path.dirname(journalFile)), { recursive: true, force: true });
    }
    // The reason that "dodd update" gives for a failed commit, on every system: a stand-in stops nothing, and a missing start file ends the restart.
    {
      const stopper = path.join(receiptCore, 'apps', 'control-plane', 'stop-running.mjs');
      fs.mkdirSync(path.dirname(stopper), { recursive: true });
      fs.writeFileSync(stopper, '');
      const updater = path.join(TMP, 'updater-reasons.mjs');
      fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'update.mjs'), updater);
      const reasonFor = (...said) => {
        fs.writeFileSync(path.join(scripts, 'upgrade.mjs'), [
          'const args = process.argv.slice(2);',
          "if (args.includes('--check')) { console.log(JSON.stringify({ core: { current: '1.0.0', target: '2.0.0' }, packs: [], upToDate: false })); process.exit(0); }",
          "if (args.includes('prepare')) { console.log(JSON.stringify({ txn: 'fixture-txn' })); process.exit(0); }",
          "if (!args.includes('commit')) process.exit(0);",
          ...said.map((line) => `console.error(${JSON.stringify(line)});`),
          'process.exit(1);',
        ].join('\n'));
        spawnSync(process.execPath, [updater, '--ws', receiptWs, '--core', receiptCore, '--port', '1'], { encoding: 'utf8' });
        return String(JSON.parse(fs.readFileSync(statusFile, 'utf8')).error);
      };
      const kept = '[dodd] not handed to git, which failed, because nothing names them: STRAY_API_TOKEN';
      const handed = '[dodd] handed to git although nothing was found that names them, because x: STRAY_API_TOKEN';
      let reason = reasonFor('step one broke', 'step two broke', kept, handed);
      check('the reason of a failed commit skips the notes about names', reason.startsWith('step one broke step two broke') && !reason.includes('STRAY_API_TOKEN'), reason);
      reason = reasonFor('step one broke', '[dodd] the disk is full', kept);
      check('another line that begins with "[dodd] " stays in the reason', reason.startsWith('step one broke [dodd] the disk is full') && !reason.includes('STRAY_API_TOKEN'), reason);
      const madeUp = ['gh', 'p_', 'aB3dE6gH9kLm4TqW'.repeat(3).slice(0, 36)].join('');
      const commit = '9f8e7d6c5b'.repeat(4);
      const updates = path.join(state, 'updates');
      reason = reasonFor(`the core is at ${commit}`, `fatal: no access to https://user:${madeUp}@example.test/r.git`);
      const log = fs.readFileSync(JSON.parse(fs.readFileSync(statusFile, 'utf8')).log, 'utf8');
      check('a key that an upgrade printed is hidden in the updater\'s status and log, a commit is not',
        [reason, log].every((t) => t.includes(`the core is at ${commit}`) && t.includes('https://<redacted>@example.test/r.git')) && ![reason, log].join('').includes(madeUp)
        && !fs.readdirSync(path.join(updates, 'history')).some((n) => fs.readFileSync(path.join(updates, 'history', n), 'utf8').includes(madeUp)), reason.replaceAll(madeUp, '<the key>'));
      const masker = path.join(receiptCore, 'packages', 'core-lib', 'src', 'mask-secrets.mjs');
      fs.renameSync(masker, `${masker}.away`);
      reason = reasonFor('step one broke');
      check('a core without the masker is still updated', reason.startsWith('step one broke'), reason);
      fs.renameSync(`${masker}.away`, masker);
      reason = reasonFor(kept);
      check('a failed commit that printed only such notes still has a reason', reason.startsWith('upgrade.mjs --phase commit exited 1'), reason);
      fs.rmSync(stopper);
    }
    writeReceiptAtomic(cliFile, { schema: 1, source: 'cli', state: 'updated', after: [null] });
    check('malformed receipt data is ignored by the dashboard reader', readCliUpgrade(state) === null);
  }

  }
  if (want('4')) {
  // ---------- a versions-layout upgrade: the receipt's "after" is the new release folder ----------
  // upgrade.mjs installs each moving repo in a new release folder and moves its junction there.
  // Its receipt must name that folder: with the folder it started from, "after" shows the old
  // version on Dodd status and never matches the installed code (cliSupersedesUpdate).
  {
    fs.mkdirSync(path.join(TMP, 'uvorg'));
    const uorg = fs.realpathSync.native(path.join(TMP, 'uvorg')); // long names, as git prints them
    const V = path.join(uorg, 'versions');
    const put = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
    const coreSrc = path.join(TMP, 'uvsrc', 'dodd-core');
    const packSrc = path.join(TMP, 'uvsrc', 'p');
    // Both core releases carry the upgrade under test and stubs for what the new release runs:
    // its MCP smoke test, the migrations and the doctor.
    fs.mkdirSync(path.join(coreSrc, 'ops', 'scripts'), { recursive: true });
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'upgrade.mjs'), path.join(coreSrc, 'ops', 'scripts', 'upgrade.mjs'));
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'adapter-action.mjs'), path.join(coreSrc, 'ops', 'scripts', 'adapter-action.mjs'));
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'packs.mjs'), path.join(coreSrc, 'ops', 'scripts', 'packs.mjs'));
    fs.cpSync(path.join(CORE, 'ops', 'scripts', 'lib'), path.join(coreSrc, 'ops', 'scripts', 'lib'), { recursive: true });
    copyBridgeEnv(coreSrc);
    fs.copyFileSync(path.join(CORE, 'packages', 'core-lib', 'src', 'is-main.mjs'), path.join(coreSrc, 'packages', 'core-lib', 'src', 'is-main.mjs'));
    put(coreSrc, 'ops/scripts/migrate.mjs', "console.log('fixture: no migrations');\n");
    put(coreSrc, 'ops/scripts/doctor.mjs', "console.log('0 failed, 0 warning(s), 1 ok');\n");
    put(coreSrc, 'services/mcp/bin/dodd-mcp.mjs', [
      "import readline from 'node:readline';",
      "const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');",
      "readline.createInterface({ input: process.stdin }).on('line', (l) => {",
      "  let m; try { m = JSON.parse(l); } catch { return; }",
      "  if (m.id === 1) send({ id: 1, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } } });",
      "  if (m.id === 2) send({ id: 2, result: { tools: [{ name: 'fixture_tool' }] } });",
      "});",
    ].join('\n') + '\n');
    put(coreSrc, 'packages/job-config/package.json', '{}');
    put(coreSrc, 'CHANGELOG.md', '# Changelog\n\n## 1.1.0 (2026-01-02)\n\n- **Fixed:** x\n\n## 1.0.0 (2026-01-01)\n');
    repo(coreSrc, '1.0.0');
    const contract = (version, range) => ({
      schema: 'dodd.pack/1', id: 'fixture-pack', version, packApi: 1, host: { core: range }, contributions: [],
    });
    const oldPack = contract('0.1.0', '>=1.0.0 <1.1.0');
    put(packSrc, 'dodd.pack.yaml', JSON.stringify(oldPack));
    put(packSrc, 'modules/fixture-launch/dodd.module.yaml', 'name: fixture-launch\nlaunchAdapter:\n  version: 1\n  entry: adapter.mjs\n');
    put(packSrc, 'modules/fixture-launch/adapter.mjs', "throw new Error('static preflight ran the adapter');\n");
    repo(packSrc, '0.1.0');
    const repos = {};
    for (const [name, link, version] of [['dodd-core', path.join(uorg, 'dodd-core'), '1.0.0'], ['p', path.join(uorg, 'packages', 'p'), '0.1.0']]) {
      const store = path.join(V, `${name}.git`);
      git(TMP, 'clone', '-q', '--bare', path.join(TMP, 'uvsrc', name), store);
      repos[name] = { link, store, current: version, previous: null };
    }
    writeState(V, { repos });
    fs.mkdirSync(path.join(uorg, 'packages'));
    const core1 = prepareVersion(V, { name: 'dodd-core', store: repos['dodd-core'].store }, '1.0.0');
    const pack1 = prepareVersion(V, { name: 'p', store: repos.p.store }, '0.1.0');
    flipLink(repos['dodd-core'].link, core1);
    flipLink(repos.p.link, pack1);
    // yamlLib reads the workspace's moduleRoots through packages/job-config, installed by pnpm in prod.
    for (const folder of ['src', 'node_modules']) {
      flipLink(path.join(core1, 'packages', 'job-config', folder), path.join(CORE, 'packages', 'job-config', folder));
    }
    linkCoreLibDeps(core1);
    const uws = path.join(uorg, 'dodd');
    fs.mkdirSync(path.join(uws, 'content'), { recursive: true });
    const launchConfig = 'launch:\n  strategy: fixture-launch\nmoduleRoots:\n  - ../packages/p/modules\n';
    fs.writeFileSync(path.join(uws, 'dodd.config.yaml'), launchConfig);
    const upgrade = path.join(repos['dodd-core'].link, 'ops', 'scripts', 'upgrade.mjs');
    const cfg = path.join(uws, 'dodd.config.yaml');
    const preview = (...flags) => spawnSync(process.execPath, [upgrade, '--ws', uws, '--check', ...flags], { encoding: 'utf8' });
    const plan = (...flags) => {
      const r = preview('--json', ...flags);
      if (r.status !== 0) throw new Error(r.stderr || r.stdout);
      return JSON.parse(r.stdout);
    };
    const targetBlocker = (p, pattern) => p.blockers?.some(msg => msg.startsWith('Target launch adapter preflight') && pattern.test(msg));
    check('unchanged release set has no adapter preflight blocker', plan().upToDate && plan().blockers.length === 0);
    release(coreSrc, '1.1.0');
    // F1 (4.2 check 5): no release of the adapter's pack fits the target core, so the selection refuses
    // first, with a code. With the owner's --allow-stopped the pack stays held, and the launch preflight
    // (#286) still refuses: a stopped pack must not be the launch adapter.
    const selected = plan();
    check('core-only plan refuses a pack no release fits, with the pack-incompatible code',
      selected.core.target === '1.1.0' && !selected.packs[0].target && selected.problems?.length === 1 &&
      selected.problems[0].code === 'pack-incompatible' && selected.problems[0].pack === 'fixture-pack', JSON.stringify(selected.problems));
    const coreOnly = plan('--allow-stopped', 'fixture-pack');
    check('core-only plan holds an unchanged adapter outside the target core range',
      coreOnly.core.target === '1.1.0' && !coreOnly.packs[0].target && coreOnly.packs[0].choice === 'stopped' &&
      coreOnly.consents?.stopped?.[0] === 'fixture-pack' && targetBlocker(coreOnly, /outside the tested range/), JSON.stringify(coreOnly.blockers));

    const port = String(await freePort());
    const apply = (...flags) => spawnSync(process.execPath, [upgrade, '--ws', uws, '--yes', '--port', port, ...flags],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const capped = apply('--stop-mcp', '--allow-stopped', 'fixture-pack');
    check('apply refuses the capped adapter before changing the core or pack links',
      capped.status === 2 && /outside the tested range/.test(capped.stderr) &&
      samePath(repos['dodd-core'].link, core1) && samePath(repos.p.link, pack1), capped.stderr);
    const copiedUpdater = path.join(TMP, 'target-update.mjs');
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'update.mjs'), copiedUpdater);
    const update = (...flags) => spawnSync(process.execPath, [
      copiedUpdater, '--ws', uws, '--core', core1, '--port', port, ...flags,
    ], { encoding: 'utf8' });
    const updatePreview = update('--check', '--allow-stopped', 'fixture-pack');
    check('the copied updater exposes the actual target blocker in its preview',
      updatePreview.status === 0 && targetBlocker(JSON.parse(updatePreview.stdout).plan, /outside the tested range/), updatePreview.stderr);
    const updateApply = update('--stop-mcp', '--allow-stopped', 'fixture-pack');
    const updateState = path.join(uws, '.dodd', 'updates');
    const history = fs.readdirSync(path.join(updateState, 'history'))
      .map(name => JSON.parse(fs.readFileSync(path.join(updateState, 'history', name), 'utf8')));
    check('the copied updater records a blocked target before any stopping or upgrade phase',
      updateApply.status === 1 && history.length === 1 && history[0].state === 'failed' &&
      /outside the tested range/.test(history[0].error), JSON.stringify(history.map(row => row.state)));

    const newPack = contract('0.2.0', '>=1.0.0 <2.0.0');
    put(packSrc, 'dodd.pack.yaml', JSON.stringify(newPack));
    release(packSrc, '0.2.0');
    const packOnly = plan('--to', '1.0.0');
    check('pack-only plan checks the replacement against the unchanged core',
      !packOnly.core.target && packOnly.packs[0].target === '0.2.0' && packOnly.blockers.length === 0, JSON.stringify(packOnly.blockers));
    const combined = plan();
    check('combined plan finds the replacement pack at the planned tag through the install link',
      combined.core.target === '1.1.0' && combined.packs[0].target === '0.2.0' && combined.blockers.length === 0, JSON.stringify(combined.blockers));

    // A pack with no launch adapter (as Worktrees) whose tested range excludes the target core.
    const wt = path.join(uorg, 'packages', 'wt');
    put(wt, 'package.json', '{}');
    put(wt, 'modules/wt-mod/dodd.module.yaml', 'name: wt-mod\n');
    const wtRange = (range) => put(wt, 'dodd.pack.yaml', JSON.stringify({ ...contract('0.2.0', range), id: 'wt' }));
    wtRange('>=1.0.0 <1.1.0');
    fs.writeFileSync(cfg, launchConfig + '  - ../packages/wt/modules\n');
    const rangeBlocker = /^Pack range preflight: pack 'wt' 0\.2\.0 supports core >=1\.0\.0 <1\.1\.0, which excludes the target core v1\.1\.0\. Install a release of 'wt'.*turn the pack off/;
    const ranged = plan();
    check('versions --check --json refuses a pack whose range excludes the target core, naming the pack, range, target and fix',
      ranged.blockers.length === 1 && rangeBlocker.test(ranged.blockers[0]), JSON.stringify(ranged.blockers));
    const rangedText = preview();
    check('versions --check shows the same pack range blocker in text', rangedText.status === 0 && /Upgrade blockers:\n- Pack range preflight: pack 'wt' 0\.2\.0/.test(rangedText.stdout), rangedText.stdout.slice(-600));
    const dashboard = net.createServer(socket => socket.on('error', () => {}).end());
    await new Promise(resolve => dashboard.listen(Number(port), '127.0.0.1', resolve));
    try {
      const refused = update('--stop-mcp');
      const last = JSON.parse(fs.readFileSync(path.join(updateState, 'status.json'), 'utf8'));
      const alive = await new Promise(resolve => net.connect(Number(port), '127.0.0.1').once('connect', function () { this.destroy(); resolve(true); }).once('error', () => resolve(false)));
      check('Update now refuses the out-of-range pack before stopping: dashboard still listening, links unchanged',
        refused.status === 1 && last.state === 'failed' && /Pack range preflight: pack 'wt'/.test(last.error) && alive &&
        samePath(repos['dodd-core'].link, core1) && samePath(repos.p.link, pack1), `${refused.status} ${last?.error}`);
    } finally {
      // Not awaited: it stops listening at once, but on Windows its answer can stay out after the connection above was destroyed.
      dashboard.close();
    }
    put(uws, '.dodd/machine.yaml', 'version: 1\npackOverrides:\n  wt: { enabled: false }\n');
    check('a pack the owner turned off does not block', plan().blockers.length === 0, JSON.stringify(plan().blockers));
    fs.rmSync(path.join(uws, '.dodd/machine.yaml'));
    wtRange('>=1.0.0 <2.0.0');
    const wtOk = plan();
    check('a pack whose range includes the target core passes, with no warning', wtOk.blockers.length === 0 && wtOk.warnings.length === 0, JSON.stringify(wtOk));
    fs.rmSync(path.join(wt, 'dodd.pack.yaml'));
    const legacy = plan();
    check('a legacy pack without a range is reported as unprotected, not blocked',
      legacy.blockers.length === 0 && legacy.warnings.length === 1 && /pack 'wt' is unprotected/.test(legacy.warnings[0]), JSON.stringify(legacy));
    check('the text preview prints the unprotected warning', /Warning: pack 'wt' is unprotected/.test(preview().stdout));
    // Update now writes the plan's warnings to its log, here before refusing a second, out-of-range pack.
    const wb = path.join(uorg, 'packages', 'wb');
    put(wb, 'package.json', '{}');
    put(wb, 'modules/wb-mod/dodd.module.yaml', 'name: wb-mod\n');
    put(wb, 'dodd.pack.yaml', JSON.stringify({ ...contract('0.1.0', '>=1.0.0 <1.1.0'), id: 'wb' }));
    fs.appendFileSync(cfg, '  - ../packages/wb/modules\n');
    const logged = update('--stop-mcp');
    const logFile = JSON.parse(fs.readFileSync(path.join(updateState, 'status.json'), 'utf8')).log;
    const logText = fs.readFileSync(logFile, 'utf8');
    check('Update now writes the unprotected warning to its log before refusing',
      logged.status === 1 && /warning: pack 'wt' is unprotected/.test(logText) && /Pack range preflight: pack 'wb'/.test(logText), `${logged.status} ${logText.slice(0, 1500)}`);
    fs.writeFileSync(cfg, launchConfig.replace('../packages/p/modules', '../versions/p@0.1.0/modules'));
    check('a module root explicitly pinned to the old version keeps that adapter in the target view',
      targetBlocker(plan(), /outside the tested range/));
    fs.writeFileSync(cfg, launchConfig);
    const stale = apply('--expected-plan', selected.planId ?? coreOnly.planId);
    check('apply rejects a changed pack selection even when the new plan is compatible',
      stale.status === 2 && /plan changed after preflight/.test(stale.stderr) && samePath(repos.p.link, pack1), stale.stderr);

    const lock = path.join(uws, 'dodd.packs.lock.json');
    const artifact = installedIdentity(pack1, oldPack);
    const pin = (version, identity = artifact) => fs.writeFileSync(lock, JSON.stringify({
      schema: 'dodd.packs.lock/1', packs: { 'fixture-pack': { version, source: 'fixture', artifact: identity, modules: ['fixture-launch'] } },
    }));
    // A pinned adapter pack that moves is judged against the candidate lock the update would write, never
    // against the installed pin of the release it replaces (upgrade-txn.selftest covers a verified release).
    // This pack's origin is not a trusted source, so no candidate can be built: prepare would refuse it too.
    pin('0.1.0');
    const unverified = plan();
    check('target plan reads the candidate lock for a moving pinned adapter, not the installed pin; an unverified release refuses',
      targetBlocker(unverified, /pack lock cannot follow the planned releases: fixture-pack: needs-adoption/) && !targetBlocker(unverified, /lock pins 0\.1\.0/), JSON.stringify(unverified.blockers));
    pin('0.2.0', installedIdentity(packSrc, newPack));
    check('a hand-written pin of the planned bytes does not stand in for a verified release',
      targetBlocker(plan(), /pack lock cannot follow the planned releases/));
    fs.rmSync(lock);
    put(uws, '.dodd/machine.yaml', 'version: 1\npackOverrides:\n  fixture-pack: { enabled: false }\n');
    check('target plan honors the workspace pack override', targetBlocker(plan(), /off/));
    fs.rmSync(path.join(uws, '.dodd/machine.yaml'));

    const standalone = path.join(uorg, 'packages', 'standalone');
    git(TMP, 'clone', '-q', '--branch', 'v0.1.0', packSrc, standalone);
    fs.appendFileSync(cfg, '  - ../packages/standalone/modules\n');
    const layoutBlocker = /pack standalone \(.*\) is not in the versions layout .*: register it with dodd packs add /;
    const plain = preview();
    const json = preview('--json');
    check('versions upgrade --check shows an untracked pack blocker in text', plain.status === 0 && layoutBlocker.test(plain.stdout));
    check('versions upgrade --check shows the same blocker in JSON', json.status === 0 && JSON.parse(json.stdout).blockers?.some((b) => layoutBlocker.test(b)));
    fs.writeFileSync(cfg, launchConfig);
    const finalPlan = plan();
    check('the compatible plan is stable after temporary changes to the workspace inputs', finalPlan.planId === combined.planId);
    // The to-core's packs.mjs check runs from its prepared folder: give it the dependencies pnpm installs in prod.
    const core2Ready = prepareVersion(V, { name: 'dodd-core', store: repos['dodd-core'].store }, '1.1.0');
    for (const folder of ['src', 'node_modules']) flipLink(path.join(core2Ready, 'packages', 'job-config', folder), path.join(CORE, 'packages', 'job-config', folder));
    linkCoreLibDeps(core2Ready);
    const run = apply('--expected-plan', finalPlan.planId);
    const cli = readCliUpgrade(path.join(uws, '.dodd'));
    const core2 = path.join(V, 'dodd-core@1.1.0');
    const pack2 = path.join(V, 'p@0.2.0');
    const named = (list, name) => list?.find((r) => r.name === name);
    check('a versions-layout upgrade moves both junctions and records "updated"', run.status === 0 && cli?.state === 'updated' && samePath(repos['dodd-core'].link, core2) && samePath(repos.p.link, pack2), `${run.stdout.slice(-500)} ${run.stderr.slice(0, 300)}`);
    check('its receipt\'s "before" names the release folders it started from', samePath(named(cli?.before, 'core')?.dir, core1) && named(cli?.before, 'core')?.version === '1.0.0' && samePath(named(cli?.before, 'p')?.dir, pack1) && named(cli?.before, 'p')?.version === '0.1.0', JSON.stringify(cli?.before));
    check('its receipt\'s "after" names the new release folders, with their versions and revisions', samePath(named(cli?.after, 'core')?.dir, core2) && named(cli?.after, 'core')?.version === '1.1.0' && named(cli?.after, 'core')?.revision === git(coreSrc, 'rev-parse', 'v1.1.0^{commit}') && samePath(named(cli?.after, 'p')?.dir, pack2) && named(cli?.after, 'p')?.version === '0.2.0' && named(cli?.after, 'p')?.revision === git(packSrc, 'rev-parse', 'v0.2.0^{commit}'), JSON.stringify(cli?.after));
    const installedNow = [installedRevision(repos['dodd-core'].link), installedRevision(repos.p.link, 'p')];
    check('so it matches the installed code, read through the junctions, and supersedes an older failed update', cliSupersedesUpdate({ state: 'failed', at: '2020-01-01T00:00:00.000Z' }, cli, installedNow), JSON.stringify(installedNow));
  }

  }
  if (want('5')) {
  // ---------- upgrade.mjs --check: upgrade steps of the core and of a pack ----------
  {
    const uCore = path.join(TMP, 'steps-org', 'dodd-core');
    const uPack = path.join(TMP, 'steps-org', 'packages', 'some-pack');
    const uWs = path.join(TMP, 'steps-org', 'ws');
    const put = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
    /** A repo at 1.0.0 (tagged) with a 1.1.0 release tagged on another branch, so 1.1.0 is newer than the checkout. */
    const twoReleases = (dir, name, steps) => {
      repo(dir, '1.0.0');
      // A real origin: a tag is a release only when it is on origin's main.
      const bare = `${dir}-origin.git`;
      git(TMP, 'init', '-q', '--bare', '-b', 'main', bare);
      git(dir, 'remote', 'add', 'origin', bare);
      git(dir, 'push', '-q', 'origin', 'main');
      git(dir, 'switch', '-q', '-c', 'next');
      put(dir, 'CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n## 1.1.0 (2026-01-02)\n\n- x\n\n### Upgrade notes\n\nSee the file.\n\n## 1.0.0 (2026-01-01)\n');
      put(dir, 'changelog/1.1.0.md', `# ${name} 1.1.0 (2026-01-02)\n\n## Upgrade steps\n\n${steps}\n`);
      git(dir, 'add', '-A');
      release(dir, '1.1.0');
      git(dir, 'push', '-q', 'origin', 'next:main', '--tags');
      git(dir, 'switch', '-q', 'main');
    };
    twoReleases(uCore, 'Dodd core', '- **After:** restart the core.');
    twoReleases(uPack, 'some-pack', '- **After:** restart for the pack.');
    fs.mkdirSync(path.join(uPack, 'modules'), { recursive: true });
    const scripts = path.join(uCore, 'ops', 'scripts');
    fs.mkdirSync(scripts, { recursive: true });
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'upgrade.mjs'), path.join(scripts, 'upgrade.mjs'));
    fs.cpSync(path.join(CORE, 'ops', 'scripts', 'lib'), path.join(scripts, 'lib'), { recursive: true });
    copyBridgeEnv(uCore);
    const jobConfig = path.join(uCore, 'packages', 'job-config');
    fs.mkdirSync(jobConfig, { recursive: true });
    fs.writeFileSync(path.join(jobConfig, 'package.json'), '{}');
    fs.symlinkSync(path.join(CORE, 'packages', 'job-config', 'node_modules'), path.join(jobConfig, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    fs.mkdirSync(path.join(uWs, 'content'), { recursive: true });
    fs.writeFileSync(path.join(uWs, 'dodd.config.yaml'), 'moduleRoots:\n  - ../packages/some-pack/modules\n');
    const env = { ...process.env };
    delete env.DODD_HOME;
    delete env.JARVIS_HOME;
    const r = spawnSync(process.execPath, [path.join(scripts, 'upgrade.mjs'), '--check', '--ws', uWs], { cwd: uCore, encoding: 'utf8', env });
    check('upgrade.mjs --check lists the core\'s and the pack\'s steps from their release files', r.status === 0 && /Upgrade notes in: core 1\.1\.0, some-pack 1\.1\.0\./.test(r.stdout), `${r.stdout}\n${r.stderr}`.slice(-800));
    const dirty = spawnSync(process.execPath, [path.join(scripts, 'upgrade.mjs'), '--check', '--json', '--ws', uWs], { cwd: uCore, encoding: 'utf8', env });
    check('single-checkout upgrade --check reports uncommitted changes', dirty.status === 0 && JSON.parse(dirty.stdout).blockers?.some((b) => b.startsWith('uncommitted changes')));
    const origin = `${uCore}-origin.git`;
    const tagsOnly = path.join(TMP, 'tags-only.bundle');
    const fullBundle = path.join(TMP, 'with-main.bundle');
    git(origin, 'bundle', 'create', tagsOnly, 'refs/tags/v1.1.0');
    git(origin, 'bundle', 'create', fullBundle, 'refs/heads/main', 'refs/tags/v1.1.0');
    const missing = spawnSync(process.execPath, [path.join(scripts, 'upgrade.mjs'), '--check', '--ws', uWs, '--from', tagsOnly], { cwd: uCore, encoding: 'utf8', env });
    check('upgrade --from rejects a bundle without main even with an existing private ref', missing.status !== 0 && /bundle has no main ref/.test(missing.stdout + missing.stderr), `${missing.stdout}\n${missing.stderr}`.slice(-800));
    const complete = spawnSync(process.execPath, [path.join(scripts, 'upgrade.mjs'), '--check', '--ws', uWs, '--from', fullBundle], { cwd: uCore, encoding: 'utf8', env });
    check('upgrade --from accepts a bundle with main and the release tag', complete.status === 0 && /1\.1\.0/.test(complete.stdout), `${complete.stdout}\n${complete.stderr}`.slice(-800));
  }

  // ---------- single checkout: an installed pack's host.core range against the target core ----------
  {
    const rCore = path.join(TMP, 'range-org', 'dodd-core');
    const rWs = path.join(TMP, 'range-org', 'ws');
    const wt = path.join(TMP, 'range-org', 'packages', 'wt');
    const put = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
    fs.cpSync(path.join(CORE, 'ops', 'scripts', 'lib'), path.join(rCore, 'ops', 'scripts', 'lib'), { recursive: true });
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'upgrade.mjs'), path.join(rCore, 'ops', 'scripts', 'upgrade.mjs'));
    fs.copyFileSync(path.join(CORE, 'ops', 'scripts', 'packs.mjs'), path.join(rCore, 'ops', 'scripts', 'packs.mjs'));
    copyBridgeEnv(rCore);
    put(rCore, 'packages/job-config/package.json', '{}');
    put(rCore, '.gitignore', 'node_modules\n');
    put(rCore, 'CHANGELOG.md', '# Changelog\n\n## 1.1.0 (2026-01-02)\n\n- x\n\n## 1.0.0 (2026-01-01)\n');
    repo(rCore, '1.0.0'); // committed: a clean checkout on main
    fs.symlinkSync(path.join(CORE, 'packages', 'job-config', 'node_modules'), path.join(rCore, 'packages', 'job-config', 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    const bare = `${rCore}-origin.git`;
    git(TMP, 'init', '-q', '--bare', '-b', 'main', bare);
    git(rCore, 'remote', 'add', 'origin', bare);
    git(rCore, 'switch', '-q', '-c', 'next');
    release(rCore, '1.1.0');
    git(rCore, 'push', '-q', 'origin', 'next:main', '--tags');
    git(rCore, 'switch', '-q', 'main');
    put(wt, 'package.json', '{}');
    put(wt, 'modules/wt-mod/dodd.module.yaml', 'name: wt-mod\n');
    const wtRange = (range) => put(wt, 'dodd.pack.yaml', JSON.stringify({ schema: 'dodd.pack/1', id: 'wt', version: '0.2.0', packApi: 1, host: { core: range }, contributions: [] }));
    wtRange('>=1.0.0 <1.1.0');
    put(rWs, 'content/.keep', '');
    put(rWs, 'dodd.config.yaml', 'moduleRoots:\n  - ../packages/wt/modules\n');
    const env = { ...process.env };
    delete env.DODD_HOME;
    delete env.JARVIS_HOME;
    const up = (...args) => spawnSync(process.execPath, [path.join(rCore, 'ops', 'scripts', 'upgrade.mjs'), '--ws', rWs, ...args], { cwd: rCore, encoding: 'utf8', env });
    const head = git(rCore, 'rev-parse', 'HEAD');
    const blocked = up('--check', '--json');
    const blockers = blocked.status === 0 ? JSON.parse(blocked.stdout).blockers : null;
    check('single-checkout --check --json refuses the out-of-range pack',
      blockers?.length === 1 && /^Pack range preflight: pack 'wt' 0\.2\.0 supports core >=1\.0\.0 <1\.1\.0, which excludes the target core v1\.1\.0/.test(blockers[0]), blocked.stdout + blocked.stderr);
    const text = up('--check');
    check('single-checkout --check shows it in text', /Upgrade blockers:\n- Pack range preflight: pack 'wt'/.test(text.stdout), text.stdout.slice(-500));
    const applied = up('--yes', '--port', '1');
    check('single-checkout apply refuses before moving the core', applied.status === 2 && /Pack range preflight/.test(applied.stderr) && git(rCore, 'rev-parse', 'HEAD') === head && git(rCore, 'status', '--porcelain') === '', applied.stderr);
    check('C1: the refusal carries the pack-incompatible code and the pack id beside the text',
      JSON.parse(blocked.stdout).problems?.length === 1 && JSON.parse(blocked.stdout).problems[0].code === 'pack-incompatible' && JSON.parse(blocked.stdout).problems[0].pack === 'wt', blocked.stdout);
    const consented = up('--check', '--json', '--allow-stopped', 'wt');
    const cp = consented.status === 0 ? JSON.parse(consented.stdout) : {};
    check('C1: --allow-stopped <id> continues the plan with that pack stopped and named as a consent',
      cp.blockers?.length === 0 && cp.consents?.stopped?.join() === 'wt' && cp.packs?.some((r) => r.id === 'wt' && r.choice === 'stopped') && typeof cp.planId === 'string', consented.stdout);
    const extra = up('--check', '--json', '--allow-stopped', 'wt', '--allow-stopped', 'nope');
    check('an --allow-stopped for a pack that is not there is a warning that says so, and the consents change the plan id',
      JSON.parse(extra.stdout).warnings?.some((w) => w === "--allow-stopped nope: no pack 'nope' is installed here") && JSON.parse(extra.stdout).planId === cp.planId, extra.stdout);
    const typo = JSON.parse(up('--check', '--json', '--allow-stopped', 'wtt').stdout);
    check('a misspelt --allow-stopped beside the pack that blocks says that there is no such pack',
      typo.blockers.length === 1 && typo.warnings.some((w) => w === "--allow-stopped wtt: no pack 'wtt' is installed here"), JSON.stringify(typo));
    wtRange('>=1.0.0 <2.0.0');
    const ok = up('--check', '--json');
    check('single-checkout: a compatible pack passes', ok.status === 0 && JSON.parse(ok.stdout).blockers.length === 0, ok.stdout);
    const spare = up('--check', '--json', '--allow-stopped', 'wt');
    check('an --allow-stopped for a pack outside a git checkout that fits is only not needed',
      JSON.parse(spare.stdout).warnings?.some((w) => /^--allow-stopped wt: not needed/.test(w)), spare.stdout);
    fs.rmSync(path.join(wt, 'dodd.pack.yaml'));
    const legacy = up('--check', '--json');
    const plan = legacy.status === 0 ? JSON.parse(legacy.stdout) : {};
    check('single-checkout: a legacy pack warns as unprotected and does not block', plan.blockers?.length === 0 && /pack 'wt' is unprotected/.test(plan.warnings?.[0]), legacy.stdout);

    // A moving pack whose planned manifest has a key this core does not know: the gate calls it damaged,
    // so the range is read on its own.
    const mp = path.join(TMP, 'range-org', 'packages', 'mp');
    const mpManifest = (version, host) => put(mp, 'dodd.pack.yaml', JSON.stringify({ schema: 'dodd.pack/1', id: 'mp', version, packApi: 1, ...(host && { host: { core: host } }), contributions: [], ...(version !== '1.0.0' && { futureKey: true }) }));
    put(mp, 'modules/mp-mod/dodd.module.yaml', 'name: mp-mod\n');
    mpManifest('1.0.0', '>=1.0.0 <2.0.0');
    repo(mp, '1.0.0');
    git(TMP, 'init', '-q', '--bare', '-b', 'main', `${mp}-origin.git`);
    git(mp, 'remote', 'add', 'origin', `${mp}-origin.git`);
    git(mp, 'branch', 'next');
    const mpRelease = (version, host) => {
      git(mp, 'switch', '-q', 'next');
      mpManifest(version, host);
      release(mp, version);
      git(mp, 'push', '-q', 'origin', 'next:main', '--tags');
      git(mp, 'switch', '-q', 'main');
    };
    put(rWs, 'dodd.config.yaml', 'moduleRoots:\n  - ../packages/wt/modules\n  - ../packages/mp/modules\n');
    const blockersNow = () => {
      const r = up('--check', '--json');
      return r.status === 0 ? JSON.parse(r.stdout) : { error: r.stdout + r.stderr };
    };
    // F1 (4.2 check 5) changed two Q37 checks here: Q37 refused when the newest release excluded the
    // target or had no range. The selection now keeps the installed release, which fits, and says why.
    const mpRow = (p) => p.packs?.find((r) => r.name === 'mp');
    mpRelease('1.1.0', '>=1.0.0 <1.1.0');
    const kept = blockersNow();
    check('C2: a newest release that excludes the target is skipped and the installed one kept, with the reason',
      kept.blockers?.length === 0 && mpRow(kept)?.choice === 'keep' && !mpRow(kept)?.target &&
      /v1\.1\.0 supports core >=1\.0\.0 <1\.1\.0, which excludes v1\.1\.0/.test(mpRow(kept)?.reason), JSON.stringify(kept));
    check('C2: the text preview says the installed release is kept and why', /Pack mp: 1\.0\.0 here, latest release 1\.1\.0; keeping it: no newer release fits/.test(up('--check').stdout));
    mpRelease('1.2.0', null);
    const noRange = blockersNow();
    check('a newer contract release without a host.core range is not chosen',
      noRange.blockers?.length === 0 && mpRow(noRange)?.choice === 'keep' && /v1\.2\.0 has no host\.core range/.test(mpRow(noRange)?.reason), JSON.stringify(noRange));
    mpRelease('1.3.0', '>=1.0.0 <2.0.0');
    const unknownKey = blockersNow();
    check('C3: a newer release whose manifest has keys this core does not know is selected by its range',
      unknownKey.blockers?.length === 0 && mpRow(unknownKey)?.choice === 'update' && mpRow(unknownKey)?.target === '1.3.0', JSON.stringify(unknownKey));
    {
      // 4.2 check 5.6: a required dependency among the planned packs must be in range.
      const { selectPackReleases } = await import(pathToFileURL(path.join(CORE, 'ops', 'scripts', 'lib', 'upgrade-launch.mjs')).href);
      const dp = path.join(TMP, 'range-org', 'packages', 'dp');
      put(dp, 'dodd.pack.yaml', JSON.stringify({ schema: 'dodd.pack/1', id: 'dp', version: '1.0.0', packApi: 1, host: { core: '>=1.0.0 <2.0.0' }, contributions: [] }));
      repo(dp, '1.0.0');
      const rows = (mpDeps) => {
        git(mp, 'switch', '-q', 'next');
        put(mp, 'dodd.pack.yaml', JSON.stringify({ schema: 'dodd.pack/1', id: 'mp', version: '1.4.0', packApi: 1, host: { core: '>=1.0.0 <2.0.0' }, dependencies: { required: mpDeps }, contributions: [] }));
        git(mp, 'commit', '-q', '-am', 'deps');
        git(mp, 'tag', '-f', 'v1.4.0');
        git(mp, 'switch', '-q', 'main');
        return selectPackReleases(rWs, [{ name: 'mp', dir: mp, current: '1.0.0', tags: ['1.0.0', '1.4.0'] }, { name: 'dp', dir: dp, current: '1.0.0', tags: ['1.0.0'] }], { target: '1.1.0' });
      };
      const bad = await rows({ dp: '>=2.0.0' });
      check('a required dependency outside its range in the plan is a dependency-version problem',
        bad.problems.length === 1 && bad.problems[0].code === 'dependency-version' && bad.problems[0].pack === 'mp' && /needs 'dp' >=2\.0\.0, but after this update 'dp' would be 1\.0\.0/.test(bad.problems[0].message), JSON.stringify(bad));
      const good = await rows({ dp: '>=1.0.0' });
      check('a required dependency in range is no problem', good.problems.length === 0 && good.rows.find((r) => r.id === 'mp')?.target === '1.4.0', JSON.stringify(good));
      // A dependency the owner lets stop (--allow-stopped): its dependent would be held too.
      put(dp, 'dodd.pack.yaml', JSON.stringify({ schema: 'dodd.pack/1', id: 'dp', version: '1.0.0', packApi: 1, host: { core: '>=2.0.0' }, contributions: [] }));
      const held = await selectPackReleases(rWs, [{ name: 'mp', dir: mp, current: '1.0.0', tags: ['1.0.0', '1.4.0'] }, { name: 'dp', dir: dp, current: '1.0.0', tags: ['1.0.0'] }], { target: '1.1.0', allowStopped: ['dp'] });
      check('a required dependency the plan stops is a dependency-version problem for its dependent',
        held.rows.find((r) => r.id === 'dp')?.choice === 'stopped' && held.problems.some((p) => p.code === 'dependency-version' && p.pack === 'mp' && /stays held in this update \(--allow-stopped dp\)/.test(p.message)), JSON.stringify(held));
      const packOnly = await selectPackReleases(rWs, [{ name: 'mp', dir: mp, current: '1.0.0', tags: ['1.0.0', '1.4.0'] }, { name: 'dp', dir: dp, current: '1.0.0', tags: ['1.0.0'] }], { target: '1.1.0', coreMoves: false, allowStopped: ['dp'] });
      check('in a pack-only update the named pack is held already, so its dependent is no problem',
        packOnly.rows.find((r) => r.id === 'dp')?.choice === 'stopped' && !packOnly.problems.length, JSON.stringify(packOnly));
    }
    put(rWs, '.dodd/machine.yaml', 'version: 1\npackOverrides:\n  mp: { enabled: false }\n');
    check('a damaged planned pack the owner turned off does not block', blockersNow().blockers?.length === 0, JSON.stringify(blockersNow()));
    const noWs = spawnSync(process.execPath, [path.join(rCore, 'ops', 'scripts', 'upgrade.mjs'), '--check', '--json'], { cwd: rCore, encoding: 'utf8', env });
    check('without a workspace the plan warns that pack ranges were not checked', noWs.status === 0 && JSON.parse(noWs.stdout).warnings?.some((w) => /no workspace: pack ranges not checked/.test(w)), noWs.stdout + noWs.stderr);
    fs.rmSync(path.join(rWs, 'dodd.config.yaml'));
    check('a workspace without dodd.config.yaml has no module roots, not a blocker', blockersNow().blockers?.length === 0, JSON.stringify(blockersNow()));
    // A release tag whose package.json names another version.
    git(rCore, 'switch', '-q', 'next');
    git(rCore, 'commit', '-q', '--allow-empty', '-m', 'mistagged');
    git(rCore, 'tag', 'v1.2.0');
    git(rCore, 'push', '-q', 'origin', 'next:main', '--tags');
    git(rCore, 'switch', '-q', 'main');
    const mistagged = blockersNow();
    check('a target whose package.json differs from its tag is refused', mistagged.blockers?.some((b) => /package\.json says version "1\.1\.0", not 1\.2\.0/.test(b)), JSON.stringify(mistagged));
  }
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`${passed}/${passed + failed} pipeline checks passed`);
process.exit(failed ? 1 : 0);
