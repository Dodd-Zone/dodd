#!/usr/bin/env node
// Self-test for the update transaction through upgrade.mjs (v0.52 E+F contract 4.3 to 4.6; F3, F4):
// prepare fails before anything stops (T1, T2); a pack-only update and a phased core update commit;
// a failed migration run rolls back (V3), and so does a pack the gate holds after the switch (V2); a crash in the switch and one in the rollback are repaired
// by --recover, and a second recovery changes nothing (T4, T5 through the command); a pack the owner
// turned off stays off; the single-checkout layout fast-forwards and resets (D24); release artifacts
// (part 4: update-acceptance.mjs --artifacts) update, roll back across kinds and recover from a crash at each step.
// Part 5: --allow-stopped with pinned packs, and the lock file after an update, a failure, a crash and a rollback.
// Disposable folders under the OS temp folder, local bare repos as origins, an ephemeral port.
//
//   node ops/scripts/upgrade-txn.selftest.mjs

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { flipLink, prepareVersion, readState, samePath, writeState } from './lib/versions.mjs';
import { freePort as pickPort } from './lib/free-port.mjs';
import { readRecord } from './lib/migrations.mjs';
import { dashboardOnTo } from './lib/upgrade-txn.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed += 1;
  else failed += 1;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `  (${String(detail).slice(0, 1500)})` : ''}`);
};
// The caller's DODD_* switches are not part of what is tested here.
for (const k of Object.keys(process.env)) if (k.startsWith('DODD_') && !k.startsWith('DODD_SELFTEST_')) delete process.env[k];
const partArg = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : null;
// For the check of the summary below: no part runs its checks, each only ends as this JSON says ({ "3": ["its last line", 7] }).
const endsArg = process.argv.includes('--ends') ? process.argv[process.argv.indexOf('--ends') + 1] : null;
if (!partArg) {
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
    const m = /^upgrade-txn selftest: (\d+)\/(\d+) passed/.exec(last);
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
  console.log(`upgrade-txn selftest: ${totalPassed}/${totalPassed + totalFailed} passed (${process.platform}/${process.arch})`);
  process.exit(totalFailed || runs.some((r) => r.code !== 0) ? 1 : 0);
}
if (endsArg) {
  const [line, code] = JSON.parse(endsArg)[partArg] ?? ['upgrade-txn selftest: 1/1 passed', 0];
  console.log(line);
  process.exit(code);
}
const want = (p) => partArg === 'all' || partArg === p;
// Part 2 pins packs as releases, which needs their exact bytes: it runs with the default of Git for Windows on every system.
if (partArg === '2') Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'true' });

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `dodd-upgrade-txn-${partArg}-`)));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
const env = { ...process.env, DODD_NO_BROWSER: '1' };
for (const k of ['DODD_HOME', 'JARVIS_HOME', 'DODD_UPGRADE_FAULT']) delete env[k];
const LINK = process.platform === 'win32' ? 'junction' : 'dir';
// Links into this checkout's node_modules: removed by themselves before the temp tree, never followed.
const outward = [];

const MCP_OK = [
  "import readline from 'node:readline';",
  "const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');",
  "readline.createInterface({ input: process.stdin }).on('line', (l) => {",
  '  let m; try { m = JSON.parse(l); } catch { return; }',
  "  if (m.id === 1) send({ id: 1, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } } });",
  "  if (m.id === 2) send({ id: 2, result: { tools: [{ name: 'fixture_tool' }] } });",
  '});',
].join('\n') + '\n';
const migrateStub = (code) => `console.log('fixture migrate');\nprocess.exit(${code});\n`;

/** A core checkout carrying this branch's updater and stubs for what a new release runs. */
function coreFixture(dir) {
  const scripts = path.join(dir, 'ops', 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  for (const f of ['upgrade.mjs', 'update.mjs', 'packs.mjs', 'adapter-action.mjs']) fs.copyFileSync(path.join(CORE, 'ops', 'scripts', f), path.join(scripts, f));
  fs.cpSync(path.join(CORE, 'ops', 'scripts', 'lib'), path.join(scripts, 'lib'), { recursive: true });
  fs.cpSync(path.join(CORE, 'packages', 'core-lib', 'src'), path.join(dir, 'packages', 'core-lib', 'src'), { recursive: true });
  fs.copyFileSync(path.join(CORE, 'packages', 'core-lib', 'package.json'), path.join(dir, 'packages', 'core-lib', 'package.json'));
  put(dir, 'ops/scripts/migrate.mjs', migrateStub(0));
  // Ends the made-up dashboard that wrote its number into the workspace; with none, there is nothing to stop.
  put(dir, 'apps/control-plane/stop-running.mjs', "import fs from 'node:fs';\ntry { process.kill(Number(fs.readFileSync(process.argv[process.argv.indexOf('--ws') + 1] + '/fake.pid', 'utf8'))); } catch { /* none */ }\n");
  put(dir, 'ops/scripts/doctor.mjs', "console.log('0 failed, 0 warning(s), 1 ok');\n");
  put(dir, 'services/mcp/bin/dodd-mcp.mjs', MCP_OK);
  put(dir, 'packages/job-config/package.json', '{}');
  put(dir, '.gitignore', 'node_modules\n');
  put(dir, 'CHANGELOG.md', '# Changelog\n\n## 1.0.0 (2026-01-01)\n');
}
const setVersion = (dir, version) => {
  const pkg = path.join(dir, 'package.json');
  const old = fs.existsSync(pkg) ? JSON.parse(fs.readFileSync(pkg, 'utf8')) : { name: path.basename(dir) };
  fs.writeFileSync(pkg, JSON.stringify({ ...old, version }));
};
/** Commit every change plus `edits` as release v<version> on the current branch. */
function release(dir, version, edits = {}) {
  for (const [f, t] of Object.entries(edits)) put(dir, f, t);
  setVersion(dir, version);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `Release ${version}`);
  git(dir, 'tag', `v${version}`);
}
function initRepo(dir) {
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'commit.gpgsign', 'false');
}
const manifest = (version, extra = {}) => JSON.stringify({ schema: 'dodd.pack/1', id: 'fixture-pack', version, packApi: 1, host: { core: '>=1.0.0 <2.0.0' }, contributions: [], ...extra });
const freePort = async () => String(await pickPort());
const isListening = (port) => new Promise((resolve) => { const c = net.connect(Number(port), '127.0.0.1'); c.once('connect', () => { c.destroy(); resolve(true); }); c.once('error', () => resolve(false)); });
const journals = (ws) => {
  const dir = path.join(ws, '.dodd', 'updates', 'txn');
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort().map((id) => JSON.parse(fs.readFileSync(path.join(dir, id, 'journal.json'), 'utf8'))) : [];
};
const last = (ws) => journals(ws).at(-1) ?? {};
const tail = (r) => {
  const signal = r.signal ? ` (signal ${r.signal})` : '';
  const error = r.error ? ` (${r.error.code ?? r.error.name}: ${r.error.message})` : '';
  return `exit ${r.status ?? 'none'}${signal}${error}: ${r.stderr?.slice(-700) ?? ''} ${r.stdout?.slice(-500) ?? ''}`;
};

try {
  const port = await freePort();

  // ---------- the summary of this test names a part that ends badly ----------
  if (want('1')) {
    const ends = (parts) => spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--ends', JSON.stringify(parts)], { encoding: 'utf8', windowsHide: true });
    const good = ends({});
    check('five parts that end well are a green run', good.status === 0 && good.stdout.trim() === `upgrade-txn selftest: 5/5 passed (${process.platform}/${process.arch})`, good.stdout + good.stderr);
    const late = ends({ 3: ['upgrade-txn selftest: 1/1 passed', 7] });
    check('a part that prints its last line and still ends with an error code is named', late.status === 1 && /^FAIL part 3 printed its last line and then ended with exit code 7$/m.test(late.stdout) && /upgrade-txn selftest: 5\/6 passed/.test(late.stdout), late.stdout + late.stderr);
    const red = ends({ 2: ['FAIL made up\nupgrade-txn selftest: 1/2 passed', 1] });
    check('a part with a failed check is not counted twice', red.status === 1 && !/^FAIL part/m.test(red.stdout) && /upgrade-txn selftest: 5\/6 passed/.test(red.stdout), red.stdout + red.stderr);
    const early = ends({ 4: ['OK   made up', 0] });
    check('a part without its last line is named', early.status === 1 && /^FAIL part 4 ended without its last line \(exit code 0\)$/m.test(early.stdout), early.stdout + early.stderr);
  }

  // ---------- the versions layout ----------
  if (want('1') || want('2')) {
  const initCore = want('1') ? '1.0.0' : '1.3.0';
  const initPack = want('1') ? '0.1.0' : '0.4.0';
  const org = path.join(TMP, 'org');
  const V = path.join(org, 'versions');
  const coreSrc = path.join(TMP, 'src', 'dodd-core');
  const packSrc = path.join(TMP, 'src', 'p');
  coreFixture(coreSrc);
  initRepo(coreSrc);
  release(coreSrc, initCore);
  put(packSrc, 'modules/pm/dodd.module.yaml', 'name: pm\n');
  const namedFile = 'modules/pm/\u0576\u0577\u0578\u0582\u0574 1.md'; // Armenian, with a space
  put(packSrc, namedFile, 'note\n');
  initRepo(packSrc);
  release(packSrc, initPack, { 'dodd.pack.yaml': manifest(initPack) });
  const repos = {};
  for (const [name, link, version] of [['dodd-core', path.join(org, 'dodd-core'), initCore], ['p', path.join(org, 'packages', 'p'), initPack]]) {
    const store = path.join(V, `${name}.git`);
    git(TMP, 'clone', '-q', '--bare', path.join(TMP, 'src', name), store);
    repos[name] = { link, store, current: version, previous: null };
  }
  writeState(V, { repos });
  fs.mkdirSync(path.join(org, 'packages'));
  // The dependencies pnpm installs in prod: each core folder that runs its packs.mjs check needs them.
  const ready = (dir) => {
    for (const [pkg, f] of [['job-config', 'src'], ['job-config', 'node_modules'], ['core-lib', 'node_modules']]) { const link = path.join(dir, 'packages', pkg, f); flipLink(link, path.join(CORE, 'packages', pkg, f)); outward.push(link); }
    return dir;
  };
  const prepareCore = (version) => ready(prepareVersion(V, { name: 'dodd-core', store: repos['dodd-core'].store }, version));
  flipLink(repos['dodd-core'].link, prepareCore(initCore));
  flipLink(repos.p.link, prepareVersion(V, { name: 'p', store: repos.p.store }, initPack));
  const ws = path.join(org, 'dodd');
  put(ws, 'content/.keep', '');
  put(ws, 'dodd.config.yaml', 'moduleRoots:\n  - ../packages/p/modules\n');
  const upgrade = path.join(repos['dodd-core'].link, 'ops', 'scripts', 'upgrade.mjs');
  const up = (args, extra = {}) => spawnSync(process.execPath, [upgrade, '--ws', ws, '--port', port, ...args], { encoding: 'utf8', env: { ...env, ...extra } });
  const plan = () => { const r = up(['--check', '--json']); return r.status === 0 ? JSON.parse(r.stdout) : { error: tail(r) }; };
  const at = (name, version) => samePath(repos[name].link, path.join(V, `${name}@${version}`));
  const current = () => { try { return JSON.parse(fs.readFileSync(path.join(ws, '.dodd', 'updates', 'selections', 'current.json'), 'utf8')); } catch { return null; } };

  if (want('1')) {

  // T2: the to-core's gate holds a planned pack (its platform): refused in prepare, nothing switched.
  release(packSrc, '0.2.0', { 'dodd.pack.yaml': manifest('0.2.0', { platforms: [process.platform === 'win32' ? 'linux' : 'win32'] }) });
  const p2 = plan();
  const t2 = up(['--yes', '--expected-plan', p2.planId]);
  check('T2: a candidate the to-core\'s gate holds is refused in prepare; the journal is abandoned and no link moved',
    p2.packs?.[0]?.target === '0.2.0' && t2.status === 2 && /does not accept the planned selection: pack fixture-pack/.test(t2.stderr) && last(ws).state === 'abandoned' && at('p', '0.1.0'), tail(t2));

  // A pack-only update: one committed transaction, the core unchanged.
  release(packSrc, '0.3.0', { 'dodd.pack.yaml': manifest('0.3.0') });
  const p3 = plan();
  const b = up(['--yes', '--expected-plan', p3.planId]);
  const bj = last(ws);
  check('a pack-only update commits one transaction: the pack link moves, the core stays',
    b.status === 0 && bj.state === 'committed' && bj.kind === 'update' && at('p', '0.3.0') && at('dodd-core', '1.0.0'), tail(b));
  check('the commit saves the selections and state.json', current()?.txn === bj.id && current().repos.find((r) => r.name === 'p')?.version === '0.3.0' &&
    readState(V).repos.p.current === '0.3.0' && readState(V).repos.p.previous === '0.1.0', JSON.stringify(current()));

  // T1: the new core's MCP server does not start: prepare fails while the dashboard still runs.
  release(coreSrc, '1.1.0', { 'services/mcp/bin/dodd-mcp.mjs': 'process.exit(3);\n' });
  const dashboard = net.createServer((s) => s.on('error', () => {}).end());
  await new Promise((resolve) => dashboard.listen(Number(port), '127.0.0.1', resolve));
  try {
    const p11 = plan();
    const t1 = up(['--phase', 'prepare', '--expected-plan', p11.planId]);
    check('T1: a failed smoke test ends prepare before anything stops: the dashboard still listens, no link moved, journal abandoned',
      t1.status === 2 && /did not start/.test(t1.stderr) && await isListening(port) && at('dodd-core', '1.0.0') && last(ws).state === 'abandoned', tail(t1));
    const busy = up(['--yes', '--expected-plan', p11.planId]);
    check('an apply refuses while the dashboard listens', busy.status === 2 && at('dodd-core', '1.0.0'), tail(busy));
  } finally {
    // Not awaited: it stops listening at once, but on Windows its answer can stay out after a connection was destroyed.
    dashboard.close();
  }

  // V3: the to-core's migrations fail after the switch: rolled back.
  release(coreSrc, '1.2.0', { 'services/mcp/bin/dodd-mcp.mjs': MCP_OK, 'ops/scripts/migrate.mjs': migrateStub(1) });
  const p12 = plan();
  prepareCore('1.2.0');
  const v3 = up(['--yes', '--expected-plan', p12.planId]);
  check('V3: a failed migration run rolls back: the links and state.json are the from selection again, journal rolled-back',
    v3.status === 2 && /workspace migrations exited 1/.test(v3.stderr) && /Rolled back/.test(v3.stderr) && last(ws).state === 'rolled-back' &&
    at('dodd-core', '1.0.0') && at('p', '0.3.0') && readState(V).repos['dodd-core'].current === '1.0.0', tail(v3));

  // V2: the to-core's gate holds a pack after the switch, though it accepted the candidate in prepare:
  // commit() throws verify-failed and rolls back. The fixture's packs.mjs holds the pack only on the
  // post-switch check (no --what-if) and only while FIXTURE_VERIFY_HOLD is set.
  const realPacks = fs.readFileSync(path.join(CORE, 'ops', 'scripts', 'packs.mjs'), 'utf8');
  const holdAfterSwitch = "if (process.env.FIXTURE_VERIFY_HOLD && process.argv[2] === 'check' && !process.argv.includes('--what-if')) { process.stdout.write(JSON.stringify({ packs: [{ id: 'fixture-pack', held: true, state: 'held', reasons: ['fixture: ' + process.env.FIXTURE_VERIFY_HOLD] }], launch: { ok: true } })); process.exit(0); }\n";
  const shebang = realPacks.startsWith('#!') ? realPacks.indexOf('\n') + 1 : 0;
  release(coreSrc, '1.2.1', { 'ops/scripts/migrate.mjs': migrateStub(0), 'ops/scripts/packs.mjs': realPacks.slice(0, shebang) + holdAfterSwitch + realPacks.slice(shebang) });
  const p121 = plan();
  prepareCore('1.2.1');
  const vf = up(['--yes', '--expected-plan', p121.planId], { FIXTURE_VERIFY_HOLD: 'held after the switch' });
  check('V2 after the switch: a pack the to-core\'s gate holds after the switch fails verify and rolls back: the from selection again, journal rolled-back',
    !!p121.planId && vf.status === 2 && /core 1\.2\.1's gate: pack fixture-pack \(held: fixture: held after the switch\) is not active/.test(vf.stderr) && /Rolled back/.test(vf.stderr) &&
    last(ws).state === 'rolled-back' && at('dodd-core', '1.0.0') && at('p', '0.3.0') && readState(V).repos['dodd-core'].current === '1.0.0', tail(vf));
  // The mask hides the rest of a line behind "password:". update.mjs reads "Rolled back:" there, so it has to stay.
  const told = up(['--yes', '--expected-plan', p121.planId], { FIXTURE_VERIFY_HOLD: 'the store says password: violet harbour' });
  check('...and an error text with a password hides that, not what became of the update',
    told.status === 2 && /password: <redacted>\. Rolled back: /.test(told.stderr) && !/violet|harbour/.test(told.stdout + told.stderr) && last(ws).state === 'rolled-back', tail(told));

  // T4 and T5 through the command: a crash after the core link moved, then one inside the rollback.
  // Its doctor can have a failing row (FIXTURE_DOCTOR_FAIL): a report, never a failed commit (D17).
  release(coreSrc, '1.3.0', { 'ops/scripts/packs.mjs': realPacks, 'ops/scripts/migrate.mjs': migrateStub(0), 'ops/scripts/doctor.mjs': "if (process.env.FIXTURE_DOCTOR_FAIL) { console.log('  FAIL  fixture row: reported only'); process.exit(1); }\nconsole.log('0 failed, 0 warning(s), 1 ok');\n" });
  const p13 = plan();
  prepareCore('1.3.0');
  const crash = up(['--yes', '--expected-plan', p13.planId], { DODD_UPGRADE_FAULT: 'after:link:dodd-core' });
  check('T4: a crash after the core link moved leaves the journal switching', crash.status === 70 && last(ws).state === 'switching' && at('dodd-core', '1.3.0'), tail(crash));
  const pending = plan();
  check('the plan refuses while a transaction is unfinished (txn-pending)', pending.problems?.some((p) => p.code === 'txn-pending'), JSON.stringify(pending.problems ?? pending));
  const preview = up(['--recover']);
  check('--recover without --yes only says what it would do', preview.status === 0 && /rolls it back/.test(preview.stdout) && last(ws).state === 'switching', tail(preview));
  const crash2 = up(['--recover', '--yes'], { DODD_UPGRADE_FAULT: 'rollback:migrations' });
  check('T5: a crash during the rollback leaves it rolling-back', crash2.status === 70 && last(ws).state === 'rolling-back', tail(crash2));
  // A dashboard of this workspace on a port nobody named: its own claim gives the port, and nothing moves under it.
  const page = spawn(process.execPath, ['--input-type=module', '-e', `import net from 'node:net'; import { registerDashboardOwner } from ${JSON.stringify(pathToFileURL(path.join(CORE, 'ops', 'scripts', 'lib', 'dashboard-ownership.mjs')).href)};
    const s = net.createServer((c) => c.destroy()).listen(0, '127.0.0.1', () => { const p = s.address().port; console.log(p, registerDashboardOwner(${JSON.stringify(ws)}, p).claimed); });`], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  try {
    const [own, claimed] = (await new Promise((resolve) => page.stdout.once('data', (d) => resolve(String(d))))).trim().split(' ');
    const under = spawnSync(process.execPath, [upgrade, '--ws', ws, '--recover', '--yes'], { encoding: 'utf8', env });
    check('recovery moves nothing under a running dashboard, and names the port it found',
      claimed === 'true' && under.status === 2 && under.stderr.includes(`dodd stop --port ${own}`) && last(ws).state === 'rolling-back', `${claimed} ${tail(under)}`);
    const started = Date.now();
    check('a dashboard started after `verified` is told from an older one, on every system',
      dashboardOnTo(ws, Number(own))({ updatedAt: new Date(started - 600_000).toISOString() }) && !dashboardOnTo(ws, Number(own))({ updatedAt: new Date(started + 600_000).toISOString() }));
  } finally {
    page.kill();
    await new Promise((resolve) => (page.exitCode !== null || page.signalCode ? resolve() : page.once('exit', resolve)));
  }
  // The same launcher before it answers: it has claimed its port and listens nowhere yet.
  const early = spawn(process.execPath, ['--input-type=module', '-e', `import { registerDashboardOwner } from ${JSON.stringify(pathToFileURL(path.join(CORE, 'ops', 'scripts', 'lib', 'dashboard-ownership.mjs')).href)};
    console.log(registerDashboardOwner(${JSON.stringify(ws)}, ${await pickPort()}).claimed); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  try {
    await new Promise((resolve) => early.stdout.once('data', resolve));
    const soon = spawnSync(process.execPath, [upgrade, '--ws', ws, '--recover', '--yes'], { encoding: 'utf8', env });
    check('recovery waits for a launcher that is still starting', soon.status === 2 && last(ws).state === 'rolling-back', tail(soon));
  } finally {
    early.kill();
    await new Promise((resolve) => (early.exitCode !== null || early.signalCode ? resolve() : early.once('exit', resolve)));
  }
  // No dashboard of this workspace, but something else answers on the default port: the refusal names the way on.
  const stranger = net.createServer((c) => c.destroy());
  await new Promise((resolve) => stranger.once('error', resolve).listen(38472, '127.0.0.1', resolve)); // taken already: that one answers
  const foreign = spawnSync(process.execPath, [upgrade, '--ws', ws, '--recover', '--yes'], { encoding: 'utf8', env });
  check('another program on the default port: recovery names --port as the way on',
    foreign.status === 2 && /something answers on port 38472/.test(foreign.stderr) && /with --port/.test(foreign.stderr) && last(ws).state === 'rolling-back', tail(foreign));
  if (stranger.listening) stranger.close();
  const rec = up(['--recover', '--yes']);
  check('T4, T5: recovery converges on the from selection',
    rec.status === 0 && last(ws).state === 'rolled-back' && at('dodd-core', '1.0.0') && at('p', '0.3.0') && readState(V).repos['dodd-core'].current === '1.0.0', tail(rec));
  const count = journals(ws).length;
  const again = up(['--recover', '--yes']);
  check('a second recovery changes nothing', again.status === 0 && /Nothing to recover/.test(again.stdout) && journals(ws).length === count && last(ws).state === 'rolled-back', tail(again));

  // The phases, with a pack the owner turned off: it moves with its repo and stays off.
  release(packSrc, '0.4.0', { 'dodd.pack.yaml': manifest('0.4.0') });
  put(ws, '.dodd/machine.yaml', 'version: 1\npackOverrides:\n  fixture-pack: { enabled: false }\n');
  const machine = fs.readFileSync(path.join(ws, '.dodd', 'machine.yaml'));
  const pf = plan();
  const prep = up(['--phase', 'prepare', '--expected-plan', pf.planId]);
  const id = (() => { try { return JSON.parse(prep.stdout.trim().split('\n').at(-1)).txn; } catch { return null; } })();
  const byId = () => journals(ws).find((j) => j.id === id) ?? {};
  check('--phase prepare prints {"txn"} last and leaves the transaction prepared, nothing switched',
    prep.status === 0 && byId().state === 'prepared' && at('dodd-core', '1.0.0') && at('p', '0.3.0'), tail(prep));
  const other = up(['--phase', 'commit', '--txn', 'not-this-one']);
  check('a phase refuses a transaction id that is not the unfinished one', other.status === 2 && /is not the unfinished transaction/.test(other.stderr), tail(other));
  const com = up(['--phase', 'commit', '--txn', id, '--yes'], { FIXTURE_DOCTOR_FAIL: '1' });
  const commitState = byId().state;
  check('--phase commit switches, migrates and verifies; a failing doctor row is reported and does not fail it (D17)',
    com.status === 0 && /FAIL\s+fixture row/.test(com.stdout) && commitState === 'verified' && at('dodd-core', '1.3.0') && at('p', '0.4.0'),
    `${tail(com)}; transaction state ${commitState ?? 'unavailable'}`);
  const fin = up(['--phase', 'finalize', '--txn', id]);
  check('--phase finalize commits and saves the selections', fin.status === 0 && byId().state === 'committed' && current()?.txn === id, tail(fin));
  const gate = spawnSync(process.execPath, [path.join(repos['dodd-core'].link, 'ops', 'scripts', 'packs.mjs'), 'check', '--ws', ws, '--json'], { encoding: 'utf8', env });
  const off = gate.status === 0 ? JSON.parse(gate.stdout).packs.find((p) => p.id === 'fixture-pack') : null;
  check('a pack the owner turned off stays off: its override is untouched and the new core\'s gate keeps it disabled',
    fs.readFileSync(path.join(ws, '.dodd', 'machine.yaml')).equals(machine) && off?.held && (off.state === 'disabled' || off.reasons.includes('disabled')), gate.stdout + gate.stderr);
  }

  if (want('2')) {
  // The lock follows its pins: the owner writes it (dodd packs lock), a pack-only update re-pins the pack in
  // the same transaction, and a rollback puts the bytes back. The pack's store names a dodd-zone repository
  // (what provenance trusts) and fetches from the local source through insteadOf: no network.
  fs.rmSync(path.join(ws, '.dodd', 'machine.yaml'), { force: true });
  git(TMP, '--git-dir', repos.p.store, 'config', 'remote.origin.url', 'https://github.com/dodd-zone/p.git');
  git(TMP, '--git-dir', repos.p.store, 'config', `url.${packSrc.replace(/\\/g, '/')}.insteadOf`, 'https://github.com/dodd-zone/p.git');
  if (partArg === '2') git(repos.p.link, 'fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/dodd/release-check/main');
  const lockFile = path.join(ws, 'dodd.packs.lock.json');
  const packsCli = (args) => spawnSync(process.execPath, [path.join(repos['dodd-core'].link, 'ops', 'scripts', 'packs.mjs'), ...args, '--ws', ws, '--json'], { encoding: 'utf8', env });
  const pinOf = () => { try { return JSON.parse(fs.readFileSync(lockFile, 'utf8')).packs['fixture-pack']; } catch { return null; } };
  const lockPlan = packsCli(['lock', '--preview']);
  const wrote = lockPlan.status === 0 ? packsCli(['lock', '--write', '--expected-plan', JSON.parse(lockPlan.stdout).planId]) : lockPlan;
  check('the owner writes the first lock: the pack is pinned as a release of dodd-zone/p',
    wrote.status === 0 && pinOf()?.version === '0.4.0' && pinOf()?.origin === 'release' && pinOf()?.repo === 'p', tail(wrote));
  // The moving pack also provides the workspace's launch adapter (from 0.5.0 on), as a remote-access pack does.
  release(packSrc, '0.5.0', {
    'dodd.pack.yaml': manifest('0.5.0'),
    'modules/pl/dodd.module.yaml': 'name: pl\nlaunchAdapter:\n  version: 1\n  entry: adapter.mjs\n',
    'modules/pl/adapter.mjs': "throw new Error('a static preflight ran the adapter');\n",
  });
  const pl = plan();
  check('the plan lists the pin that follows its pack', pl.lock?.changes?.[0]?.id === 'fixture-pack' && pl.lock.changes[0].from === '0.4.0' && pl.lock.changes[0].to === '0.5.0', JSON.stringify(pl.lock ?? pl));
  const ownFile = path.join(repos.p.link, 'modules', 'pm', 'dodd.module.yaml');
  const released = fs.readFileSync(ownFile);
  fs.appendFileSync(ownFile, '# my own line\n');
  fs.appendFileSync(path.join(repos.p.link, namedFile), 'my own line\n');
  const ownPlan = plan();
  // Only added files: one in a new folder.
  fs.writeFileSync(ownFile, released);
  fs.writeFileSync(path.join(repos.p.link, namedFile), 'note\n');
  const added = 'modules/pm/jobs/mine/config.yaml';
  put(repos.p.link, added, 'name: mine\n');
  const addedPlan = plan();
  // More names than a child process may print by default (1 MB), and a Git setting that hides added files from `git status`.
  const many = path.join(repos.p.link, 'modules', 'pm', 'jobs', 'many');
  fs.mkdirSync(many);
  for (let i = 0; i < 6000; i++) fs.writeFileSync(path.join(many, `${'long-name-'.repeat(17)}${i}`), '');
  git(repos.p.link, 'config', 'status.showUntrackedFiles', 'no');
  const manyPlan = plan();
  git(repos.p.link, 'config', '--unset', 'status.showUntrackedFiles');
  fs.rmSync(path.join(repos.p.link, 'modules', 'pm', 'jobs'), { recursive: true });
  const index = path.resolve(repos.p.link, git(repos.p.link, 'rev-parse', '--git-path', 'index'));
  const goodIndex = fs.readFileSync(index);
  fs.writeFileSync(index, 'damaged');
  const damagedPlan = plan();
  fs.writeFileSync(index, goodIndex);
  fs.writeFileSync(path.join(repos.p.link, namedFile), 'note\n');
  // Checked out with CRLF by an earlier version, and Git no longer converts: every file looks changed, none is.
  fs.writeFileSync(ownFile, released.toString().replaceAll('\n', '\r\n'));
  const crlfPlan = JSON.parse(up(['--check', '--json'], { GIT_CONFIG_VALUE_0: 'false' }).stdout);
  const looksChanged = git(repos.p.link, '-c', 'core.autocrlf=false', 'status', '--porcelain', '--untracked-files=no');
  fs.writeFileSync(ownFile, released);
  check('a pack folder that differs only in its line endings is not called changed', looksChanged.includes('dodd.module.yaml') && crlfPlan.packs?.length > 0 && crlfPlan.warnings?.length === 0, JSON.stringify([looksChanged, crlfPlan.warnings]));
  check('the plan names a file that was added to a pack, in a new folder too, when no file of the pack was changed',
    addedPlan.warnings?.length === 1 && addedPlan.warnings[0].startsWith(`you changed or added files in pack p (${added}): they are not in 0.5.0. Copy them out of `) && addedPlan.blockers.length === 0, JSON.stringify(addedPlan.warnings));
  check('... also when thousands of files were added, or a Git setting hides them', manyPlan.warnings?.length === 1 && manyPlan.warnings[0].includes(' and 5996 more): they are not in 0.5.0.'), JSON.stringify(manyPlan.warnings ?? manyPlan).slice(0, 600));
  check('... and a pack that Git cannot read is named in plain words, the plan still comes', damagedPlan.warnings?.length === 1 && damagedPlan.warnings[0].startsWith("Git can't read pack p, so files you changed or added there are not listed. Look in "), JSON.stringify(damagedPlan).slice(0, 600));
  check('the plan names the changed files of a pack as they are called and says to copy them out, and says nothing when none is changed',
    ownPlan.warnings?.some((w) => w.startsWith(`you changed or added files in pack p (modules/pm/dodd.module.yaml, ${namedFile}): they are not in 0.5.0. Copy them out of `) && w.endsWith('p@0.4.0: a later update removes that folder')) && ownPlan.blockers.length === 0 && pl.warnings?.length === 0, JSON.stringify([ownPlan.warnings, pl.warnings]));
  const cfgFile = path.join(ws, 'dodd.config.yaml');
  const cfgBefore = fs.readFileSync(cfgFile, 'utf8');
  fs.writeFileSync(cfgFile, `launch:\n  strategy: pl\n${cfgBefore}`);
  const launchBlockers = (p) => (p.blockers ?? []).filter((b) => /^Target launch adapter preflight/.test(b));
  const pla = plan();
  check('the launch preflight judges a moving adapter pack against the lock the update writes, not the installed pin (0.52.1 case)',
    pla.lock?.changes?.[0]?.to === '0.5.0' && Array.isArray(pla.blockers) && pla.blockers.length === 0 && pla.planId, JSON.stringify(pla.blockers ?? pla));
  // Windows: a scanner can hold a scratch file past rmSync's retries. Cleanup then only warns; the plan stands.
  const scratchTmp = path.join(TMP, 'scratch-tmp');
  fs.mkdirSync(scratchTmp, { recursive: true });
  const busyRm = path.join(TMP, 'busy-rm.mjs');
  fs.writeFileSync(busyRm, [
    "import fs from 'node:fs';",
    'const rm = fs.rmSync;',
    "fs.rmSync = (p, o) => { if (String(p).includes('dodd-upgrade-launch-')) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); return rm(p, o); };",
  ].join('\n') + '\n');
  const busy = up(['--check', '--json'], { NODE_OPTIONS: `--import=${pathToFileURL(busyRm).href}`, TEMP: scratchTmp, TMP: scratchTmp, TMPDIR: scratchTmp });
  const busyPlan = (() => { try { return JSON.parse(busy.stdout); } catch { return null; } })();
  check('a scratch folder that cannot be removed only warns: the plan, its id and its blockers are unchanged',
    busy.status === 0 && busyPlan?.blockers?.length === 0 && busyPlan.planId === pla.planId && /warning: could not remove the upgrade preflight's scratch folder .*EBUSY/.test(busy.stderr), tail(busy));
  const lockPinned = fs.readFileSync(lockFile);
  const withPin = (edit) => { const l = JSON.parse(lockPinned); edit(l.packs['fixture-pack']); fs.writeFileSync(lockFile, JSON.stringify(l, null, 2) + '\n'); };
  // An adopted pin (the owner confirmed these bytes by hash) is never moved by the updater (docs: modules-and-packs, "Rows").
  withPin((p) => { p.source = 'local'; p.origin = 'adopted'; delete p.repo; delete p.commit; });
  const adoptedBytes = fs.readFileSync(lockFile);
  const pAd = plan();
  const adRow = pAd.packs?.find((r) => r.id === 'fixture-pack');
  check('the updater keeps a pack whose pin is adopted: no target, no lock change, and the row says why',
    pAd.upToDate === true && adRow && !adRow.target && adRow.choice === 'keep' && /adopted pin: the updater never moves it; to take v0\.5\.0/.test(adRow.reason) && pAd.lock?.changes?.length === 0, JSON.stringify(pAd.packs ?? pAd));
  const aAd = up(['--yes']);
  check('... and an apply leaves it, and its adopted pin, as they are',
    aAd.status === 0 && at('p', '0.4.0') && fs.readFileSync(lockFile).equals(adoptedBytes), tail(aAd));
  withPin((p) => { p.enabled = false; });
  const plOff = plan();
  check('a candidate lock that would hold the adapter (its pin is turned off) still blocks the launch preflight',
    launchBlockers(plOff).some((b) => /fixture-pack' is held/.test(b) && /disabled|turned off/.test(b)), JSON.stringify(plOff.blockers ?? plOff));
  fs.writeFileSync(lockFile, lockPinned);
  git(TMP, '--git-dir', repos.p.store, 'config', 'remote.origin.url', packSrc);
  const plUntrusted = plan();
  check('a candidate lock that cannot be built blocks, and says why (the planned release does not verify)',
    launchBlockers(plUntrusted).some((b) => /pack lock cannot follow the planned releases/.test(b) && /fixture-pack/.test(b)), JSON.stringify(plUntrusted.blockers ?? plUntrusted));
  git(TMP, '--git-dir', repos.p.store, 'config', 'remote.origin.url', 'https://github.com/dodd-zone/p.git');
  const plGo = plan();
  const lu = up(['--yes', '--expected-plan', plGo.planId]);
  check('a pack-only update re-pins the pack in the same transaction: the new release\'s version, commit and bytes',
    plGo.planId === pla.planId && lu.status === 0 && last(ws).state === 'committed' && at('p', '0.5.0') && pinOf()?.version === '0.5.0' && pinOf()?.commit === git(packSrc, 'rev-parse', 'v0.5.0^{commit}'), tail(lu));
  check('the saved selection carries those lock bytes', fs.existsSync(lockFile) && fs.readFileSync(path.join(ws, '.dodd', 'updates', 'selections', 'current.lock.json')).equals(fs.readFileSync(lockFile)));
  const lockBefore = fs.readFileSync(lockFile);
  release(coreSrc, '1.4.0', { 'ops/scripts/migrate.mjs': migrateStub(1) });
  // The core moves, the adapter pack does not: nothing is re-pinned, so the installed lock judges it.
  const pCore = plan();
  check('an adapter pack that does not move passes against the installed lock while the core moves',
    pCore.core?.target === '1.4.0' && !pCore.packs?.[0]?.target && pCore.lock?.changes?.length === 0 && pCore.blockers?.length === 0, JSON.stringify(pCore.blockers ?? pCore));
  const lockNow = fs.readFileSync(lockFile);
  fs.writeFileSync(lockFile, JSON.stringify((() => { const l = JSON.parse(lockNow); l.packs['fixture-pack'].version = '0.4.9'; return l; })(), null, 2) + '\n');
  const pcStale = plan();
  check('... and that installed lock still decides: a pin that no longer matches holds the unmoved adapter',
    launchBlockers(pcStale).some((b) => /lock pins 0\.4\.9, installed is 0\.5\.0/.test(b)), JSON.stringify(pcStale.blockers ?? pcStale));
  fs.writeFileSync(lockFile, lockNow);
  fs.writeFileSync(cfgFile, cfgBefore);
  release(packSrc, '0.6.0', { 'dodd.pack.yaml': manifest('0.6.0') });
  const pr = plan();
  prepareCore('1.4.0');
  const lr = up(['--yes', '--expected-plan', pr.planId]);
  check('a rollback puts the lock back byte for byte, with the links',
    lr.status === 2 && last(ws).state === 'rolled-back' && fs.readFileSync(lockFile).equals(lockBefore) && at('p', '0.5.0') && at('dodd-core', '1.3.0'), tail(lr));

  // A crash while the to-core's migrations run: the run is on disk with this transaction's id, but the
  // journal never recorded it. Recovery must revert it all the same. The to-core carries the real
  // migrate.mjs and a journaled probe migration that kills its updater when told to.
  const probe = path.join(ws, 'probe.txt');
  const probeMigration = [
    "import fs from 'node:fs';", "import path from 'node:path';",
    "export const id = '0099-probe';", "export const title = 'probe';",
    "export function detect(ctx) { return fs.readFileSync(path.join(ctx.ws, 'probe.txt'), 'utf8') === 'migrated' ? { needed: false } : { needed: true, plan: 'rewrite probe.txt', writes: [{ op: 'write', path: 'probe.txt' }] }; }",
    "export function apply(ctx) { ctx.writeFile(path.join(ctx.ws, 'probe.txt'), 'migrated'); if (fs.existsSync(path.join(ctx.ws, 'kill-updater'))) process.kill(process.ppid); }",
  ].join('\n') + '\n';
  put(ws, 'probe.txt', 'original');
  put(ws, 'kill-updater', 'yes');
  release(coreSrc, '1.5.0', { 'ops/scripts/migrate.mjs': fs.readFileSync(path.join(CORE, 'ops', 'scripts', 'migrate.mjs')), 'migrations/0099-probe.mjs': probeMigration });
  const pk = plan();
  prepareCore('1.5.0');
  const killed = up(['--yes', '--expected-plan', pk.planId]);
  const kj = last(ws);
  check('a crash while the to-core migrates leaves the journal switched, with no run recorded and the file migrated',
    killed.status !== 0 && kj.state === 'switched' && kj.migrationRun === null && fs.readFileSync(probe, 'utf8') === 'migrated', tail(killed) + JSON.stringify({ state: kj.state, run: kj.migrationRun }));
  fs.rmSync(path.join(ws, 'kill-updater'));
  const kr = up(['--recover', '--yes']);
  check('recovery reverts the run the journal never recorded: the file and migrations.json are as before the update',
    kr.status === 0 && last(ws).state === 'rolled-back' && fs.readFileSync(probe, 'utf8') === 'original' && !readRecord(ws).applied['0099-probe'] && at('dodd-core', '1.3.0'), tail(kr));

  // rollback-incomplete has a way out: the message names the copy from before the update, and
  // --keep-changes finishes the journal with the owner's edit kept.
  const pp = plan();
  const ph = up(['--phase', 'prepare', '--expected-plan', pp.planId]);
  const tid = (() => { try { return JSON.parse(ph.stdout.trim().split('\n').at(-1)).txn; } catch { return null; } })();
  const pc = up(['--phase', 'commit', '--txn', tid, '--yes']);
  put(ws, 'probe.txt', 'edited by the owner');
  const rb = up(['--phase', 'rollback', '--txn', tid]);
  check('a rollback that meets an edited migrated file ends rollback-incomplete and names its version from before the update',
    pc.status === 0 && rb.status === 1 && last(ws).state === 'rollback-incomplete' && /probe\.txt \(its version from before the update: .+\)/.test(rb.stdout) && /--keep-changes/.test(rb.stdout) && at('dodd-core', '1.3.0'), tail(pc) + tail(rb));
  const retry = up(['--recover', '--yes']);
  check('recovering again without a decision leaves it rollback-incomplete', retry.status === 1 && last(ws).state === 'rollback-incomplete', tail(retry));
  const kept = up(['--recover', '--yes', '--keep-changes']);
  check('--recover --yes --keep-changes finishes it rolled-back with the kept file recorded; updates are no longer blocked',
    kept.status === 0 && last(ws).state === 'rolled-back' && last(ws).result?.keptChanges?.join() === 'probe.txt' && fs.readFileSync(probe, 'utf8') === 'edited by the owner' &&
    !plan().problems?.some((p) => p.code === 'txn-pending'), tail(kept));
  // versions.mjs rollback goes to the previous committed selection (4.6, B8). The core moved in one
  // transaction (1.0.0 -> 1.3.0) and the pack in a later one (0.4.0 -> 0.5.0): only the pack goes back,
  // with that selection's lock bytes; each repo's own `previous` would also have moved the core.
  const versionsCli = (...args) => spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'versions.mjs'), ...args, '--ws', ws, '--core', path.join(V, 'dodd-core@1.3.0'), '--port', port], { encoding: 'utf8', env });
  const previousLock = fs.readFileSync(path.join(ws, '.dodd', 'updates', 'selections', 'previous.lock.json'));
  const vPreview = versionsCli('rollback');
  check('versions.mjs rollback without --yes names only the repo that differs from the previous selection',
    vPreview.status === 0 && /p: 0\.5\.0 -> 0\.4\.0/.test(vPreview.stdout) && !/dodd-core:/.test(vPreview.stdout) && at('p', '0.5.0'), tail(vPreview));
  const aside = path.join(V, 'p-0.4.0-aside');
  fs.renameSync(path.join(V, 'p@0.4.0'), aside);
  const v2 = versionsCli('rollback', '--yes');
  check('V2: a folder of the previous selection is gone: prev-missing, nothing moves', v2.status !== 0 && /prev-missing/.test(v2.stderr) && at('p', '0.5.0') && last(ws).kind !== 'rollback', tail(v2));
  fs.renameSync(aside, path.join(V, 'p@0.4.0'));
  const v1 = versionsCli('rollback', '--yes');
  check('V1: rollback returns to the previous committed selection: the pack and its lock bytes, the core stays',
    v1.status === 0 && at('p', '0.4.0') && at('dodd-core', '1.3.0') && fs.readFileSync(lockFile).equals(previousLock) &&
    last(ws).kind === 'rollback' && last(ws).state === 'committed' && readState(V).repos['dodd-core'].current === '1.3.0', tail(v1));
  const twice = versionsCli('rollback', '--yes');
  check('a second rollback refuses instead of rolling forward; nothing moves', twice.status !== 0 && /already at the previous selection/.test(twice.stderr) && at('p', '0.4.0') && last(ws).kind === 'rollback', tail(twice));
  const vgc = versionsCli('gc');
  check('V3: GC keeps every folder the current and the previous selections name',
    vgc.status === 0 && /keep\s+p@0\.5\.0: named by the previous committed selection/.test(vgc.stdout) && /keep\s+p@0\.4\.0: named by the current committed selection/.test(vgc.stdout), tail(vgc));

  // Update now's recovery of a commit that died: the driver (update.mjs) still holds the update lock and
  // runs --recover --owner-pid <its pid> for that same journal. A live stand-in plays the driver.
  const driver = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)'], { stdio: 'ignore', windowsHide: true });
  try {
    const D = String(driver.pid);
    const pd = plan();
    const dp = up(['--phase', 'prepare', '--expected-plan', pd.planId, '--owner-pid', D]);
    const did = (() => { try { return JSON.parse(dp.stdout.trim().split('\n').at(-1)).txn; } catch { return null; } })();
    const dc = up(['--phase', 'commit', '--txn', did, '--yes', '--owner-pid', D], { DODD_UPGRADE_FAULT: 'before:state' });
    check('a commit that dies mid-switch under a live driver leaves the journal switching', dp.status === 0 && dc.status === 70 && last(ws).state === 'switching' && !at('dodd-core', '1.3.0'), tail(dp) + tail(dc));
    const other = up(['--recover', '--yes']);
    check('recovery by another process is refused while the driver lives (txn-live)', other.status === 2 && /txn-live/.test(other.stderr) && last(ws).state === 'switching', tail(other));
    const own = up(['--recover', '--yes', '--owner-pid', D]);
    check('the driver\'s own recovery (--owner-pid) is not refused by its lock: rolled-back, the core back at 1.3.0',
      own.status === 0 && last(ws).state === 'rolled-back' && at('dodd-core', '1.3.0') && at('p', '0.4.0') && !plan().problems?.some((p) => p.code === 'txn-pending'), tail(own));
  } finally {
    driver.kill();
  }

  // ---------- one pack alone (--only) ----------
  // A second locked pack beside the first. Newer releases of the core and of both packs are out.
  const twoSrc = path.join(TMP, 'src', 'q');
  const two = (version, extra = {}) => ({ 'dodd.pack.yaml': manifest(version, { id: 'fixture-two', ...extra }) });
  put(twoSrc, 'modules/qm/dodd.module.yaml', 'name: qm\n');
  initRepo(twoSrc);
  release(twoSrc, '0.1.0', two('0.1.0'));
  const twoStore = path.join(V, 'q.git');
  git(TMP, 'clone', '-q', '--bare', twoSrc, twoStore);
  git(TMP, '--git-dir', twoStore, 'config', 'remote.origin.url', 'https://github.com/dodd-zone/q.git');
  git(TMP, '--git-dir', twoStore, 'config', `url.${twoSrc.replace(/\\/g, '/')}.insteadOf`, 'https://github.com/dodd-zone/q.git');
  repos.q = { link: path.join(org, 'packages', 'q'), store: twoStore, current: '0.1.0', previous: null };
  writeState(V, { repos: { ...readState(V).repos, q: repos.q } });
  flipLink(repos.q.link, prepareVersion(V, { name: 'q', store: twoStore }, '0.1.0'));
  git(repos.q.link, 'fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/dodd/release-check/main');
  fs.writeFileSync(cfgFile, `${cfgBefore.trimEnd()}\n  - ../packages/q/modules\n`);
  const both = packsCli(['lock', '--preview']);
  const bothWritten = both.status === 0 ? packsCli(['lock', '--write', '--expected-plan', JSON.parse(both.stdout).planId]) : both;
  release(twoSrc, '0.2.0', two('0.2.0'));
  const pins = () => JSON.parse(fs.readFileSync(lockFile, 'utf8')).packs;
  const twoPin = JSON.stringify(pins()['fixture-two']);
  const lockStart = fs.readFileSync(lockFile);
  const untouched = () => at('p', '0.4.0') && at('q', '0.1.0') && at('dodd-core', '1.3.0') && fs.readFileSync(lockFile).equals(lockStart);

  const onlyPlan = (id) => { const r = up(['--check', '--json', '--only', id]); return r.status === 0 ? JSON.parse(r.stdout) : { error: tail(r) }; };
  const one = onlyPlan('fixture-pack');
  check('--only plans exactly one change: that pack and its pin; the core and the other pack have no target',
    bothWritten.status === 0 && !one.core?.target && one.packs?.filter((p) => p.target).map((p) => p.id).join() === 'fixture-pack' &&
    one.lock?.changes?.map((c) => c.id).join() === 'fixture-pack' && one.blockers?.length === 0 && one.upToDate === false, JSON.stringify(one));
  for (const args of [['--only', 'core'], ['--only'], ['--only', '--yes'], ['--only', 'fixture-pack', '--to', '1.4.0']]) {
    const r = up([...args, '--check']);
    check(`refused: ${args.join(' ')}`, r.status === 2 && untouched(), tail(r));
  }
  const nobody = onlyPlan('fixture-none');
  check('an unknown pack is a blocker with its reason, not "up to date"', nobody.upToDate === false && /no pack 'fixture-none'/.test(nobody.blockers?.join() ?? ''), JSON.stringify(nobody));

  const moved = up(['--only', 'fixture-pack', '--yes', '--expected-plan', one.planId]);
  check('--only moves that pack; the core and the other pack stay, and so does the other pin',
    moved.status === 0 && last(ws).state === 'committed' && at('p', '0.6.0') && at('q', '0.1.0') && at('dodd-core', '1.3.0') &&
    pins()['fixture-pack'].version === '0.6.0' && JSON.stringify(pins()['fixture-two']) === twoPin, tail(moved));
  const wayBack = versionsCli('rollback', '--yes');
  check('... and the way back returns the pack and the lock bytes', wayBack.status === 0 && untouched(), tail(wayBack));
  const died = up(['--only', 'fixture-pack', '--yes'], { DODD_UPGRADE_FAULT: 'after:link:p' });
  const healed = up(['--recover', '--yes']);
  check('a one-pack update that dies after its link moved ends on the old release, lock included',
    died.status === 70 && healed.status === 0 && last(ws).state === 'rolled-back' && untouched(), tail(died) + tail(healed));

  // The other pack's folder no longer matches its pin: updating one must not write a new pin for the other.
  fs.writeFileSync(lockFile, JSON.stringify((() => { const l = JSON.parse(lockStart); l.packs['fixture-two'].version = '0.0.9'; return l; })(), null, 2) + '\n');
  const staleLock = fs.readFileSync(lockFile);
  const other = onlyPlan('fixture-pack');
  const otherRun = up(['--only', 'fixture-pack', '--yes']);
  check("another pack's pin would change: refused, and neither the links nor the lock move",
    other.problems?.some((p) => p.code === 'lock-other-pins' && /'fixture-two'/.test(p.message)) && otherRun.status === 2 && at('p', '0.4.0') && at('q', '0.1.0') && fs.readFileSync(lockFile).equals(staleLock), JSON.stringify(other.blockers) + tail(otherRun));
  fs.writeFileSync(lockFile, lockStart);

  // The same change between the plan and the switch: the lock is rewritten when prepare begins its journal.
  const late = path.join(TMP, 'late-pin.mjs');
  fs.writeFileSync(late, [
    "import fs from 'node:fs';",
    'const mkdir = fs.mkdirSync;',
    'let done = false;',
    'fs.mkdirSync = (p, o) => {',
    `  if (!done && /updates.txn/.test(String(p))) { done = true; const l = JSON.parse(fs.readFileSync(${JSON.stringify(lockFile)}, 'utf8')); l.packs['fixture-two'].version = '0.0.9'; fs.writeFileSync(${JSON.stringify(lockFile)}, JSON.stringify(l, null, 2)); }`,
    '  return mkdir(p, o);',
    '};',
  ].join('\n') + '\n');
  const lateRun = up(['--only', 'fixture-pack', '--phase', 'prepare'], { NODE_OPTIONS: `--import=${pathToFileURL(late).href}` });
  check("another pack's pin changed after the plan: refused before the switch",
    lateRun.status === 2 && /would also change the lock pin of 'fixture-two'/.test(lateRun.stderr) && last(ws).state === 'abandoned' && at('p', '0.4.0') && at('q', '0.1.0'), tail(lateRun));
  fs.writeFileSync(lockFile, lockStart);

  fs.writeFileSync(lockFile, '{ damaged');
  const damaged = onlyPlan('fixture-pack');
  check('a damaged lock is a blocker of the plan, not an empty one', damaged.problems?.some((p) => p.code === 'lock-invalid') && damaged.upToDate === false, JSON.stringify(damaged.blockers ?? damaged));
  fs.writeFileSync(lockFile, lockStart);

  // The button's path: update.mjs, with a made-up dashboard that does not start while the pack has a file "broken", and
  // starts but answers its pages with an error while it has a file "no-pages" (or the workspace has one: then always), and never answers while it has a file "silent".
  put(ws, 'fake.mjs', [
    "import fs from 'node:fs'; import http from 'node:http';",
    `if (fs.existsSync(${JSON.stringify(path.join(repos.p.link, 'broken'))})) process.exit(1);`,
    `fs.writeFileSync(${JSON.stringify(path.join(TMP, 'pid'))}, String(process.pid));`,
    `fs.writeFileSync(${JSON.stringify(path.join(ws, 'fake.pid'))}, String(process.pid));`,
    `const noPages = fs.existsSync(${JSON.stringify(path.join(repos.p.link, 'no-pages'))}) || fs.existsSync(${JSON.stringify(path.join(ws, 'no-pages'))});`,
    `http.createServer((q, r) => { if (fs.existsSync(${JSON.stringify(path.join(repos.p.link, 'silent'))})) return; r.statusCode = noPages ? 500 : 200; r.end('<p data-update-check="ok">'); }).listen(${port}, '127.0.0.1'); setTimeout(() => process.exit(0), 600000);`,
  ].join('\n'));
  const win = process.platform === 'win32';
  put(ws, win ? 'start.bat' : 'start.sh', win ? `@echo off\r\n"${process.execPath}" "%~dp0fake.mjs"\r\n` : `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake.mjs"\n`);
  if (!win) fs.chmodSync(path.join(ws, 'start.sh'), 0o755);
  const stopFake = async () => { try { process.kill(Number(fs.readFileSync(path.join(TMP, 'pid'), 'utf8'))); } catch { /* none */ } await new Promise((r) => setTimeout(r, 700)); };
  const update = (args) => spawnSync(process.execPath, [path.join(repos['dodd-core'].link, 'ops', 'scripts', 'update.mjs'), '--ws', ws, '--core', repos['dodd-core'].link, '--port', port, ...args], { encoding: 'utf8', env: { ...env, DODD_UPDATE_START_WAIT_MS: '6000' } });
  if (win) {
    // A program that runs from the other pack's folder is in nobody's way when that pack stays. Windows only, as the look for one is.
    const busy = path.join(fs.realpathSync.native(repos.q.link), 'busy.mjs');
    fs.writeFileSync(busy, 'setTimeout(() => {}, 60000);\n');
    const other = spawn(process.execPath, [busy], { stdio: 'ignore', windowsHide: true });
    try {
      await new Promise((r) => setTimeout(r, 700));
      const seen = (args) => { const r = update(['--check', ...args]); try { return JSON.parse(r.stdout).blockers.join('\n'); } catch { return `no answer: ${r.stderr}`; } };
      const [alone, all] = [seen(['--only', 'fixture-pack']), seen(['--only', 'fixture-two'])];
      check('update.mjs --only is not blocked by a program in another pack; the update of that pack is',
        !alone.includes(`pid ${other.pid}`) && !alone.startsWith('no answer') && all.includes(`pid ${other.pid}`), `${alone} | ${all}`);
    } finally {
      other.kill();
      await new Promise((r) => setTimeout(r, 700));
      fs.rmSync(busy, { force: true });
    }
  }

  const button = update(['--only', 'fixture-pack']);
  check('update.mjs --only moves that pack alone, and the dashboard starts again',
    button.status === 0 && await isListening(port) && at('p', '0.6.0') && at('q', '0.1.0') && at('dodd-core', '1.3.0') && JSON.stringify(pins()['fixture-two']) === twoPin, tail(button));
  await stopFake();
  const buttonBack = versionsCli('rollback', '--yes');
  release(packSrc, '0.6.1', { broken: 'x\n', 'dodd.pack.yaml': manifest('0.6.1') });
  const failing = update(['--only', 'fixture-pack']);
  check('update.mjs --only with a release whose dashboard does not start: back on the old one, lock included, and running',
    buttonBack.status === 0 && failing.status === 1 && /rolled.back/i.test(failing.stdout) && untouched() && await isListening(port), tail(buttonBack) + tail(failing));
  await stopFake();
  fs.rmSync(path.join(packSrc, 'broken'));
  release(packSrc, '0.6.2', { 'no-pages': 'x\n', 'dodd.pack.yaml': manifest('0.6.2') });
  const blank = update(['--only', 'fixture-pack']);
  check('update.mjs with a release whose dashboard starts and shows no page: back on the old one, running, and it says so',
    blank.status === 1 && /rolled back: the new dashboard did not show its pages, so the previous version runs again \(the page answered with error 500; its output is in /.test(blank.stdout) && untouched() && await isListening(port), tail(blank));
  await stopFake();
  put(ws, 'no-pages', 'x\n');
  const neither = update(['--only', 'fixture-pack']);
  check('...and when the previous one shows none either: said, asked once, not rolled round',
    neither.status === 1 && /the previous dashboard did not show its pages either .*It is left running: .*dodd stop --port/.test(neither.stdout) && (neither.stdout.match(/previous dashboard/g) ?? []).length === 1 && untouched() && last(ws).state === 'rolled-back', tail(neither));
  await stopFake();
  fs.rmSync(path.join(ws, 'no-pages'));
  fs.rmSync(path.join(packSrc, 'no-pages'));
  let next = '0.6.3';
  if (!win) {
    // Ctrl+C while the update waits for the page of a dashboard that never answers: back at once, and the pages aren't blamed.
    release(packSrc, '0.6.3', { silent: 'x\n', 'dodd.pack.yaml': manifest('0.6.3') });
    const child = spawn(process.execPath, [path.join(repos['dodd-core'].link, 'ops', 'scripts', 'update.mjs'), '--ws', ws, '--core', repos['dodd-core'].link, '--port', port, '--only', 'fixture-pack'], { env: { ...env, DODD_UPDATE_START_WAIT_MS: '20000' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let sent = 0;
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { out += d; if (!sent && out.includes('Asking the dashboard')) { sent = Date.now(); setTimeout(() => child.kill('SIGINT'), 500); } });
    const code = await new Promise((r) => child.once('close', r));
    check('Ctrl+C while an update waits for a page: the previous version runs again soon, and the message says interrupted',
      code === 1 && sent > 0 && Date.now() - sent < 60_000 && /rolled back: interrupted \(SIGINT\), so the previous version runs again/.test(out) && !/did not show its pages/.test(out) && untouched() && await isListening(port), out.slice(-1500));
    await stopFake();
    fs.rmSync(path.join(packSrc, 'silent'));
    next = '0.6.4';
  }
  release(packSrc, next, { 'dodd.pack.yaml': manifest(next) });

  const secondOnly = up(['--only', 'fixture-two', '--yes']);
  release(twoSrc, '0.3.0', two('0.3.0', { host: { core: '>=1.4.0 <2.0.0' } }));
  const needs = onlyPlan('fixture-two');
  check('a release that needs a newer core is a blocker that says so, and that Update now takes both',
    secondOnly.status === 0 && needs.upToDate === false && /supports core >=1\.4\.0 <2\.0\.0.*Core v\d+\.\d+\.\d+ is out: Update now/.test(needs.blockers?.join() ?? ''), tail(secondOnly) + JSON.stringify(needs.blockers));

  // No newer core takes a release for another major: the message does not promise one.
  release(twoSrc, '0.4.0', two('0.4.0', { host: { core: '>=2.0.0 <3.0.0' } }));
  git(twoSrc, 'tag', '-d', 'v0.3.0');
  git(TMP, '--git-dir', twoStore, 'tag', '-d', 'v0.3.0');
  const never = onlyPlan('fixture-two');
  check('a release that no newer core takes either is refused without naming Update now',
    /supports core >=2\.0\.0/.test(never.blockers?.join() ?? '') && !/Update now/.test(never.blockers?.join() ?? ''), JSON.stringify(never.blockers ?? never));

  const originUrl = git(TMP, '--git-dir', twoStore, 'config', 'remote.origin.url');
  git(TMP, '--git-dir', twoStore, 'tag', '-d', 'v0.4.0');
  git(TMP, '--git-dir', twoStore, 'config', 'remote.origin.url', path.join(TMP, 'gone.git'));
  const offline = onlyPlan('fixture-two');
  check('releases that cannot be fetched are a blocker with the reason, not "up to date"', offline.upToDate === false && offline.problems?.some((p) => p.code === 'fetch-failed'), JSON.stringify(offline.blockers ?? offline));
  git(TMP, '--git-dir', twoStore, 'config', 'remote.origin.url', originUrl);

  release(packSrc, '0.7.0', { 'dodd.pack.yaml': manifest('0.7.0', { platforms: [process.platform === 'win32' ? 'linux' : 'win32'] }) });
  const lockHere = fs.readFileSync(lockFile);
  const brokenRun = up(['--only', 'fixture-pack', '--yes']);
  check('a release that the pack gate refuses is not installed: the old one stays, lock included',
    brokenRun.status === 2 && /platform/.test(brokenRun.stderr) && at('p', '0.4.0') && fs.readFileSync(lockFile).equals(lockHere), tail(brokenRun));
  }
  }

  // ---------- a pinned pack the owner lets stop (--allow-stopped) ----------
  if (want('5')) {
    // Two pinned packs. Core 2.0.0 is outside the range of every release of `one`; `two` gets a release that fits it,
    // and provides the launch adapter, so the launch preflight builds the candidate lock too.
    const org = path.join(TMP, 'stop-org');
    const V = path.join(org, 'versions');
    const ws = path.join(org, 'dodd');
    const lockFile = path.join(ws, 'dodd.packs.lock.json');
    const src = (name) => path.join(TMP, 'stop-src', name);
    const link = (name) => (name === 'dodd-core' ? path.join(org, name) : path.join(org, 'packages', name));
    const of = (name, version, core) => ({ 'dodd.pack.yaml': manifest(version, { id: `fixture-${name}`, host: { core } }) });
    coreFixture(src('dodd-core'));
    put(src('dodd-core'), 'ops/scripts/migrate.mjs', 'process.exit(process.env.FIXTURE_MIGRATE_FAIL ? 1 : 0);\n');
    initRepo(src('dodd-core'));
    release(src('dodd-core'), '1.0.0');
    for (const name of ['one', 'two']) {
      put(src(name), `modules/m-${name}/dodd.module.yaml`, `name: m-${name}\n${name === 'two' ? 'launchAdapter:\n  version: 1\n  entry: adapter.mjs\n' : ''}`);
      put(src(name), `modules/m-${name}/adapter.mjs`, "throw new Error('a static preflight ran the adapter');\n");
      initRepo(src(name));
      release(src(name), '0.1.0', of(name, '0.1.0', '>=1.0.0 <2.0.0'));
    }
    const repos = {};
    fs.mkdirSync(path.join(org, 'packages'), { recursive: true });
    for (const [name, version] of [['dodd-core', '1.0.0'], ['one', '0.1.0'], ['two', '0.1.0']]) {
      const store = path.join(V, `${name}.git`);
      git(TMP, 'clone', '-q', '--bare', src(name), store);
      repos[name] = { link: link(name), store, current: version, previous: null };
    }
    writeState(V, { repos });
    const prepareCore = (version) => {
      const dir = prepareVersion(V, { name: 'dodd-core', store: repos['dodd-core'].store }, version);
      for (const [pkg, f] of [['job-config', 'src'], ['job-config', 'node_modules'], ['core-lib', 'node_modules']]) { const l = path.join(dir, 'packages', pkg, f); flipLink(l, path.join(CORE, 'packages', pkg, f)); outward.push(l); }
      return dir;
    };
    flipLink(link('dodd-core'), prepareCore('1.0.0'));
    for (const name of ['one', 'two']) {
      flipLink(link(name), prepareVersion(V, { name, store: repos[name].store }, '0.1.0'));
      // The store names a dodd-zone repository and fetches from the local source: no network.
      git(TMP, '--git-dir', repos[name].store, 'config', 'remote.origin.url', `https://github.com/dodd-zone/${name}.git`);
      git(TMP, '--git-dir', repos[name].store, 'config', `url.${src(name).replace(/\\/g, '/')}.insteadOf`, `https://github.com/dodd-zone/${name}.git`);
      git(link(name), 'fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/dodd/release-check/main');
    }
    put(ws, 'content/.keep', '');
    put(ws, 'dodd.config.yaml', 'launch:\n  strategy: m-two\nmoduleRoots:\n  - ../packages/one/modules\n  - ../packages/two/modules\n');
    const run = (script, args, extra = {}) => spawnSync(process.execPath, [path.join(link('dodd-core'), 'ops', 'scripts', script), '--ws', ws, ...args], { encoding: 'utf8', env: { ...env, ...extra } });
    const up = (args, extra) => run('upgrade.mjs', ['--port', port, ...args], extra);
    const packs = (...args) => { const r = spawnSync(process.execPath, [path.join(link('dodd-core'), 'ops', 'scripts', 'packs.mjs'), ...args, '--ws', ws, '--json'], { encoding: 'utf8', env }); try { return JSON.parse(r.stdout); } catch { return { error: tail(r) }; } };
    const plan = (...args) => { const r = up(['--check', '--json', ...args]); return r.status === 0 ? JSON.parse(r.stdout) : { error: tail(r) }; };
    const at = (...versions) => ['dodd-core', 'one', 'two'].every((name, i) => samePath(link(name), path.join(V, `${name}@${versions[i]}`)));
    const bytes = () => fs.readFileSync(lockFile);
    const pin = (name) => JSON.parse(bytes())?.packs[`fixture-${name}`];
    // What the core that runs now makes of the lock that is on the disk.
    const gate = () => Object.fromEntries((packs('check').packs ?? []).map((p) => [p.id, p.held ? p.reasons.join() : 'active']));
    const STOP = ['--allow-stopped', 'fixture-one'];

    packs('lock', '--write', '--expected-plan', packs('lock', '--preview').planId);
    const start = bytes();
    const onePin = JSON.stringify(pin('one'));
    check('stopped: both packs are pinned as releases and active on core 1.0.0', pin('one')?.origin === 'release' && pin('two')?.origin === 'release' && gate()['fixture-one'] === 'active' && gate()['fixture-two'] === 'active', JSON.stringify(gate()));

    release(src('dodd-core'), '2.0.0');
    const neither = plan();
    prepareCore('2.0.0');
    check('stopped: without a consent both packs refuse, and the refusal names the option',
      neither.problems?.filter((p) => p.code === 'pack-incompatible').length === 2 && neither.problems.every((p) => p.message.includes(`--allow-stopped ${p.pack}`)), JSON.stringify(neither.problems ?? neither));
    const half = up(['--yes', ...STOP]);
    check('stopped: two pinned packs with only one named: the other one still refuses, nothing moves',
      half.status === 2 && /no release of pack 'fixture-two' supports core v2\.0\.0/.test(half.stderr) && !/no release of pack 'fixture-one'/.test(half.stderr) && at('1.0.0', '0.1.0', '0.1.0') && bytes().equals(start), tail(half));

    // The pack that provides the launcher cannot stop. Without it, both named packs stop, and no pin changes.
    const config = fs.readFileSync(path.join(ws, 'dodd.config.yaml'), 'utf8');
    put(ws, 'dodd.config.yaml', config.replace(/^launch:\n.*\n/, ''));
    const bothNamed = up(['--phase', 'prepare', ...STOP, '--allow-stopped', 'fixture-two']);
    const bothTxn = last(ws);
    check('stopped: a core update with both pinned packs named is prepared, with the lock bytes unchanged',
      bothNamed.status === 0 && bothTxn.state === 'prepared' && fs.readFileSync(path.join(ws, '.dodd', 'updates', 'txn', bothTxn.id, 'to.lock.json')).equals(start), tail(bothNamed));
    if (bothTxn.state === 'prepared') up(['--phase', 'rollback', '--txn', bothTxn.id]);
    put(ws, 'dodd.config.yaml', config);

    release(src('two'), '0.2.0', of('two', '0.2.0', '>=1.0.0 <3.0.0'));
    const go = plan(...STOP);
    check('stopped: the plan with one pack named and the other one moving has no blocker',
      go.blockers?.length === 0 && go.consents?.stopped?.join() === 'fixture-one' && go.lock?.changes?.map((c) => c.id).join() === 'fixture-two', JSON.stringify(go.blockers ?? go));

    // The consent is for the core range only: installed bytes the lock does not pin still refuse, also for the named pack.
    const file = path.join(link('one'), 'dodd.pack.yaml');
    const released = fs.readFileSync(file);
    fs.appendFileSync(file, '\n# edited\n');
    const edited = up(['--yes', ...STOP]);
    fs.writeFileSync(file, released);
    check('stopped: the named pack with changed files still refuses for that reason, nothing moves',
      edited.status === 2 && /fixture-one: artifact-mismatch/.test(edited.stderr) && at('1.0.0', '0.1.0', '0.1.0') && bytes().equals(start), tail(edited));

    // Half-way: a step that fails goes back by itself, a crash goes back with --recover.
    const failing = up(['--yes', ...STOP], { FIXTURE_MIGRATE_FAIL: '1' });
    check('stopped: an update that fails after the switch puts the lock file back, and both packs are active again',
      failing.status === 2 && last(ws).state === 'rolled-back' && at('1.0.0', '0.1.0', '0.1.0') && bytes().equals(start) && gate()['fixture-one'] === 'active' && gate()['fixture-two'] === 'active', tail(failing));
    const crash = up(['--yes', ...STOP], { DODD_UPGRADE_FAULT: 'after:link:dodd-core' });
    const crashed = last(ws).state;
    const mid = pin('two')?.version;
    const recovered = up(['--recover', '--yes']);
    check('stopped: a crash in the switch, with the new lock on the disk already, is recovered to the old lock file',
      crash.status === 70 && crashed === 'switching' && mid === '0.2.0' && recovered.status === 0 && at('1.0.0', '0.1.0', '0.1.0') && bytes().equals(start) && gate()['fixture-one'] === 'active', `${mid} ${tail(crash)} ${tail(recovered)}`);

    const updated = () => at('2.0.0', '0.1.0', '0.2.0') && JSON.stringify(pin('one')) === onePin && pin('two')?.version === '0.2.0' &&
      pin('two').commit === git(src('two'), 'rev-parse', 'v0.2.0^{commit}') && gate()['fixture-one'] === 'core-out-of-range' && gate()['fixture-two'] === 'active';
    const done = up(['--yes', ...STOP]);
    check('stopped: after the update the lock file pins the installed release of each pack; only the core range holds the named one',
      done.status === 0 && last(ws).state === 'committed' && updated(), `${tail(done)} ${JSON.stringify(gate())}`);
    const back = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'versions.mjs'), 'rollback', '--yes', '--ws', ws, '--core', path.join(V, 'dodd-core@2.0.0'), '--port', port], { encoding: 'utf8', env });
    check('stopped: after a rollback the lock file has the old bytes, and both packs are active on the old core',
      done.status === 0 && back.status === 0 && at('1.0.0', '0.1.0', '0.1.0') && bytes().equals(start) && gate()['fixture-one'] === 'active' && gate()['fixture-two'] === 'active', tail(back));

    // On the new core the pack is held already. A later update of another pack builds the lock again: it needs the name again.
    const again = up(['--yes', ...STOP]);
    release(src('two'), '0.3.0', of('two', '0.3.0', '>=1.0.0 <3.0.0'));
    const held = bytes();
    const unnamed = up(['--yes']);
    check('stopped: a later pack-only update that does not name the held pack still refuses, nothing moves',
      again.status === 0 && unnamed.status === 2 && /fixture-one: core-out-of-range: .*\(--allow-stopped fixture-one keeps it/.test(unnamed.stderr) && at('2.0.0', '0.1.0', '0.2.0') && bytes().equals(held), tail(unnamed));
    const later = up(['--yes', '--only', 'fixture-two', ...STOP]);
    check('stopped: named again, the other pack moves alone and the held pack keeps its pin',
      later.status === 0 && at('2.0.0', '0.1.0', '0.3.0') && pin('two')?.version === '0.3.0' && JSON.stringify(pin('one')) === onePin && gate()['fixture-two'] === 'active', tail(later));

    // A pack in a plain folder (an adopted pin, no git checkout) is held the same way, and its name counts in a pack-only update too.
    const plain = path.join(org, 'packages', 'three');
    put(plain, 'dodd.pack.yaml', of('three', '0.1.0', '>=1.0.0 <2.0.0')['dodd.pack.yaml']);
    put(plain, 'modules/m-three/dodd.module.yaml', 'name: m-three\n');
    fs.appendFileSync(path.join(ws, 'dodd.config.yaml'), '  - ../packages/three/modules\n');
    const { installedIdentity } = await import('../../packages/core-lib/src/pack-gate.mjs');
    const { parsePackManifest } = await import('../../packages/core-lib/src/pack-host.mjs');
    const withThree = JSON.parse(bytes());
    withThree.packs['fixture-three'] = { version: '0.1.0', source: 'local', origin: 'adopted', modules: ['m-three'],
      artifact: installedIdentity(plain, parsePackManifest(JSON.parse(fs.readFileSync(path.join(plain, 'dodd.pack.yaml'), 'utf8'))).manifest) };
    fs.writeFileSync(lockFile, `${JSON.stringify(withThree, null, 2)}\n`);
    const threePin = JSON.stringify(pin('three'));
    release(src('two'), '0.4.0', of('two', '0.4.0', '>=1.0.0 <3.0.0'));
    const heldThree = gate()['fixture-three'];
    const oneNamed = up(['--yes', ...STOP]);
    const bothHeld = up(['--yes', ...STOP, '--allow-stopped', 'fixture-three']);
    check('stopped: a held pack outside any git checkout refuses a pack-only update unnamed, and keeps its adopted pin when named',
      heldThree === 'core-out-of-range' && oneNamed.status === 2 && /fixture-three: core-out-of-range/.test(oneNamed.stderr) &&
      bothHeld.status === 0 && at('2.0.0', '0.1.0', '0.4.0') && JSON.stringify(pin('three')) === threePin && JSON.stringify(pin('one')) === onePin, `${heldThree} ${tail(oneNamed)} ${tail(bothHeld)}`);
  }

  // ---------- a single checkout (D24) ----------
  if (want('3')) {
  const sCore = path.join(TMP, 'single', 'dodd-core');
  const sWs = path.join(TMP, 'single', 'ws');
  coreFixture(sCore);
  initRepo(sCore);
  release(sCore, '1.0.0');
  fs.symlinkSync(path.join(CORE, 'packages', 'job-config', 'node_modules'), path.join(sCore, 'packages', 'job-config', 'node_modules'), LINK);
  outward.push(path.join(sCore, 'packages', 'job-config', 'node_modules'));
  fs.symlinkSync(path.join(CORE, 'packages', 'core-lib', 'node_modules'), path.join(sCore, 'packages', 'core-lib', 'node_modules'), LINK);
  outward.push(path.join(sCore, 'packages', 'core-lib', 'node_modules'));
  const bare = path.join(TMP, 'single', 'origin.git');
  git(TMP, 'init', '-q', '--bare', '-b', 'main', bare);
  git(sCore, 'remote', 'add', 'origin', bare);
  git(sCore, 'push', '-q', 'origin', 'main');
  git(sCore, 'switch', '-q', '-c', 'next');
  const publish = (version, edits) => { git(sCore, 'switch', '-q', 'next'); release(sCore, version, edits); git(sCore, 'push', '-q', 'origin', 'next:main', '--tags'); git(sCore, 'switch', '-q', 'main'); };
  git(sCore, 'switch', '-q', 'main');
  put(sWs, 'content/.keep', '');
  put(sWs, 'dodd.config.yaml', 'moduleRoots: []\n');
  const bin = path.join(TMP, 'bin');
  put(bin, 'pnpm.cmd', '@if "%1"=="--version" (echo %FIXTURE_PNPM%) else (echo installed>>node_modules\\installs)\r\n');
  put(bin, 'pnpm', '#!/bin/sh\nif [ "$1" = --version ]; then echo "$FIXTURE_PNPM"; else echo installed >> node_modules/installs; fi\n');
  fs.chmodSync(path.join(bin, 'pnpm'), 0o755);
  const sEnv = { ...env, APPDATA: bin, npm_config_prefix: bin };
  for (const key of Object.keys(sEnv)) if (key.toUpperCase() === 'PATH') delete sEnv[key];
  sEnv.PATH = bin + path.delimiter + process.env.PATH;
  const sUp = (args, version = '10.33.2', ws = sWs) => spawnSync(process.execPath, [path.join(sCore, 'ops', 'scripts', 'upgrade.mjs'), '--ws', ws, '--port', port, ...args], { cwd: sCore, encoding: 'utf8', env: { ...sEnv, FIXTURE_PNPM: version } });
  const v100 = git(sCore, 'rev-parse', 'HEAD');
  publish('1.1.0', { 'ops/scripts/migrate.mjs': migrateStub(1) });
  const s1 = JSON.parse(sUp(['--check', '--json']).stdout);
  const sFail = sUp(['--yes', '--expected-plan', s1.planId]);
  check('D24: in a single checkout a failed migration resets the checkout to its from revision; journal rolled-back',
    sFail.status === 2 && git(sCore, 'rev-parse', 'HEAD') === v100 && git(sCore, 'status', '--porcelain') === '' && last(sWs).state === 'rolled-back' && last(sWs).layout === 'single', tail(sFail));
  put(sCore, 'node_modules/installs', '');
  const installs = () => fs.readFileSync(path.join(sCore, 'node_modules/installs'), 'utf8').trim();
  publish('1.2.0', { 'ops/scripts/migrate.mjs': migrateStub(0), 'package.json': JSON.stringify({ name: 'dodd-core', packageManager: 'pnpm@10.33.2' }), 'pnpm-lock.yaml': '' });
  const s2 = JSON.parse(sUp(['--check', '--json']).stdout);
  const before = journals(sWs).length;
  const newPin = sUp(['--yes'], '9.15.0');
  check('D24: a pin introduced by the target is checked before creating a journal',
    newPin.status === 2 && /requires pnpm 10\.33\.2.*found 9\.15\.0/.test(newPin.stderr) && journals(sWs).length === before && git(sCore, 'rev-parse', 'HEAD') === v100, tail(newPin));
  const sOk = sUp(['--yes', '--expected-plan', s2.planId]);
  check('D24: a single checkout fast-forwards to the release and commits the transaction',
    sOk.status === 0 && git(sCore, 'rev-parse', 'HEAD') === git(sCore, 'rev-parse', 'v1.2.0^{commit}') && last(sWs).state === 'committed', tail(sOk));

  publish('1.3.0');
  const previous = git(sCore, 'rev-parse', 'HEAD');
  const reflog = git(sCore, 'reflog', '-1', '--format=%gs');
  const count = journals(sWs).length;
  const stale = sUp(['--yes', '--to', '1.3.0'], '9.15.0');
  check('D24: both tags pin 10.33.2, stale PATH leaves HEAD, installs and journal unchanged',
    stale.status === 2 && /requires pnpm 10\.33\.2.*found 9\.15\.0/.test(stale.stderr) && git(sCore, 'rev-parse', 'HEAD') === previous &&
    git(sCore, 'reflog', '-1', '--format=%gs') === reflog && installs() === 'installed' &&
    journals(sWs).length === count && last(sWs).state === 'committed', `journal ${last(sWs).state}, ${tail(stale)}`);
  const retry = sUp(['--yes', '--to', '1.3.0']);
  check('D24: correcting PATH allows an immediate retry without recovery',
    retry.status === 0 && git(sCore, 'rev-parse', 'HEAD') === git(sCore, 'rev-parse', 'v1.3.0^{commit}') && last(sWs).state === 'committed', tail(retry));

  // A driver can have a different PATH when it commits an already prepared transaction.
  publish('1.4.0');
  const head = git(sCore, 'rev-parse', 'HEAD');
  for (const phase of ['commit', 'rollback']) {
    const ws = path.join(TMP, 'single', phase);
    put(ws, 'content/.keep', '');
    put(ws, 'dodd.config.yaml', 'moduleRoots: []\n');
    const log = installs();
    const ready = sUp(['--phase', 'prepare'], '10.33.2', ws);
    const step = (name, version) => sUp(['--phase', name, '--txn', last(ws).id, '--yes'], version, ws);
    if (phase === 'rollback') step('commit', '10.33.2');
    const refused = step(phase, '9.15.0');
    check(`D24: stale PATH at ${phase} finishes rollback, warning if dependencies may have changed`,
      ready.status === 0 && last(ws).state === 'rolled-back' && git(sCore, 'rev-parse', 'HEAD') === head &&
      /requires pnpm 10\.33\.2/.test(refused.stderr) && (phase === 'commit' ? refused.status === 2 && installs() === log && !/run pnpm install/i.test(refused.stderr) :
        refused.status === 0 && installs() !== log && /run pnpm install/i.test(refused.stderr)), `journal ${last(ws).state}, ${tail(refused)}`);
  }

  // Migration 0021 (Dodd's rules in the workspace): said at the end, and only when it stays.
  const real = (...f) => Object.fromEntries(f.map((x) => [x, fs.readFileSync(path.join(CORE, x), 'utf8')]));
  const failing = "if (process.env.FIXTURE_VERIFY_FAIL && !process.argv.includes('--what-if')) process.exit(1);\n";
  const gate = real('ops/scripts/packs.mjs')['ops/scripts/packs.mjs'], top = gate.startsWith('#!') ? gate.indexOf('\n') + 1 : 0;
  publish('1.5.0', { ...real('ops/scripts/migrate.mjs', 'migrations/0021-core-rules-copy.mjs'), 'ops/scripts/packs.mjs': gate.slice(0, top) + failing + gate.slice(top), 'CLAUDE.core.md': 'rules one\n' });
  const mine = '# Mine\n@../dodd-core/CLAUDE.core.md\n', copy = path.join(sWs, '.claude/rules/dodd-core.md');
  put(sWs, 'CLAUDE.md', mine);
  sEnv.FIXTURE_VERIFY_FAIL = '1';
  const undone = sUp(['--yes']);
  delete sEnv.FIXTURE_VERIFY_FAIL;
  check("an update that goes back after the migration doesn't say that Dodd's rules were written; every byte is as before",
    undone.status === 2 && last(sWs).state === 'rolled-back' && !!last(sWs).migrationRun && !/^Dodd's rules/m.test(undone.stdout + undone.stderr) && fs.readFileSync(path.join(sWs, 'CLAUDE.md'), 'utf8') === mine && !fs.existsSync(copy), tail(undone));
  const told = sUp(['--yes']);
  const saidLines = (x) => x.stdout.split('\n').filter((l) => l.startsWith("Dodd's rules"));
  check('an update that changed CLAUDE.md and wrote the rules says so once, after everything else is done',
    told.status === 0 && saidLines(told).join('|') === "Dodd's rules: CLAUDE.md was changed and .claude/rules/dodd-core.md written." && told.stdout.indexOf("\nDodd's rules") > told.stdout.indexOf('Checking the install') && !/nothing to do by hand/.test(told.stdout), tail(told));
  const newer = fs.readFileSync(copy, 'utf8').replace('Dodd 1.5.0', 'Dodd 9.0.0');
  fs.writeFileSync(copy, newer);
  publish('1.6.0', { 'CLAUDE.core.md': 'rules two\n' });
  const left = sUp(['--yes']);
  check('an update that leaves a newer copy alone says so', left.status === 0 && fs.readFileSync(copy, 'utf8') === newer && saidLines(left).length === 1 && /is from Dodd 9\.0\.0, newer than this Dodd \(1\.6\.0\)/.test(saidLines(left)[0]), tail(left));
  fs.writeFileSync(copy, newer.replace('Dodd 9.0.0', 'Dodd 1.5.0'));
  publish('1.7.0', { 'CLAUDE.core.md': 'rules two\n\n' });
  const again = sUp(['--yes']);
  put(sWs, 'mine.md', '# Dodd — AI Operations Center\n');
  fs.appendFileSync(path.join(sWs, 'CLAUDE.md'), '@mine.md\n');
  publish('1.7.1', { 'CLAUDE.core.md': '# Dodd — AI Operations Center\n' });
  put(sWs, '.claude/rules/dodd-core.md', '# Dodd — AI Operations Center\n');
  const twice = sUp(['--yes']);
  check('an update names rules that load twice, and leaves both', twice.status === 0 && saidLines(twice).join('|').startsWith("Dodd's rules: loaded twice: ") && saidLines(twice).length === 1 && fs.existsSync(path.join(sWs, 'mine.md')), tail(twice));
  fs.rmSync(path.join(sWs, 'mine.md'));
  fs.rmSync(copy);
  put(sWs, 'CLAUDE.md', '# Mine\n');
  publish('1.7.2');
  sUp(['--yes']);
  publish('1.8.0');
  const quiet = sUp(['--yes']);
  check('an update that changed nothing of the rules says nothing', again.status === 0 && saidLines(again).length === 1 && quiet.status === 0 && !saidLines(quiet).length, tail(quiet));
  }

  // ---------- release artifacts: update-acceptance.mjs --artifacts (fixture cores, offline) ----------
  if (want('4')) {
  // The full run works in this test's own --out folder; without --out the install is deleted at the end.
  const tmpRoot = path.join(TMP, 'tmp');
  fs.mkdirSync(tmpRoot);
  const scratchRoot = path.join(tmpRoot, 'dodd-scratch');
  const scratchEnv = { ...env, TMPDIR: tmpRoot, TEMP: tmpRoot, TMP: tmpRoot };
  const acc = (extra, timeout = 15 * 60_000, more = {}) => {
    const r = spawnSync(process.execPath, [path.join(CORE, 'ops', 'scripts', 'update-acceptance.mjs'), '--artifacts', ...extra], { encoding: 'utf8', env: { ...scratchEnv, ...more }, timeout });
    // A run with a stalled command: its thread states in full, because tail() below shows only the end of stderr.
    const at = r.stderr?.indexOf('update-acceptance: the threads of ') ?? -1;
    if (at >= 0) console.log(r.stderr.slice(at).trimEnd().split('\n').map((l) => `  ${l}`).join('\n'));
    return r;
  };
  // An install's dependency links point into this checkout: removed first at the end, never followed.
  const linksOf = (dir) => { const nm = path.join(dir, 'node_modules'); for (const n of fs.existsSync(nm) ? fs.readdirSync(nm) : []) outward.push(path.join(nm, n)); };
  const depLink = path.join(CORE, 'packages', 'job-config', 'node_modules');
  const ev = path.join(TMP, 'own-out');
  const r = acc(['--out', ev]);
  linksOf(ev);
  // Under a minute on Linux, up to five on a busy Windows PC. If it stalls, the limit here must not be the first to notice:
  // update-acceptance stops a single command after 3 minutes and says which row, and which command, held it.
  if (r.error) console.log(`  update-acceptance did not finish (${r.error.code ?? r.error.message}); what it printed:\n${String(r.stdout ?? '').split('\n').map((l) => `    ${l}`).join('\n')}\n  and its newest logs: ${(() => { try { return fs.readdirSync(path.join(ev, 'logs')).slice(-3).join(', '); } catch { return 'none'; } })()}`);
  let report = null;
  try { report = JSON.parse(fs.readFileSync(path.join(ev, 'report.json'), 'utf8')); } catch { /* reported below */ }
  for (const id of ['a-setup', 'a-git2art', 'a-crossback', 'a-art2art', 'a-rollback', 'a-crash', 'a-cache', 'a-lock', 'a-changed', 'a-retry']) {
    const row = report?.rows?.find((x) => x.id === id);
    if (row?.blockedBy) { console.log(`BLOCKED release artifacts ${id} by ${row.blockedBy}`); continue; }
    check(`release artifacts ${id}: ${row?.title ?? 'missing'}`, row?.ok === true, row ? JSON.stringify(row.checks.filter((c) => !c.ok).concat(row.error ? [row.error] : [])) : tail(r));
  }
  check('release artifacts: every row passed', r.status === 0 && report?.failed === 0, tail(r));
  // Deliberately omit the prerequisite releases. There must be one cause, no further writes.
  const evBlocked = path.join(TMP, 'evidence-blocked');
  const ids = ['a-rollback', 'a-crash', 'a-cache', 'a-changed', 'a-retry'];
  const broken = acc(['--rows', ids.join(','), '--out', evBlocked]);
  linksOf(evBlocked);
  const blocked = JSON.parse(fs.readFileSync(path.join(evBlocked, 'report.json'), 'utf8'));
  check('release artifacts: a failed rollback blocks dependent rows without running their commands',
    broken.status === 1 && blocked.rows.map((x) => x.id).join() === ids.join() && blocked.passed === 0
    && /needs the release pair/.test(blocked.rows[0].error)
    && blocked.rows.slice(1).every((x) => !x.ok && x.blockedBy === 'a-rollback' && !x.commands.length && !x.checks.length)
    && !/ENOENT|TypeError/.test(broken.stdout), tail(broken));

  // Without --out the install lies under the scratch root and is deleted at the end; the links into this checkout go as links.
  const k = acc(['--rows', 'a-setup,a-git2art']);
  check('update-acceptance without --out: only the named rows run, and the install is deleted at the end', k.status === 0 && /\n2\/2 rows passed/.test(k.stdout) && k.stdout.includes(scratchRoot) && fs.readdirSync(scratchRoot).length === 0, tail(k));
  check('update-acceptance without --out: the links into this checkout were removed as links, never followed', fs.existsSync(depLink));
  const bad = acc(['--rows', 'no-such-row']);
  check('update-acceptance --rows: a name that matches no row is refused (exit 2) and nothing is left behind', bad.status === 2 && /names no row/.test(bad.stderr) && fs.readdirSync(scratchRoot).length === 0, tail(bad));
  const odd = ['--evidence', '--keep-install', '--json'].map((o) => acc([o]));
  check('update-acceptance: an unknown option is refused (exit 2) and nothing is left behind', odd.every((r) => r.status === 2 && /unknown option --/.test(r.stderr)) && fs.readdirSync(scratchRoot).length === 0, tail(odd[0]));
  const full = acc(['--rows', 'a-setup', '--out', ev]);
  check('update-acceptance: an --out folder that is not empty is refused', full.status === 2 && /is not empty/.test(full.stderr), tail(full));

  // A command that never exits is stopped at its limit and named, not left to hold the run to the caller's limit.
  const t0 = Date.now();
  const hung = acc(['--rows', 'a-setup', '--out', path.join(TMP, 'evidence-hang')], 60_000, { DODD_UPDATE_ACCEPTANCE_FAULT: 'hang', DODD_UPDATE_ACCEPTANCE_CMD_TIMEOUT_MS: '3000' });
  linksOf(path.join(TMP, 'evidence-hang'));
  check('update-acceptance: a command that never exits is stopped at its limit and named, with its log', hung.status !== 0 && !hung.error && Date.now() - t0 < 45_000 && /fault-hang \(pid \d+\) stalled: no exit in 3 s.*fixture: waiting/.test(`${hung.stderr}${hung.stdout}`), tail(hung));
  if (process.platform === 'linux') {
    // What a stall needs to be explained afterwards: each thread with its name, state and the kernel function it waits in.
    // Only the stopped command's file: with this short limit a slow command of a-setup may leave one too.
    const pid = /fault-hang \(pid (\d+)\) stalled/.exec(`${hung.stderr}${hung.stdout}`)?.[1];
    const states = (() => { try { return fs.readFileSync(path.join(TMP, 'evidence-hang', 'logs', `stall-${pid}.txt`), 'utf8'); } catch { return ''; } })();
    check('update-acceptance: the threads of the stopped command are saved with its log and printed, and the message names the file', /fixture: waiting/.test(states) && hung.stderr.includes(states.trim())
      && states.split('\n').filter((l) => /^ {2}\d+ \S+ state=[A-Z] wchan=\S+ ticks=\d+$/.test(l)).length > 1 && `${hung.stderr}${hung.stdout}`.includes(`stall-${pid}.txt has the states of its threads`), states || tail(hung));
  }
  const inScratch = acc(['--rows', 'a-setup', '--out', path.join(scratchRoot, 'mine')]);
  check('update-acceptance: an --out inside the scratch root is refused (the sweeper would remove it), nothing created', inScratch.status === 2 && /inside the scratch root/.test(inScratch.stderr) && !fs.existsSync(path.join(scratchRoot, 'mine')), tail(inScratch));

  {
    // An --out that reaches the scratch root through a link, or is a child named `..x`, is the scratch root's.
    fs.mkdirSync(scratchRoot, { recursive: true });
    const viaLink = path.join(TMP, 'via-link');
    fs.symlinkSync(scratchRoot, viaLink, LINK);
    outward.push(viaLink); // removed as a link at the end, never followed
    const l1 = acc(['--rows', 'a-setup', '--out', path.join(viaLink, 'mine')]);
    check('update-acceptance: an --out that reaches the scratch root through a link is refused, nothing created', l1.status === 2 && /inside the scratch root/.test(l1.stderr) && !fs.existsSync(path.join(scratchRoot, 'mine')), tail(l1));
    const l3 = acc(['--rows', 'a-setup', '--out', path.join(scratchRoot, '..caller')]);
    check('update-acceptance: a child of the scratch root named ..caller is inside it (only a whole .. component leaves it)', l3.status === 2 && /inside the scratch root/.test(l3.stderr) && !fs.existsSync(path.join(scratchRoot, '..caller')), tail(l3));
    // A link inside a sweepable folder that leads outside: the supplied path is under the root, so the sweeper would break it.
    const targetOut = path.join(TMP, 'link-target-out');
    fs.mkdirSync(targetOut, { recursive: true });
    const sweepable = path.join(scratchRoot, 'sweepable');
    fs.mkdirSync(sweepable, { recursive: true });
    const inner = path.join(sweepable, 'link');
    fs.symlinkSync(targetOut, inner, LINK);
    outward.push(inner);
    const l4 = acc(['--rows', 'a-setup', '--out', path.join(inner, 'run')]);
    check('update-acceptance: an --out through a link inside a folder of the scratch root is refused although it leads outside it, nothing created', l4.status === 2 && /inside the scratch root/.test(l4.stderr) && fs.readdirSync(targetOut).length === 0, tail(l4));
  }
  }
} finally {
  // Links into this checkout first, without following them, then the rest.
  for (const link of outward) { try { if (fs.lstatSync(link).isSymbolicLink()) (process.platform === 'win32' ? fs.rmdirSync : fs.unlinkSync)(link); } catch { /* gone */ } }
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { console.log(`(cleanup: ${e.message})`); }
}

console.log(`upgrade-txn selftest: ${passed}/${passed + failed} passed (${process.platform}/${process.arch})`);
process.exit(failed ? 1 : 0);
