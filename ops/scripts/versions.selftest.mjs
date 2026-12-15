#!/usr/bin/env node
// Selftest of the versions layout (lib/versions.mjs, versions.mjs): a fake org in a temp
// folder with a fake core and a fake pack (git repos with release tags), a fake workspace,
// and a fake Dodd MCP server for the smoke test. Nothing outside the temp folder is touched.
//   node ops/scripts/versions.selftest.mjs
// The lock probes (a process whose cwd is in a folder, a running exe from it) are Windows
// behaviour and run only there.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  flipLink, gcPlan, installPath, isJunction, linkTarget, liveLeases, parseVersionDir, prepareVersion, readState,
  removeVersionDir, repoName, samePath, smokeMcp, versionInfo, writeLease, writeState,
} from './lib/versions.mjs';
import { packRepos } from './lib/releases.mjs';
import { yamlLib } from './lib/migrations.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..');
const CLI = path.join(HERE, 'versions.mjs');
const win = process.platform === 'win32';
let failed = 0;
let passed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `\n     ${detail}` : ''}`);
};
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Kill a child and wait for its exit event (kill() only asks; on Windows the process can outlive a fixed sleep under load). */
const stop = (child, ms = 10000) => {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  const exited = new Promise((r) => child.once('exit', () => r(true)));
  child.kill();
  return Promise.race([exited, sleep(ms).then(() => false)]);
};
/**
 * removeVersionDir until it removes the folder or `ms` passes. After the holding process exits, Windows (or a
 * scanner still reading the exe that was copied in) can keep the folder briefly; under the load of the full CI
 * sequence that outlasted a fixed 400 ms wait (release 0.28.0's --prepare, three times). Returns the last result,
 * how long it waited and how many tries it took.
 */
const removeWhenFree = async (dir, ms = 10000) => {
  const t0 = Date.now();
  let tries = 0;
  let rm;
  for (;;) {
    tries++;
    rm = removeVersionDir(null, dir);
    if (rm.removed || Date.now() - t0 >= ms) return { rm, waited: Date.now() - t0, tries };
    await sleep(250);
  }
};
/** The running processes with this image name, for a failure message (Windows only). */
const running = (image) => {
  const r = spawnSync('tasklist', ['/fi', `imagename eq ${image}`, '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const rows = (r.stdout || '').split(/\r?\n/).filter((l) => l.startsWith('"'));
  return rows.length ? rows.join('; ') : 'none';
};
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-versions-')));
const ORG = path.join(tmp, 'org');
const SRC = path.join(tmp, 'src');
fs.mkdirSync(ORG, { recursive: true });

// A fake Dodd MCP server: answers initialize and tools/list, says its version.
const FAKE_MCP = `import fs from 'node:fs';
const v = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
let b = '';
process.stdin.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l);
  if (m.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: v } } }) + '\\n');
  else if (m.method === 'tools/list') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'whoami', inputSchema: { type: 'object' } }] } }) + '\\n'); } });
`;

/** A source repo with releases v1.0.0 and v1.1.0 (package.json version follows the tag). */
function makeSource(name, files) {
  const dir = path.join(SRC, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  for (const v of ['1.0.0', '1.1.0']) {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: v }) + '\n');
    for (const [f, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), body);
    }
    fs.writeFileSync(path.join(dir, 'version.txt'), v);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', `v${v}`);
    git(dir, 'tag', `v${v}`);
  }
  return dir;
}
const coreSrc = makeSource('dodd-core', { '.gitignore': 'node_modules/\n', 'services/mcp/bin/dodd-mcp.mjs': FAKE_MCP });
const packSrc = makeSource('dodd-acme', { '.gitignore': 'node_modules/\n', 'modules/README.md': 'pack modules\n' });

// The prod checkouts at v1.0.0, as a single checkout install has them.
const coreDir = path.join(ORG, 'dodd-core');
const packDir = path.join(ORG, 'packages', 'dodd-acme');
fs.mkdirSync(path.dirname(packDir), { recursive: true });
git(tmp, 'clone', '-q', coreSrc, coreDir);
git(coreDir, 'checkout', '-q', 'v1.0.0');
git(tmp, 'clone', '-q', packSrc, packDir);
git(packDir, 'checkout', '-q', 'v1.0.0');
const WS = path.join(ORG, 'dodd');
fs.mkdirSync(path.join(WS, 'content'), { recursive: true });
fs.writeFileSync(path.join(WS, 'dodd.config.yaml'), 'moduleRoots:\n  - ../packages/dodd-acme/modules\n');

// ------------------------------------------------------------------ the pure parts
check('parseVersionDir', JSON.stringify(parseVersionDir('/x/dodd-core@0.25.0')) === JSON.stringify({ name: 'dodd-core', version: '0.25.0', legacy: false }) && parseVersionDir('/x/dodd-acme@1.2.3-legacy')?.legacy === true && parseVersionDir('/x/dodd-core') === null);
check('repoName strips @version', repoName('/x/versions/dodd-acme@0.7.0') === 'dodd-acme');
check('a single checkout is not in the layout', versionInfo(coreDir) === null && installPath(coreDir) === path.resolve(coreDir));

// ------------------------------------------------------------------ adopt
const port = await freePort();
const cli = (...a) => spawnSync(process.execPath, [CLI, ...a, '--core', coreDir, '--ws', WS, '--org', ORG, '--port', String(port)], { encoding: 'utf8', cwd: tmp });
let r = cli('status');
check('status: single checkouts', /Single checkouts/.test(r.stdout), r.stdout + r.stderr);
r = cli('adopt');
check('adopt without --yes changes nothing', r.status === 0 && /Nothing changed/.test(r.stdout) && !fs.existsSync(path.join(ORG, 'versions')), r.stdout + r.stderr);

// A process running from the checkout before adopt (cwd elsewhere) survives it.
const runner = spawn(process.execPath, ['-e', `const fs=require('fs');const p=${JSON.stringify(path.join(coreDir, 'version.txt'))};setInterval(()=>{},1000);process.stdout.write('up\\n')`], { cwd: tmp, stdio: ['ignore', 'pipe', 'ignore'] });
await new Promise((res) => runner.stdout.once('data', res));

// The dashboard port in use: adopt refuses.
const blocker = net.createServer().listen(port, '127.0.0.1');
await new Promise((res) => blocker.once('listening', res));
r = cli('adopt', '--yes');
check('adopt refuses while the dashboard port is in use', r.status !== 0 && /dashboard is running/.test(r.stderr), r.stdout + r.stderr);
blocker.close();
await sleep(100);

r = cli('adopt', '--yes');
const V = path.join(ORG, 'versions');
check('adopt --yes succeeds', r.status === 0 && /Adopted/.test(r.stdout), r.stdout + r.stderr);
check('core link is a junction to dodd-core@1.0.0', isJunction(coreDir) && samePath(linkTarget(coreDir), path.join(V, 'dodd-core@1.0.0')));
check('pack link is a junction to dodd-acme@1.0.0', isJunction(packDir) && samePath(linkTarget(packDir), path.join(V, 'dodd-acme@1.0.0')));
check('legacy folders kept for undo', fs.existsSync(path.join(V, 'dodd-core@1.0.0-legacy', 'version.txt')) && fs.existsSync(path.join(V, 'dodd-acme@1.0.0-legacy')));
check('bare stores made', fs.existsSync(path.join(V, 'dodd-core.git', 'HEAD')) && fs.existsSync(path.join(V, 'dodd-acme.git', 'HEAD')));
check('origin of the store is the checkout\'s origin', git(tmp, '--git-dir', path.join(V, 'dodd-core.git'), 'remote', 'get-url', 'origin') === coreSrc);
const st = readState(V);
check('state.json: current 1.0.0, no previous', st?.repos?.['dodd-core']?.current === '1.0.0' && st.repos['dodd-acme'].current === '1.0.0' && !st.repos['dodd-core'].previous && st.phase === 'adopted');
check('versionInfo through the junction', versionInfo(coreDir)?.name === 'dodd-core' && samePath(installPath(path.join(V, 'dodd-core@1.0.0')), coreDir));
check('packRepos names the pack without its version', packRepos(WS, yamlLib(CORE))[0]?.name === 'dodd-acme');
check('the process started before adopt still runs', runner.exitCode === null);
check('the release folder is clean in git (node_modules marker ignored)', git(path.join(V, 'dodd-core@1.0.0'), 'status', '--porcelain') === '');
r = cli('adopt', '--yes');
check('adopt twice refuses', r.status !== 0 && /already/.test(r.stderr), r.stderr);

// ------------------------------------------------------------------ an update: prepare 1.1.0 beside, smoke, flip
const repo = { name: 'dodd-core', store: path.join(V, 'dodd-core.git') };
const installs = [];
const d110 = prepareVersion(V, repo, '1.1.0', { install: (d) => installs.push(d) });
check('prepareVersion: a detached worktree at v1.1.0', fs.readFileSync(path.join(d110, 'version.txt'), 'utf8') === '1.1.0' && installs.length === 1);
check('prepareVersion reuses a finished folder', prepareVersion(V, repo, '1.1.0', { install: (d) => installs.push(d) }) === d110 && installs.length === 1);
const smokeStart = Date.now();
const smoke = smokeMcp(d110, WS, { timeoutMs: 30000 });
const smokeMs = Date.now() - smokeStart;
check('smokeMcp: the release folder\'s server answers', smoke.ok && smoke.tools === 1, JSON.stringify(smoke));
// It returns once tools/list answers, not when its timeout runs out.
check('smokeMcp: returns as soon as the server answers', smokeMs < 15000, `${smokeMs} ms with a 30000 ms timeout`);
check('smokeMcp: a folder without a server fails', !smokeMcp(path.join(V, 'dodd-acme@1.0.0'), WS).ok);
// Fake cores whose server answers tools/list in two writes 300 ms apart (an answer
// larger than one pipe read arrives the same way), or crashes at start.
const fakeCore = (name, server) => {
  const d = path.join(tmp, name);
  fs.mkdirSync(path.join(d, 'services', 'mcp', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(d, 'services', 'mcp', 'bin', 'dodd-mcp.mjs'), server);
  return d;
};
const SPLIT_MCP = `let b = '';
process.stdin.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l);
  if (m.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'split', version: '1' } } }) + '\\n');
  else if (m.method === 'tools/list') { const s = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: Array.from({ length: 600 }, (_, n) => ({ name: 'tool' + n, description: 'x'.repeat(100), inputSchema: { type: 'object' } })) } }) + '\\n';
    process.stdout.write(s.slice(0, 40)); setTimeout(() => process.stdout.write(s.slice(40)), 300); } } });
`;
const split = smokeMcp(fakeCore('core-split', SPLIT_MCP), WS, { timeoutMs: 30000 });
check('smokeMcp: an answer that arrives in pieces (here over 64 KB) counts', split.ok && split.tools === 600, JSON.stringify(split));
const crashStart = Date.now();
const crash = smokeMcp(fakeCore('core-crash', "process.exit(1);\n"), WS, { timeoutMs: 30000 });
const crashMs = Date.now() - crashStart;
check('smokeMcp: a server that crashes fails at once, not after the timeout', !crash.ok && crashMs < 15000, `${JSON.stringify(crash)} after ${crashMs} ms with a 30000 ms timeout`);
// A "session" running from 1.0.0 with a lease, started through the junction like Claude Code does.
const session = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
writeLease(path.join(V, 'dodd-core@1.0.0'), { kind: 'test', pid: session.pid });
flipLink(coreDir, d110);
check('flip: the link now resolves to 1.1.0', fs.readFileSync(path.join(coreDir, 'version.txt'), 'utf8') === '1.1.0');
const s2 = readState(V);
s2.repos['dodd-core'].previous = '1.0.0';
s2.repos['dodd-core'].current = '1.1.0';
writeState(V, s2);
check('liveLeases sees the session', liveLeases(V).some((l) => l.pid === session.pid));

// ------------------------------------------------------------------ gc
fs.mkdirSync(path.join(V, 'dodd-core@0.9.0'));
let plan = gcPlan(V);
const kept = Object.fromEntries(plan.keep.map((k) => [path.basename(k.dir), k.why]));
check('gc keeps current, previous, legacy', /current/.test(kept['dodd-core@1.1.0']) && /previous/.test(kept['dodd-core@1.0.0']) && /single checkout/.test(kept['dodd-core@1.0.0-legacy']), JSON.stringify(kept));
check('gc removes an unused old folder', plan.remove.map((x) => path.basename(x.dir)).includes('dodd-core@0.9.0'));
// A third release: 1.0.0 is no longer previous, but the session's lease keeps it.
const s3 = readState(V);
s3.repos['dodd-core'].previous = '1.1.0';
s3.repos['dodd-core'].current = '9.9.9';
writeState(V, s3);
plan = gcPlan(V);
check('gc keeps a folder a live session leases', plan.keep.some((k) => path.basename(k.dir) === 'dodd-core@1.0.0' && /lease/.test(k.why)), JSON.stringify(plan.keep));
await stop(session);
plan = gcPlan(V);
check('gc removes it once the session is gone (dead lease pruned)', plan.remove.some((x) => path.basename(x.dir) === 'dodd-core@1.0.0') && !liveLeases(V).length);
writeState(V, s2); // back to current 1.1.0, previous 1.0.0

if (win) {
  // Windows locks: a cwd inside, or a running exe from the folder, keeps it.
  const busy = path.join(V, 'dodd-core@0.8.0');
  fs.mkdirSync(busy);
  const cwdHolder = spawn(process.execPath, ['-e', "process.stdout.write('up');setInterval(()=>{},1000)"], { cwd: busy, stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((res) => cwdHolder.stdout.once('data', res));
  let rm = removeVersionDir(null, busy);
  check('remove refuses a folder that is a process\'s cwd (EBUSY)', !rm.removed && /working folder/.test(rm.why) && fs.existsSync(busy), rm.why);
  await stop(cwdHolder);
  fs.copyFileSync(process.execPath, path.join(busy, 'held.exe'));
  fs.writeFileSync(path.join(busy, 'keep.js'), '// a JS file that must survive a refused removal\n');
  const exeHolder = spawn(path.join(busy, 'held.exe'), ['-e', "process.stdout.write('up');setInterval(()=>{},1000)"], { cwd: tmp, stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((res) => exeHolder.stdout.once('data', res));
  for (const t0 = Date.now(); ;) {
    rm = removeVersionDir(null, busy);
    if (!/working folder/.test(rm.why || '') || Date.now() - t0 >= 10000) break;
    await sleep(250);
  }
  check('remove refuses a folder with a running exe and leaves it whole', !rm.removed && /loaded/.test(rm.why) && fs.existsSync(path.join(busy, 'keep.js')), rm.why);
  const exeExited = await stop(exeHolder);
  const freed = await removeWhenFree(busy);
  check('remove succeeds once nothing uses it', freed.rm.removed && !fs.existsSync(busy),
    `${freed.rm.why}; still refused after ${freed.waited} ms and ${freed.tries} tries; held.exe exited: ${exeExited}; held.exe processes: ${running('held.exe')}`);
  if (freed.rm.removed && freed.tries > 1) console.log(`     (the folder was freed after ${freed.waited} ms, ${freed.tries} tries)`);
}
const rm9 = removeVersionDir(path.join(V, 'dodd-core.git'), path.join(V, 'dodd-core@0.9.0'));
check('remove an unused folder', rm9.removed && !fs.existsSync(path.join(V, 'dodd-core@0.9.0')));

// ------------------------------------------------------------------ rollback, gc, undo through the CLI
r = cli('rollback', '--yes');
check('rollback --yes points the core back at 1.0.0', r.status === 0 && fs.readFileSync(path.join(coreDir, 'version.txt'), 'utf8') === '1.0.0' && readState(V).repos['dodd-core'].current === '1.0.0' && readState(V).repos['dodd-core'].previous === '1.1.0', r.stdout + r.stderr);
r = cli('status');
check('status lists the layout', /Versions layout/.test(r.stdout) && /dodd-core: .* current 1\.0\.0, previous 1\.1\.0/.test(r.stdout), r.stdout);
r = cli('gc');
check('gc without --yes changes nothing', r.status === 0 && /keep/.test(r.stdout));
r = cli('undo');
check('undo without --yes changes nothing', r.status === 0 && isJunction(coreDir), r.stdout + r.stderr);
r = cli('undo', '--yes');
check('undo --yes: the checkouts are folders again', r.status === 0 && !isJunction(coreDir) && !isJunction(packDir) && fs.existsSync(path.join(coreDir, '.git')) && fs.existsSync(path.join(packDir, '.git')), r.stdout + r.stderr);
check('undo: the checkout is the original one (still on its own clone)', git(coreDir, 'remote', 'get-url', 'origin') === coreSrc && git(coreDir, 'describe', '--tags') === 'v1.0.0');
check('undo: state.json set aside, so adopt can run again', !fs.existsSync(path.join(V, 'state.json')) && fs.readdirSync(V).some((f) => f.startsWith('state.undone-')));
check('the process started before adopt survived adopt, update and undo', runner.exitCode === null);
runner.kill();

// ------------------------------------------------------------------ adopt refuses what it must not move
git(coreDir, 'checkout', '-q', 'main');
fs.writeFileSync(path.join(coreDir, 'later.txt'), 'after the release');
git(coreDir, 'add', 'later.txt');
git(coreDir, 'commit', '-q', '-m', 'work after v1.1.0');
fs.rmSync(V, { recursive: true, force: true });
fs.writeFileSync(path.join(coreDir, 'dirty.txt'), 'x');
r = cli('adopt');
check('adopt refuses a checkout off a tag or with changes', r.status !== 0 && /not exactly at a release tag/.test(r.stderr) && /uncommitted/.test(r.stderr), r.stderr);

await sleep(200);
try {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
} catch {
  /* temp */
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
