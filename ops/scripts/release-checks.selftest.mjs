// The four checks of the install in release.mjs (doctor, upgrade-plan, smoke, packs): where the install is
// found, what a check that did not run says, and what --finish wants then. Made-up installs with a downloaded
// core, the real staging.mjs with a stand-in for Next, a stand-in for gh. No network.
// Started by release.selftest.mjs; alone: node ops/scripts/release-checks.selftest.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freePort } from './lib/free-port.mjs';
import { RECEIPT_FILE, assembleArtifact, sha256File } from './lib/release-artifact.mjs';
import * as flow from './lib/release-flow.mjs';
import * as staging from './lib/staging.mjs';
import { INSTALL_RECEIPT_SCHEMA, writeState } from './lib/versions.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, 'release.mjs');
const alone = process.argv[1] === fileURLToPath(import.meta.url);
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'release-checks-')));
const at = (...p) => path.join(root, ...p);
const port = await freePort();
// Its own temp folder too: the smoke check keeps its log there.
fs.mkdirSync(at('tmp'));
const env = { ...process.env, HOME: at('home'), USERPROFILE: at('home'), TMPDIR: at('tmp'), TEMP: at('tmp'), TMP: at('tmp'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: at('no-config'),
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
  DODD_GH_BIN: at('gh.mjs'), DODD_RELEASE_POLL_MS: '1', DODD_RELEASE_SMOKE_PORT: String(port), LEAK_SCAN_DENYLIST: 'fixture-denied-term', LEAK_SCAN_IDENTITY: '0' };
for (const k of ['DODD_HOME', 'JARVIS_HOME', 'DODD_CORE', 'DODD_GH_ACCOUNTS', 'DODD_RELEASE_PUBLISH_REPOS', 'GH_TOKEN', 'GITHUB_TOKEN', 'LEAK_SCAN_DENYLIST_FILE', 'CLAUDE_CODE_SESSION_ID']) delete env[k];
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
const put = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
};
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
const failures = [];
let count = 0;
const check = async (name, run) => {
  count++;
  try {
    await run();
    if (alone) console.log(`ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name}: ${error.message.split('\n').slice(0, 12).join(' | ').slice(0, 900)}`);
  }
};
/** Run `body` with `file` changed (null: moved away), then put it back. */
const changed = async (file, data, body) => {
  fs.renameSync(file, `${file}.kept`);
  if (data !== null) fs.writeFileSync(file, data);
  try {
    await body();
  } finally {
    fs.rmSync(file, { force: true });
    fs.renameSync(`${file}.kept`, file);
  }
};
/** Every file below the folders with its size, time and digest. */
const listing = (...dirs) => dirs.flatMap((dir) => fs.readdirSync(dir, { recursive: true }).sort().map((rel) => {
  const file = path.join(dir, rel), s = fs.lstatSync(file);
  return [file, s.size, s.mtimeMs, s.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : ''].join(' ');
}));

try {
  put(at('gh.mjs'), `
    import fs from 'node:fs';
    const args = process.argv.slice(2), file = (n) => new URL(n, import.meta.url);
    const out = (x) => { console.log(typeof x === 'string' ? x : JSON.stringify(x)); process.exit(0); };
    if (args.includes('release-artifacts.yml')) out([]);
    if (args[0] === 'release' && args[1] === 'create') { fs.writeFileSync(file('released'), ''); out('u'); }
    if (args[0] === 'release' && args[1] === 'view' && fs.existsSync(file('released'))) out({ isDraft: false, url: 'u', assets: [{ name: 'SHA256SUMS' }] });
    if (args[0] === 'run') out([{ name: 'ci', status: 'completed', conclusion: 'success', event: 'push' }]);
    if (args.includes('merged')) { if (process.env.STUB_GH_DOWN) { console.error('gh is down'); process.exit(1); } out(fs.existsSync(file('merged.json')) ? fs.readFileSync(file('merged.json'), 'utf8') : []); }
    if (args.includes('--body-file')) { fs.copyFileSync(args[args.indexOf('--body-file') + 1], file('body.md')); out('https://example.test/pull/9'); }
    if (args[0] === 'release' && args[1] === 'view') { console.error('release not found'); process.exit(1); }
    out('[]');
  `);
  // The release: a small repository with stand-ins for doctor and Next, and the real staging.mjs.
  // Real paths come from the environment: written into a file of the release, one below a home folder is a finding of the leak scan.
  env.TEST_ROOT = root;
  env.TEST_STAGING_CLI = pathToFileURL(path.join(here, 'staging.mjs')).href;
  const seed = at('seed');
  git(root, 'init', '-q', '-b', 'main', seed);
  put(path.join(seed, 'package.json'), { version: '1.0.0' });
  put(path.join(seed, 'CHANGELOG.md'), '# Changelog\n\n## Unreleased\n\n- New feature.\n\n## 1.0.0 (2026-01-01)\n\n- First.\n');
  put(path.join(seed, 'changelog/unreleased.md'), '# Dodd core, unreleased\n\n## Upgrade steps\n\n- **After:** restart.\n');
  put(path.join(seed, '.github/workflows/ci.yml'), '      - run: node --version\n');
  put(path.join(seed, '.github/workflows/release-artifacts.yml'), "on:\n  push:\n    tags: ['v*']\n");
  put(path.join(seed, '.gitignore'), 'node_modules/\n');
  put(path.join(seed, 'ops/scripts/doctor.mjs'), `import fs from 'node:fs'; import path from 'node:path';
    const ws = process.argv[process.argv.indexOf('--ws') + 1], says = path.join(ws, 'doctor-says.txt');
    console.log(fs.existsSync(says) ? fs.readFileSync(says, 'utf8') : '  0 failed, 1 warning(s), 5 ok'); process.exit(fs.existsSync(says) ? 1 : 0);\n`);
  put(path.join(seed, 'ops/scripts/staging.mjs'), 'await import(process.env.TEST_STAGING_CLI);\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-qm', 'one');
  const first = git(seed, 'rev-parse', 'HEAD');
  git(seed, 'tag', 'v1.0.0');
  git(root, 'clone', '-q', '--bare', seed, at('origin.git'));
  git(at('origin.git'), 'branch', 'stage', 'main');
  const next = `import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
    if (fs.existsSync(path.join(process.env.DODD_HOME, 'next-breaks'))) process.exit(1);
    fs.writeFileSync(${JSON.stringify(at('served.txt'))}, process.env.DODD_HOME);
    const hangs = fs.existsSync(path.join(process.env.DODD_HOME, 'next-hangs'));
    if (hangs) fs.writeFileSync(${JSON.stringify(at('next.pid'))}, String(process.pid));
    // As the dashboard does: staging.mjs stop asks it which workspace it serves.
    const config = JSON.stringify({ path: path.join(process.env.DODD_HOME, 'dodd.config.yaml') });
    http.createServer((q, r) => { if (hangs) r.statusCode = 500; if (q.url === '/api/workspace-config') r.setHeader('content-type', 'application/json'); r.end(q.url === '/api/workspace-config' ? config : 'ok'); }).listen(Number(process.argv[process.argv.indexOf('-p') + 1]), '127.0.0.1');\n`;
  const clone = (dir) => {
    git(root, 'clone', '-q', '-b', 'stage', at('origin.git'), dir);
    // Without an ending Node reads it as CommonJS, so the package beside it says module.
    put(path.join(dir, 'apps/control-plane/node_modules/next/package.json'), { type: 'module' });
    put(path.join(dir, 'apps/control-plane/node_modules/next/dist/bin/next'), next);
    return dir;
  };

  /** An install as `dodd setup` makes it: a downloaded core without .git in the versions layout, a workspace, a pack, and a staging copy. */
  const install = async (org) => {
    const folder = path.join(org, 'versions', 'dodd-core@1.0.0');
    for (const f of ['package.json', 'CHANGELOG.md']) put(path.join(folder, f), fs.readFileSync(path.join(seed, f), 'utf8'));
    const built = await assembleArtifact({ root: folder, outDir: at('artifacts', path.basename(org)), release: { repo: 'o/r', sourceDateEpoch: 0, kind: 'core', name: 'dodd-core', version: '1.0.0',
      commit: first, platform: process.platform, arch: process.arch, node: { version: process.versions.node, abi: process.versions.modules } } });
    put(path.join(folder, RECEIPT_FILE), { schema: INSTALL_RECEIPT_SCHEMA, manifestSha256: sha256File(built.manifestFile), repaired: {} });
    const link = path.join(org, 'dodd-core');
    writeState(path.join(org, 'versions'), { repos: { 'dodd-core': { link, store: null, current: '1.0.0', previous: null } } });
    fs.symlinkSync(folder, link, 'junction');
    const pack = path.join(org, 'packages', 'gateway');
    put(path.join(pack, 'package.json'), { version: '1.0.0' });
    put(path.join(pack, 'modules/access/module.yaml'), '{}');
    put(path.join(pack, 'dodd.pack.yaml'), { schema: 'dodd.pack/1', id: 'gateway', version: '1.0.0', packApi: 1, host: { core: '>=1.0.0 <2.0.0' }, contributions: [] });
    git(pack, 'init', '-q', '-b', 'main');
    git(pack, 'add', '.');
    git(pack, 'commit', '-qm', 'pack');
    git(pack, 'tag', 'v1.0.0');
    git(root, 'clone', '-q', pack, path.join(org, 'dev/packages/gateway'));
    for (const ws of ['dodd', 'dev/dodd']) {
      put(path.join(org, ws, 'dodd.config.yaml'), 'moduleRoots:\n  - ../packages/gateway/modules\n');
      put(path.join(org, ws, 'content/README.md'), 'text');
    }
    put(path.join(org, 'dev/dodd/.dodd/staging.json'), {});
    return org;
  };
  const release = (dir, args, more = {}) => {
    const r = spawnSync(process.execPath, [cli, '1.1.0', ...args, '--dir', dir, '--repo', 'o/r'], { cwd: dir, env: { ...env, ...more }, encoding: 'utf8', timeout: 100_000 });
    return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
  };
  const NAMES = { doctor: 'doctor --quick on the staging copy', 'upgrade-plan': 'prod upgrade plan (read-only)', smoke: 'staging smoke check', packs: 'pack compatibility' };
  /** --prepare, really: its output, the PR text, and the result of each check in both. */
  const prepare = (dir, args = [], more = {}) => {
    fs.rmSync(at('body.md'), { force: true });
    const r = release(dir, ['--prepare', ...args], more);
    const body = read(at('body.md'));
    const row = (name) => body.split('\n').find((l) => l.startsWith(`| ${name} |`))?.split(' | ')[1];
    return { ...r, body, top: body.split('## Evidence')[0], results: Object.fromEntries(Object.entries(NAMES).map(([id, name]) => [id, row(name)])) };
  };
  const said = (out) => Object.fromEntries(Object.entries(NAMES).map(([id, name]) => [id, out.split('\n').find((l) => l.startsWith(`  ${name}: `))?.slice(name.length + 4).split(' (')[0]]));
  const good = { doctor: 'ok', 'upgrade-plan': 'ok', smoke: 'ok', packs: 'ok' };
  const none = '<!-- release checks skipped: none -->';

  const org = await install(at('made up'));
  const ws = path.join(org, 'dodd');
  const away = clone(at('elsewhere', 'checkout'));
  const installed = [path.join(org, 'versions'), ws, path.join(org, 'packages')];
  const before = listing(...installed);
  let dry;
  await check('a checkout outside the org layout: --dry-run runs all four checks on the install beside --ws', () => {
    dry = release(away, ['--prepare', '--dry-run', '--ws', ws]);
    assert.equal(dry.status, 0, dry.out);
    assert.deepEqual(said(dry.out), good, dry.out);
    assert.doesNotMatch(dry.out, /will not run|--accept-skipped/);
  });
  await check('the real run says the same, its PR says that no check was skipped, and the staging copy was served', () => {
    fs.rmSync(at('served.txt'), { force: true });
    const r = prepare(away, ['--ws', ws]);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.results, good, r.body);
    assert.ok(r.body.startsWith(none), r.top);
    assert.match(r.body, /<org>[\\/]dodd-core \(versions layout, downloaded release 1\.0\.0\)/);
    const lines = (out) => Object.values(NAMES).slice(0, 3).map((n) => out.split('\n').find((l) => l.startsWith(`  ${n}: `)));
    assert.deepEqual(lines(dry.out), lines(r.out));
    assert.equal(read(at('served.txt')), path.join(org, 'dev/dodd'));
  });
  await check('no check wrote into the installed core, its workspace or its packs', () => {
    assert.ok(before.length > 10);
    assert.deepEqual(listing(...installed), before);
  });
  await check('DODD_HOME leads to the install as --ws does', () => assert.deepEqual(prepare(away, ['--no-smoke'], { DODD_HOME: ws }).results, { ...good, smoke: 'NOT RUN' }));

  // ---------- each check broken once: named at the top, never passed over
  const copy = path.join(org, 'dev/dodd');
  const core = path.join(org, 'versions/dodd-core@1.0.0');
  /** That check is `result`, stands at the top of the PR, and --finish will ask for it when `skipped`. */
  const broken = (id, result, { skipped = false, why = /./, args = ['--no-smoke'] } = {}) => {
    const r = prepare(away, ['--ws', ws, ...args]);
    assert.equal(r.results[id], result, r.body || r.out);
    assert.ok(r.top.includes(NAMES[id]), r.top);
    assert.match(r.out, new RegExp(`note: .*${NAMES[id].replace(/[()]/g, '\\$&')}|    ${id}, `));
    assert.equal(/^<!-- release checks skipped: (.*) -->/.exec(r.body)[1].split(',').includes(id), skipped, r.top);
    assert.match(r.top, why);
    return r;
  };
  await check('doctor finds a fault: named', () => {
    put(path.join(copy, 'doctor-says.txt'), 'FAIL  one check: it broke\n  1 failed, 0 warning(s)');
    try { broken('doctor', 'info'); } finally { fs.rmSync(path.join(copy, 'doctor-says.txt')); }
  });
  await check('doctor breaks off without a result: not checked', () => {
    put(path.join(copy, 'doctor-says.txt'), 'SyntaxError: it broke');
    try { broken('doctor', 'NOT CHECKED', { skipped: true, why: /doctor stopped before its end \(exit 1\)/ }); } finally { fs.rmSync(path.join(copy, 'doctor-says.txt')); }
  });
  await check('a changed file in the installed core: the upgrade plan fails and is named', () => changed(path.join(core, 'CHANGELOG.md'), 'edited', () => broken('upgrade-plan', 'FAILED')));
  await check('an installed core that cannot be read: upgrade plan and packs are not checked, said before anything else', () => changed(path.join(core, RECEIPT_FILE), '{}', () => {
    const r = broken('upgrade-plan', 'NOT CHECKED', { skipped: true, why: /its install receipt cannot be read/ });
    assert.equal(r.results.packs, 'NOT CHECKED');
    const top = r.out.split('== Preconditions')[0];
    assert.match(top, /3 of the 4 checks of the install will not run/);
    for (const id of ['upgrade-plan', 'smoke', 'packs']) assert.match(top, new RegExp(`^  ${id}, .*: .+`, 'm'));
  }));
  await check('the staging dashboard does not start: smoke fails and is named', () => {
    put(path.join(copy, 'next-breaks'), '');
    try { broken('smoke', 'FAILED', { args: [] }); } finally { fs.rmSync(path.join(copy, 'next-breaks')); }
  });
  // Windows has no signal to send here: kill() ends the process at once.
  if (process.platform !== 'win32') for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) await check(`${signal} during the smoke check ends the staging dashboard`, async () => {
    fs.rmSync(at('next.pid'), { force: true });
    const wait = async (ready) => { for (let i = 0; i < 150 && !ready(); i++) await new Promise((r) => setTimeout(r, 100)); return ready(); };
    put(path.join(copy, 'next-hangs'), '');
    let pid = 0;
    try {
      const run = spawn(process.execPath, [cli, '1.1.0', '--prepare', '--dry-run', '--ws', ws, '--dir', away, '--repo', 'o/r'], { cwd: away, env, stdio: 'ignore' });
      assert.ok(await wait(() => (pid = Number(read(at('next.pid'))))), 'the dashboard did not start');
      const ended = new Promise((r) => run.on('exit', r));
      run.kill(signal);
      assert.equal(await ended, code);
      assert.ok(await wait(() => !staging.pidAlive(pid)), 'the dashboard still runs');
      assert.ok(!fs.existsSync(path.join(copy, staging.SERVING_FILE)), 'its serving record is left');
    } finally {
      fs.rmSync(path.join(copy, 'next-hangs'));
      if (pid && staging.pidAlive(pid)) process.kill(pid);
    }
  });
  await check('staging.mjs refuses to start: smoke did not run, and the record of the other dashboard stays', () => {
    const other = path.join(copy, staging.SERVING_FILE);
    put(other, { pid: process.pid, childPid: process.pid, core: at('other'), port: port + 1 });
    try {
      broken('smoke', 'NOT RUN', { skipped: true, why: /did not start the dashboard/, args: [] });
      assert.ok(fs.existsSync(other), 'the record is gone');
    } finally {
      fs.rmSync(other, { force: true });
    }
  });
  await check('another program takes the port while doctor runs: its answer is no smoke check', async () => {
    const doctor = path.join(away, 'ops/scripts/doctor.mjs');
    put(at('other.mjs'), `import http from 'node:http'; http.createServer((q, r) => r.end('ok')).listen(${port}, '127.0.0.1');`);
    git(away, 'update-index', '--assume-unchanged', 'ops/scripts/doctor.mjs');
    let pid = 0;
    try {
      fs.writeFileSync(doctor, `import fs from 'node:fs'; import http from 'node:http'; import { spawn } from 'node:child_process';
        const c = spawn(process.execPath, [process.env.TEST_ROOT + '/other.mjs'], { detached: true, stdio: 'ignore' }); c.unref(); fs.writeFileSync(process.env.TEST_ROOT + '/other.pid', String(c.pid));
        const up = () => new Promise((r) => http.get('http://127.0.0.1:${port}', () => r(true)).on('error', () => r(false)));
        while (!await up()) await new Promise((r) => setTimeout(r, 50));
        console.log('  0 failed, 0 warning(s)'); process.exit(0);`);
      broken('smoke', 'NOT RUN', { skipped: true, args: [] });
      pid = Number(read(at('other.pid')));
      assert.ok(staging.pidAlive(pid), 'the other program was ended');
    } finally {
      git(away, 'update-index', '--no-assume-unchanged', 'ops/scripts/doctor.mjs');
      git(away, 'checkout', '-q', '--', 'ops/scripts/doctor.mjs');
      if (pid ||= Number(read(at('other.pid')))) process.kill(pid);
    }
    for (let i = 0; i < 50 && staging.pidAlive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  });
  await check('--no-smoke is a skipped check like any other', () => broken('smoke', 'NOT RUN', { skipped: true, why: /`--no-smoke`/ }));
  await check('no staging copy: doctor and smoke did not run', () => changed(path.join(copy, '.dodd/staging.json'), null, () => {
    broken('doctor', 'NOT RUN', { skipped: true, why: /no staging copy at <staging copy>/, args: [] });
    broken('smoke', 'NOT RUN', { skipped: true, args: [] });
  }));
  await check('a staging copy of another workspace: doctor and smoke did not run', () => {
    const theirs = at('theirs/dev/dodd');
    fs.cpSync(copy, theirs, { recursive: true });
    const say = (from) => put(path.join(theirs, '.dodd/staging.json'), { from });
    say(at('theirs/dodd'));
    assert.deepEqual(prepare(away, ['--ws', ws, '--staging', theirs]).results, { ...good, doctor: 'NOT RUN', smoke: 'NOT RUN' });
    say(ws);
    assert.equal(prepare(away, ['--ws', ws, '--staging', theirs, '--no-smoke']).results.doctor, 'ok');
  });
  await check('the port is in use: smoke did not run, the other program and its record stay', async () => {
    const other = path.join(copy, staging.SERVING_FILE);
    put(at('busy.mjs'), `import http from 'node:http'; http.createServer((q, r) => r.end('ok')).listen(${port}, '127.0.0.1', () => console.log('up'));`);
    const run = spawn(process.execPath, [at('busy.mjs')], { stdio: ['ignore', 'pipe', 'ignore'] });
    const ended = new Promise((r) => run.on('exit', r));
    await new Promise((r) => run.stdout.once('data', r));
    put(other, { pid: run.pid, childPid: run.pid, core: at('other'), port });
    try {
      broken('smoke', 'NOT RUN', { skipped: true, why: /port \d+ is in use/, args: [] });
      assert.ok(staging.pidAlive(run.pid) && fs.existsSync(other));
    } finally {
      fs.rmSync(other, { force: true });
      run.kill();
      await ended;
    }
  });
  await check('no Next in the checkout: smoke did not run, and nothing is installed there', async () => {
    const next = path.join(away, 'apps/control-plane/node_modules/next');
    fs.renameSync(next, `${next}.kept`);
    try { broken('smoke', 'NOT RUN', { skipped: true, why: /no node_modules/, args: [] }); } finally { fs.renameSync(`${next}.kept`, next); }
  });
  await check('a workspace without dodd.config.yaml: the pack check did not run', () => changed(path.join(ws, 'dodd.config.yaml'), null, () => broken('packs', 'NOT RUN', { skipped: true, why: /no workspace with a dodd\.config\.yaml/ })));
  await check('a check that failed for one part and could not check another counts as skipped', () => {
    const rows = [{ ...flow.evidence(NAMES.packs, 'failed', 'one'), unchecked: true }, flow.evidence(NAMES.smoke, 'failed', 'two')];
    assert.deepEqual(flow.skippedChecks(rows).map((s) => s.id), ['packs']);
  });
  await check('the PR names neither the workspace folder nor the real path behind a link', () => {
    const other = at('named');
    fs.mkdirSync(other);
    fs.symlinkSync(path.join(org, 'dodd-core'), path.join(other, 'dodd-core'), 'junction');
    fs.cpSync(ws, path.join(other, 'acmecorp'), { recursive: true });
    fs.cpSync(copy, path.join(other, 'dev/acmecorp'), { recursive: true });
    fs.symlinkSync(other, at('by-link'), 'junction');
    put(path.join(other, 'dev/acmecorp/doctor-says.txt'), `Error: cannot open ${path.join(other, 'dev/acmecorp/x')}`);
    const r = prepare(away, ['--no-smoke', '--ws', at('by-link/acmecorp')], { LEAK_SCAN_DENYLIST: 'acmecorp' });
    assert.equal(r.status, 0, r.out);
    assert.match(r.top, /cannot open <staging copy>[\\/]x/);
    assert.ok(!r.body.includes('acmecorp') && !r.body.includes(root), r.body);
  });
  await check('a pack that fits no release: named', () => changed(path.join(org, 'packages/gateway/dodd.pack.yaml'),
    JSON.stringify({ schema: 'dodd.pack/1', id: 'gateway', version: '1.0.0', packApi: 1, host: { core: '<1.1.0' }, contributions: [] }), () => broken('packs', 'FAILED')));

  await check('a pack check that breaks off: --finish asks for it', () => changed(path.join(ws, 'dodd.config.yaml'), 'moduleRoots: [\n  bad: yaml: here\n',
    () => broken('packs', 'FAILED', { skipped: true, why: /could not inspect pack inputs/ })));

  // ---------- where the install is
  const options = ['--installed-core', path.join(org, 'dodd-core'), '--staging', copy];
  const lone = at('lone', 'work');
  fs.cpSync(ws, lone, { recursive: true });
  await check('a workspace with nothing beside it: every check says so, and the two options lead to the folders', async () => {
    const r = prepare(away, ['--ws', lone]);
    assert.deepEqual(r.results, { doctor: 'NOT RUN', 'upgrade-plan': 'NOT RUN', smoke: 'NOT RUN', packs: 'NOT RUN' }, r.body);
    assert.match(r.top, /--installed-core <folder> names another/);
    put(path.join(lone, 'dodd.config.yaml'), 'moduleRoots: []\n');
    const named = prepare(away, ['--ws', lone, ...options]);
    assert.deepEqual(named.results, { ...good, packs: 'skipped' }, named.out);
    assert.ok(named.body.startsWith(none), 'no packs installed is no skipped check');
  });
  await check('a folder that is not what an option says stops --prepare before anything', () => {
    for (const [args, message] of [[['--ws', at('nowhere')], /not a Dodd workspace/], [['--ws', ws, '--installed-core', at('nowhere')], /does not exist/],
      [['--ws', ws, '--staging', ws], /not a staging copy/]]) {
      const r = release(away, ['--prepare', ...args]);
      assert.equal(r.status, 2, r.out);
      assert.match(r.out, message);
      assert.doesNotMatch(r.out, /== Preconditions/);
    }
  });
  await check('nothing installed: nothing to check, nothing to name', () => {
    const r = prepare(away);
    assert.deepEqual(r.results, { doctor: 'skipped', 'upgrade-plan': 'skipped', smoke: 'skipped', packs: 'skipped' }, r.body);
    assert.ok(r.body.startsWith(none), r.top);
    assert.doesNotMatch(r.out, /will not run|--accept-skipped/);
  });
  await check('an install on this computer and no word where: every check did not run', () => {
    put(at('home/.dodd/installs.json'), { schema: 'dodd.installs/1', default: org, installs: [{ org, workspace: ws }] });
    try {
      const r = prepare(away);
      assert.deepEqual(Object.values(r.results), Array(4).fill('NOT RUN'), r.body);
      assert.match(r.top, /Name its workspace with --ws <workspace>/);
    } finally {
      fs.rmSync(at('home/.dodd'), { recursive: true });
    }
  });
  await check('a DODD_HOME that is no workspace: every check did not run', () => assert.match(prepare(away, [], { DODD_HOME: at('nowhere') }).top, /DODD_HOME names no Dodd workspace/));
  await check('a list of installs that cannot be read: every check did not run', () => {
    put(at('home/.dodd/installs.json'), '{ broken');
    try {
      const r = prepare(away);
      assert.deepEqual(Object.values(r.results), Array(4).fill('NOT RUN'), r.body);
      assert.match(r.top, /the list of installs on this computer cannot be read/);
    } finally {
      fs.rmSync(at('home/.dodd'), { recursive: true });
    }
  });
  await check('--staging alone names no install: every check did not run, and none is passed over', () => {
    const r = prepare(away, ['--staging', copy]);
    assert.deepEqual(Object.values(r.results), Array(4).fill('NOT RUN'), r.body);
    assert.match(r.top, /--staging alone does not say which install/);
  });
  await check('the dry run finds a private word that the PR would carry, before anything is pushed', () => {
    put(path.join(copy, 'doctor-says.txt'), 'FAIL  one check: privateword\n  1 failed, 0 warning(s)');
    try {
      const r = release(away, ['--prepare', '--dry-run', '--ws', ws, '--no-smoke'], { LEAK_SCAN_DENYLIST: 'privateword' });
      assert.equal(r.status, 2, r.out);
      assert.match(r.out, /the leak scan refuses what the release PR would say about this install/);
    } finally { fs.rmSync(path.join(copy, 'doctor-says.txt')); }
  });
  await check('an installed core with a name of its own, and a path before a full stop: not in the PR', () => {
    const own = path.join(org, 'acmecorp-core');
    fs.symlinkSync(path.join(org, 'dodd-core'), own, 'junction');
    put(path.join(at('named'), 'dev/acmecorp/doctor-says.txt'), `FAIL  one check: cannot read ${at('named', 'dev/acmecorp')}. Try again\n  1 failed, 0 warning(s)`);
    try {
      const r = prepare(away, ['--no-smoke', '--ws', at('named/acmecorp'), '--installed-core', own]);
      assert.match(r.body, /cannot read <staging copy>\. Try again/);
      assert.ok(!r.body.includes('acmecorp'), r.body);
    } finally { fs.rmSync(own); }
  });
  await check('a clone that is only called dodd-core does not hide the install of the workspace', () => {
    const L = staging.installOf(clone(at('repos', 'dodd-core')), ws);
    assert.deepEqual([L.inOrg, L.prodCore, L.stagingWs], [false, path.join(org, 'dodd-core'), copy]);
    const fromCopy = staging.installOf(away, copy);
    assert.deepEqual([fromCopy.prodWs, fromCopy.stagingWs], [ws, copy]);
  });
  await check('a clone in a folder called dev, and a worktree of a clone called dodd-core, do not hide the install', () => {
    const dev = clone(at('code', 'dev', 'dodd-core'));
    for (const [args, more] of [[['--ws', ws], {}], [[], { DODD_HOME: ws }]]) assert.deepEqual(prepare(dev, ['--no-smoke', ...args], more).results, { ...good, smoke: 'NOT RUN' });
    const base = clone(at('trees', 'dodd-core'));
    git(base, 'checkout', '-q', 'main');
    git(base, 'worktree', 'add', '-q', at('tree'), 'stage');
    put(at('home/.dodd/installs.json'), { schema: 'dodd.installs/1', default: org, installs: [{ org, workspace: ws }] });
    try {
      for (const dir of [dev, at('tree')]) assert.deepEqual(Object.values(prepare(dir).results), Array(4).fill('NOT RUN'), dir);
    } finally {
      fs.rmSync(at('home/.dodd'), { recursive: true });
    }
  });
  await check('staging start --copy: any clone but the installed core', () => {
    const L = staging.installOf(away, ws);
    assert.equal(staging.servingCore(L, away, away, { anyClone: true }).core, away);
    assert.match(staging.servingCore(L, away, away).error, /not to the dev clone/);
    assert.equal(staging.servingCore(L, away, undefined, { anyClone: true }).core, away, 'without --core');
    const beside = staging.layoutOf(away, undefined, { org, staging: path.join(org, 'try') });
    assert.equal(staging.servingCore(beside, away, undefined, { anyClone: true }).core, away, 'a copy beside the installed core');
    const single = { ...L, prodCore: away };
    assert.match(staging.servingCore(single, away, undefined, { anyClone: true }).error, /is the prod core/);
    assert.match(staging.servingCore(single, away, away, { anyClone: true }).error, /is the prod core/);
  });

  await check('staging stop --copy ends what start --copy started, in a folder outside the org', async () => {
    const far = at('far', 'copy');
    fs.cpSync(copy, far, { recursive: true });
    put(path.join(far, 'dodd.config.yaml'), 'moduleRoots: []\n');
    const args = ['--org', org, '--ws', ws, '--copy', far, '--port', String(port)];
    const record = path.join(far, staging.SERVING_FILE);
    const run = spawn(process.execPath, [path.join(here, 'staging.mjs'), 'start', '--core', away, ...args], { cwd: away, env, stdio: 'ignore' });
    const ended = new Promise((r) => run.on('exit', r));
    let next = 0;
    try {
      for (let i = 0; i < 150 && !(next = staging.readServing(far)?.childPid ?? 0); i++) await new Promise((r) => setTimeout(r, 100));
      const up = async () => { try { return (await fetch(`http://127.0.0.1:${port}/`)).ok; } catch { return false; } };
      for (let i = 0; i < 100 && !await up(); i++) await new Promise((r) => setTimeout(r, 100));
      const r = spawnSync(process.execPath, [path.join(here, 'staging.mjs'), 'stop', ...args], { cwd: away, env, encoding: 'utf8', timeout: 60_000 });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      await ended;
      assert.ok(!staging.pidAlive(next), 'the dashboard still runs');
      assert.ok(!fs.existsSync(record), 'its record is left');
    } finally {
      for (const pid of [run.pid, next]) if (staging.pidAlive(pid)) process.kill(pid);
    }
  });

  await check('staging stop --copy with a folder that is no staging copy: refused, and nothing is written there', () => {
    // A claim that cannot be read: stop would tell whichever background start runs for that workspace to end.
    put(path.join(ws, '.dodd/run/background.json'), '{');
    const was = listing(ws);
    try {
      const r = spawnSync(process.execPath, [path.join(here, 'staging.mjs'), 'stop', '--org', org, '--copy', ws, '--port', String(port)], { cwd: away, env, encoding: 'utf8', timeout: 60_000 });
      assert.match(r.stderr, /is not a staging copy/);
      assert.equal(r.status, 2);
      assert.deepEqual(listing(ws), was);
    } finally {
      fs.rmSync(path.join(ws, '.dodd/run'), { recursive: true });
    }
  });

  // ---------- the org layout: as before, without any option
  await check('in the org layout all four checks run without an option', async () => {
    const inside = await install(at('org'));
    const dev = clone(path.join(inside, 'dev/dodd-core'));
    const r = prepare(dev);
    assert.deepEqual(r.results, good, r.out);
    assert.ok(r.body.startsWith(none), r.top);
    assert.equal(read(at('served.txt')), path.join(inside, 'dev/dodd'));
  });

  await check('a dev clone with an install of its own, and a workspace somewhere else: never its own install', () => {
    const dev = at('org/dev/dodd-core');
    const L = staging.installOf(dev, lone);
    assert.deepEqual([L.inOrg, L.prodWs, L.prodCore], [false, lone, at('lone/dodd-core')]);
    assert.deepEqual(prepare(dev, ['--ws', lone, '--no-smoke']).results, { doctor: 'NOT RUN', 'upgrade-plan': 'NOT RUN', smoke: 'NOT RUN', packs: 'NOT RUN' });
  });
  await check('DODD_HOME is the staging copy, from the dev clone: the installed packs are looked at, not the ones in dev', () =>
    changed(at('org/packages/gateway/dodd.pack.yaml'), JSON.stringify({ schema: 'dodd.pack/1', id: 'gateway', version: '1.0.0', packApi: 1, host: { core: '<1.1.0' }, contributions: [] }), () =>
      assert.equal(prepare(at('org/dev/dodd-core'), ['--no-smoke'], { DODD_HOME: at('org/dev/dodd') }).results.packs, 'FAILED')));

  await check('from the dev clone, its own workspace named through a link, or by the real folder behind one: found', () => {
    const inside = at('org');
    const moved = at('data');
    fs.mkdirSync(moved);
    fs.symlinkSync(path.join(inside, 'dodd'), at('data/dodd'), 'junction');
    const L = staging.installOf(path.join(inside, 'dev/dodd-core'), at('data/dodd'));
    assert.deepEqual([L.inOrg, L.prodWs, L.prodCore], [true, path.join(inside, 'dodd'), path.join(inside, 'dodd-core')]);
    fs.rmSync(at('data/dodd'));
    fs.renameSync(path.join(inside, 'dodd'), at('data/dodd'));
    fs.symlinkSync(at('data/dodd'), path.join(inside, 'dodd'), 'junction');
    try {
      const real = staging.installOf(path.join(inside, 'dev/dodd-core'), at('data/dodd'));
      assert.deepEqual([real.inOrg, real.prodWs, real.stagingWs], [true, path.join(inside, 'dodd'), path.join(inside, 'dev/dodd')]);
    } finally {
      fs.rmSync(path.join(inside, 'dodd'));
      fs.renameSync(at('data/dodd'), path.join(inside, 'dodd'));
    }
  });
  await check('in the org layout, a workspace that is not called dodd: the checklist names it', () => {
    const inside = at('org');
    fs.cpSync(path.join(inside, 'dodd'), path.join(inside, 'other'), { recursive: true });
    fs.cpSync(path.join(inside, 'dev/dodd'), path.join(inside, 'dev/other'), { recursive: true });
    const line = (r) => r.body.split('\n').find((l) => l.includes('Test it on staging'));
    assert.match(line(prepare(path.join(inside, 'dev/dodd-core'), ['--no-smoke', '--ws', path.join(inside, 'other')])), /refresh --org "<org>" --ws "<workspace>", .* --copy "<staging copy>"/);
    assert.match(line(prepare(path.join(inside, 'dev/dodd-core'), ['--no-smoke'])), /staging\.mjs refresh, then/);
  });

  // ---------- --finish
  git(seed, 'fetch', '-q', at('origin.git'), 'stage');
  git(seed, 'merge', '-q', '--no-ff', '-m', 'Merge the release', 'FETCH_HEAD');
  git(seed, 'push', '-q', at('origin.git'), 'main');
  const merge = git(seed, 'rev-parse', 'HEAD');
  const merged = (body, oid = merge) => put(at('merged.json'), [{ number: 8, url: 'u8', body: '', mergeCommit: { oid: first } }, { number: 9, url: 'https://example.test/pull/9', body, mergeCommit: { oid } }]);
  const tagged = () => git(at('origin.git'), 'tag', '-l', 'v1.1.0') === 'v1.1.0';
  const text = (ids) => flow.releasePrBody({ version: '1.1.0', releaseCommit: 'abcdef123456', rows: Object.entries(NAMES).map(([id, name]) => flow.evidence(name, ids.includes(id) ? 'not run' : 'ok', 'a reason')) });
  const finish = (...args) => release(away, ['--finish', ...args]);
  const refused = (r, ...ids) => {
    assert.equal(r.status, 2, r.out);
    for (const id of Object.keys(NAMES)) assert.equal(r.out.includes(`  - ${id}, ${NAMES[id]}`), ids.includes(id), `${id}: ${r.out}`);
    assert.ok(!tagged(), 'it was tagged');
  };
  await check('--finish with a skipped check: refused, names it and the command; --dry-run too', () => {
    merged(text(['smoke']));
    for (const r of [finish(), finish('--dry-run')]) {
      refused(r, 'smoke');
      assert.match(r.out, /release\.mjs 1\.1\.0 --finish --accept-skipped smoke/);
    }
  });
  await check('--finish with a flag for another check: refused', () => refused(finish('--accept-skipped', 'doctor'), 'smoke'));
  await check('--finish with a flag for one of two: refused for the other', () => {
    merged(text(['doctor', 'packs']));
    refused(finish('--accept-skipped', 'doctor'), 'packs');
  });
  await check('--finish with an unknown name, and --accept-skipped with --prepare: refused', () => {
    assert.match(finish('--accept-skipped', 'smoek').out, /no such check. The checks are doctor, upgrade-plan, smoke, packs/);
    assert.match(release(away, ['--prepare', '--accept-skipped', 'smoke']).out, /goes with --finish/);
  });
  await check('a PR from before this change: refused with the way through, which works', () => {
    merged(text([]).split('\n').slice(2).join('\n'));
    const r = finish();
    refused(r, ...Object.keys(NAMES));
    assert.match(r.out, /An older release\.mjs opened it/);
    const flagText = /--accept-skipped (\S+)/.exec(r.out)[1];
    const through = finish('--dry-run', '--accept-skipped', flagText);
    assert.equal(through.status, 0, through.out);
  });
  await check('the line counts only at the top, also with Windows line ends', () => {
    assert.deepEqual(flow.skippedInBody(text(['smoke']).replace(/\n/g, '\r\n')), ['smoke']);
    assert.deepEqual(flow.skippedInBody(text([])), []);
    assert.equal(flow.skippedInBody(`An old text\n\n## Evidence\n\n${none}\n`), null);
    assert.equal(flow.skippedInBody('<!-- release checks skipped: other -->'), null);
  });
  await check('--finish that cannot read the PR, or finds none for the merge: refused', () => {
    merged(text([]), first);
    refused(finish(), ...Object.keys(NAMES));
    const down = release(away, ['--finish'], { STUB_GH_DOWN: '1' });
    assert.equal(down.status, 2);
    assert.match(down.out, /could not read the merged release PR \(gh is down\)/);
  });
  await check('--finish with no skipped check goes on without a flag', () => {
    merged(text([]));
    const r = finish('--dry-run');
    assert.equal(r.status, 0, r.out);
  });
  await check('--finish with the flag that names the check: goes on, says so, and tags', () => {
    merged(text(['smoke']));
    const r = finish('--accept-skipped', 'smoke');
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /going on without these checks, as --accept-skipped says: smoke/);
    assert.ok(tagged());
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
assert.deepEqual(failures, [], `${failures.length} of ${count} release-checks cases failed`);
if (alone) console.log(`${count} release-checks cases passed`);
