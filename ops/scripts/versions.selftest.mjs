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
import { createHash } from 'node:crypto';
import {
  artifactOf, cacheGcPlan, flipLink, folderKind, folderRevision, gcPlan, installArtifact, installPath, isJunction, linkTarget, liveLeases,
  parseVersionDir, prepareArtifactVersion, prepareVersion, readReceipt, readState, removeVersionDir, repoName, samePath, smokeMcp,
  takeInstallLock, versionInfo, writeState, inspectArtifactFolder, installHolderGone, processBirth, replaceFromCache,
} from './lib/versions.mjs';
import { place } from '../../packages/core-lib/src/lock-owner.mjs';
import { readLock } from '../../packages/core-lib/src/locks.mjs';
import { cliSupersedesUpdate, installedRevision } from './lib/update-receipts.mjs';
import { artifactRepoState, packRepos } from './lib/releases.mjs';
import { CORE_REPO, assembleArtifact, createLink, sha256File } from './lib/release-artifact.mjs';
import { REPAIRABLE_NATIVE } from './lib/doctor-artifact.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { freePort } from './lib/free-port.mjs';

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

// Settings that can't be read say nothing about packs: adopt names the file, and moves no core without its packs.
const settings = path.join(WS, 'dodd.config.yaml');
const readableSettings = fs.readFileSync(settings, 'utf8');
fs.writeFileSync(settings, 'moduleRoots: [\n  broken: {');
r = cli('adopt');
check("adopt refuses while the workspace's settings can't be read", r.status !== 0 && /dodd\.config\.yaml can't be read, so its packs aren't known/.test(r.stderr), r.stdout + r.stderr);
r = spawnSync(process.execPath, [path.join(path.dirname(CLI), 'update-status.mjs'), '--ws', WS, '--json'], { encoding: 'utf8', cwd: tmp });
check('update-status says so too, in one line', r.status === 1 && r.stdout === '' && /^update-status: .*can't be read[^\n]*\n$/.test(r.stderr), r.stdout + r.stderr);
for (const [name, text] of [['a path without the dash', 'moduleRoots: ../packages/dodd-acme/modules\n'], ['a number', 'moduleRoots: 3\n'], ['a map', 'moduleRoots:\n  a: ../packages/dodd-acme/modules\n']]) {
  fs.writeFileSync(settings, text);
  r = cli('adopt');
  check(`adopt refuses when moduleRoots is ${name}`, r.status !== 0 && /dodd\.config\.yaml can't be read, so its packs aren't known: moduleRoots is not a list/.test(r.stderr), r.stdout + r.stderr);
}
for (const [name, bytes, why] of [['settings saved as UTF-16', Buffer.from('\ufeffmoduleRoots:\n  - ../packages/dodd-acme/modules\n', 'utf16le'), 'it holds no settings'], ['a word alone', 'dodd\n', 'it holds no settings'], ['an entry without a path', 'moduleRoots:\n  - ../packages/dodd-acme/modules\n  -\n', 'moduleRoots has an entry that is not a path']]) {
  fs.writeFileSync(settings, bytes);
  r = cli('adopt');
  check(`adopt refuses for ${name}`, r.status !== 0 && r.stderr.includes(`its packs aren't known: ${why}`), r.stdout + r.stderr);
}
fs.writeFileSync(settings, 'moduleRoots: [\n  broken: {');
fs.mkdirSync(path.join(WS, 'content'), { recursive: true });
r = spawnSync(process.execPath, [path.join(path.dirname(CLI), '..', '..', 'modules', 'updates', 'jobs', 'release-check', 'check.mjs')], { encoding: 'utf8', cwd: tmp, env: { ...process.env, DODD_HOME: WS } });
check('the release check says so too, and leaves its last answer', r.status === 1 && /^release-check: .*can't be read[^\n]*\n$/.test(r.stderr), r.stdout + r.stderr);
fs.writeFileSync(settings, readableSettings);

// Windows: a scanner that holds the folder for a moment. The link must not stay away.
if (process.platform === 'win32') {
  const [link, one, two] = ['held-link', 'held-one', 'held-two'].map((n) => path.join(tmp, n));
  for (const d of [one, two]) fs.mkdirSync(d);
  flipLink(link, one);
  const { symlinkSync, unlinkSync } = fs;
  const held = { unlink: 1, link: 1 };
  const busy = (kind, fn) => (...a) => { if (held[kind]-- > 0) throw Object.assign(new Error('held'), { code: 'EPERM' }); return fn(...a); };
  Object.assign(fs, { unlinkSync: busy('unlink', unlinkSync), symlinkSync: busy('link', symlinkSync) });
  let failed = null;
  try { flipLink(link, two); } catch (e) { failed = e; } finally { Object.assign(fs, { symlinkSync, unlinkSync }); }
  check('a link is switched although its folder is held for a moment', failed === null && samePath(linkTarget(link), two), String(failed));
}

// A process running from the checkout before adopt (cwd elsewhere) survives it.
const runner = spawn(process.execPath, ['-e', `const fs=require('fs');const p=${JSON.stringify(path.join(coreDir, 'version.txt'))};setInterval(()=>{},1000);process.stdout.write('up\\n')`], { cwd: tmp, stdio: ['ignore', 'pipe', 'ignore'] });
await new Promise((res) => runner.stdout.once('data', res));

// The dashboard port in use: adopt refuses.
const blocker = net.createServer().listen(port, '127.0.0.1');
await new Promise((res) => blocker.once('listening', res));
r = cli('adopt', '--yes');
check('adopt refuses while the dashboard port is in use', r.status !== 0 && /dashboard is running/.test(r.stderr), r.stdout + r.stderr);
// The way back names the start script this system has. The other systems are faked for this refusal only:
// it switches nothing.
for (const platform of ['win32', 'linux', 'darwin']) {
  const faked = `data:text/javascript,Object.defineProperty(process,'platform',{value:'${platform}'})`;
  const said = spawnSync(process.execPath, ['--import', faked, CLI, 'adopt', '--yes', '--core', coreDir, '--ws', WS, '--org', ORG, '--port', String(port)], { encoding: 'utf8', cwd: tmp }).stderr;
  check(`${platform}: the refusal names that system's start script`, platform === 'win32'
    ? /start\.bat/.test(said) && !/start\.sh/.test(said)
    : /start\.sh/.test(said) && !/start\.bat|\.ps1/.test(said), said);
}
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
let other = null;
try { prepareVersion(V, repo, '1.1.0', { revision: '0'.repeat(40) }); } catch (e) { other = e; }
check('prepareVersion: a folder with another commit says how to go on', /differs from the planned revision/.test(other?.message ?? '') && /gc --ws <workspace> --yes/.test(other.message) && /is deleted/.test(other.message) && /run the update again/.test(other.message), other?.message);
fs.rmSync(d110, { recursive: true, force: true });
let again = null;
try { again = prepareVersion(V, repo, '1.1.0', { install: (d) => installs.push(d) }); } catch (e) { again = e.message; }
check('prepareVersion makes a folder again that was deleted by hand, as the hint after a rollback says', again === d110, again);
// The default of Git for Windows: a release folder still has the release's own bytes, and Git calls it clean.
fs.rmSync(d110, { recursive: true, force: true });
const crlf = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'true' };
Object.assign(process.env, crlf);
try {
  prepareVersion(V, repo, '1.1.0', { install: (d) => installs.push(d) });
  const ignore = fs.readFileSync(path.join(d110, '.gitignore'), 'utf8');
  check('prepareVersion keeps the release\'s line endings with core.autocrlf=true', ignore.includes('\n') && !ignore.includes('\r') && git(d110, 'status', '--porcelain') === '', JSON.stringify(ignore));
} finally { for (const k of Object.keys(crlf)) delete process.env[k]; }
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
fs.mkdirSync(path.join(V, 'leases'), { recursive: true });
fs.writeFileSync(path.join(V, 'leases', `${session.pid}.json`), JSON.stringify({ pid: session.pid, kind: 'test', dir: path.join(V, 'dodd-core@1.0.0'), startedAt: new Date().toISOString() })); // as the Dodd MCP server writes it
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
check('rollback ends by naming this system\'s start script', new RegExp(`Start the dashboard \\(start\\.${process.platform === 'win32' ? 'bat' : 'sh'}\\)`).test(r.stdout), r.stdout);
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
const coreIndex = path.join(coreDir, '.git', 'index');
const indexBytes = fs.readFileSync(coreIndex);
fs.writeFileSync(coreIndex, 'not an index');
r = cli('adopt');
check('adopt says that a failed git status leaves the changes unknown', r.status !== 0 && /not known: git status failed \(/.test(r.stderr), r.stderr);
fs.writeFileSync(coreIndex, indexBytes);

// ------------------------------------------------------------------ release artifacts (kind artifact)
// Fixture releases of a small core tree (a workspace link, better-sqlite3's binary and another native
// file), installed offline from a folder of downloaded files, as the bootstrap CLI lays them out.
{
  const AV = path.join(tmp, 'aorg', 'versions');
  const DL = path.join(tmp, 'downloads');
  fs.mkdirSync(AV, { recursive: true });
  const commitOf = (v) => createHash('sha1').update(v).digest('hex');
  const release = async (version) => {
    const root = path.join(tmp, 'abuild', version);
    const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
    put('package.json', `${JSON.stringify({ name: 'dodd', version })}\n`);
    put('CHANGELOG.md', `# Changelog\n\n## ${version}\n\nFixture release.\n`);
    put('packages/x/package.json', '{"name":"@dodd/x"}\n');
    put('apps/control-plane/.next/server/app/icon.svg.body', 'runtime');
    put('packages/x/index.mjs', `export const v = ${JSON.stringify(version)};\n`);
    put(REPAIRABLE_NATIVE, 'abi-build');
    put('node_modules/other/other.node', 'other-native');
    createLink(root, { path: 'node_modules/@dodd/x', target: '../../packages/x', type: 'dir' });
    return assembleArtifact({ root, outDir: DL, release: { kind: 'core', name: 'dodd-core', repo: CORE_REPO, version, commit: commitOf(version), sourceDateEpoch: 1700000000, platform: process.platform, arch: process.arch, node: { version: process.version, abi: process.versions.modules } } });
  };
  const r100 = await release('1.0.0');
  await release('1.1.0');
  const noNative = () => {};
  const prep = (version, o = {}) => prepareArtifactVersion(AV, { name: 'dodd-core', repo: CORE_REPO }, version, { from: DL, ensureNative: noNative, ...o });
  const refused = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };
  const leftovers = () => fs.readdirSync(AV).filter((n) => n.includes('.extract-'));

  const listed = await artifactRepoState(path.join(tmp, 'abuild', '1.0.0'), { name: 'dodd-core', from: DL });
  check('artifact source: lists the folder\'s releases, newest above current offered with its commit', listed.tags.join() === '1.0.0,1.1.0' && listed.newer.join() === '1.1.0' && listed.commits['1.1.0'] === commitOf('1.1.0') && !listed.fetchError, JSON.stringify(listed));

  // A crash at each step before the rename leaves no release folder and nothing half-made.
  for (const step of ['afterExtract', 'beforeRename']) {
    const e = await refused(() => prep('1.0.0', { hooks: { [step]: () => { throw new Error(`crash at ${step}`); } } }));
    check(`artifact install: a crash at ${step} leaves no folder and no temporary one`, e?.message === `crash at ${step}` && !fs.existsSync(path.join(AV, 'dodd-core@1.0.0')) && !leftovers().length, `${e?.message} ${leftovers()}`);
  }
  // A killed install leaves its temporary folder: the next install removes it. One that is a link is
  // removed as a link: the folder it points at keeps its files.
  fs.mkdirSync(path.join(AV, `.${'dodd-core@1.0.0'}.extract-999999999`, 'x'), { recursive: true });
  const outside = path.join(tmp, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'kept');
  fs.symlinkSync(outside, path.join(AV, `.${'dodd-core@1.0.0'}.extract-1`), win ? 'junction' : 'dir');
  const a100 = await prep('1.0.0');
  check('artifact install: a leftover temporary link is removed without following it', fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8') === 'kept' && !fs.existsSync(path.join(AV, `.${'dodd-core@1.0.0'}.extract-1`)));
  const d100 = path.join(AV, 'dodd-core@1.0.0');
  const rc = readReceipt(d100);
  check('artifact install: the folder, a receipt pinning the manifest, no leftovers', a100.dir === d100 && !a100.reused && folderKind(d100) === 'artifact' && rc?.kind === 'artifact' && rc.manifestSha256 === sha256File(r100.manifestFile) && rc.manifestSha256 === sha256File(path.join(d100, 'dodd-release.json')) && !leftovers().length, JSON.stringify(rc));
  check('artifact install: the workspace link resolves inside the release folder', fs.readFileSync(path.join(d100, 'node_modules', '@dodd', 'x', 'index.mjs'), 'utf8').includes('1.0.0') && samePath(path.join(d100, 'node_modules', '@dodd', 'x'), path.join(d100, 'packages', 'x')));
  check('artifact install: the receipt has the CLI\'s fields (schema, fetchReceipt, repaired, onMain offline)', rc.schema === 'dodd.install-receipt/1' && rc.fetchReceipt === 'dodd.release-receipt/1' && JSON.stringify(rc.repaired) === '{}' && rc.onMain === 'not-checked-offline' && rc.commit === commitOf('1.0.0'));
  check('artifact install: folderRevision and artifactOf read the manifest and receipt', folderRevision(d100) === commitOf('1.0.0') && artifactOf(d100)?.sha256 === rc.assets.tarball.sha256);
  check('artifact install: an installed folder that verifies is reused', (await prep('1.0.0')).reused === true);
  // The bootstrap CLI's installer holds versions/.install.lock (a live process): no install beside it.
  const cliLock = path.join(AV, '.install.lock');
  fs.writeFileSync(cliLock, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), by: 'dodd-cli' }));
  let e = await refused(() => prep('1.0.0'));
  check('artifact install: refused while another installer holds versions/.install.lock', e?.code === 'busy' && fs.existsSync(cliLock), e?.message);
  fs.rmSync(cliLock);
  const build = { ...rc, assets: { ...rc.assets, tarball: { ...rc.assets.tarball, sha256: '0'.repeat(64) } } };
  e = await refused(() => installArtifact(AV, 'dodd-core', { receipt: build }));
  check('artifact install: another build of the same version says how to go on', e?.code === 'exists' && /gc --ws <workspace> --yes/.test(e.message) && /run the update again/.test(e.message), e?.message);
  e = await refused(() => prep('1.0.0', { expect: { commit: commitOf('other') } }));
  check('artifact install: a release whose commit is not the planned one is refused', e?.code === 'plan-changed', e?.message);

  // ensure-native: better-sqlite3's binary may change, and the receipt records it; any other native file may not.
  fs.rmSync(path.join(AV, 'dodd-core@1.1.0'), { recursive: true, force: true });
  e = await refused(() => prep('1.1.0', { ensureNative: (d) => fs.writeFileSync(path.join(d, 'node_modules', 'other', 'other.node'), 'rebuilt') }));
  check('artifact install: a changed native file other than better-sqlite3\'s is refused', e?.code === 'verify' && /other\.node/.test(e.message) && !fs.existsSync(path.join(AV, 'dodd-core@1.1.0')), e?.message);
  e = await refused(() => prep('1.1.0', { hooks: { afterExtract: (d) => fs.writeFileSync(path.join(d, 'packages', 'x', 'index.mjs'), 'tampered') } }));
  check('artifact install: an extracted file that does not match the manifest is refused', e?.code === 'verify' && /index\.mjs/.test(e.message), e?.message);
  const failing = "console.error('[ensure-native] x.tar.gz could not be fetched: the download stopped before its end.\\n[ensure-native] gave up after 3 tries and 50 s.\\n[ensure-native] better-sqlite3 still does not load.'); process.exit(1);";
  e = await refused(() => prep('1.1.0', { ensureNative: undefined, hooks: { afterExtract: (d) => { fs.mkdirSync(path.join(d, 'ops', 'scripts'), { recursive: true }); fs.writeFileSync(path.join(d, 'ops', 'scripts', 'ensure-native.mjs'), failing); } } }));
  check('artifact install: a failed ensure-native names its reason', e?.code === 'native' && /^ensure-native failed in .*: x\.tar\.gz could not be fetched: the download stopped before its end\. gave up after 3 tries and 50 s$/.test(e.message) && !fs.existsSync(path.join(AV, 'dodd-core@1.1.0')), e?.message);
  const a110 = await prep('1.1.0', { ensureNative: (d) => fs.writeFileSync(path.join(d, ...REPAIRABLE_NATIVE.split('/')), 'abi-here') });
  check('artifact install: ensure-native\'s repair is recorded in the receipt', a110.receipt.repaired[REPAIRABLE_NATIVE] === sha256File(path.join(a110.dir, ...REPAIRABLE_NATIVE.split('/'))));
  check('artifact install: the repaired folder is reused (it verifies with its receipt)', (await prep('1.1.0')).reused === true);
  fs.writeFileSync(path.join(a110.dir, 'packages', 'x', 'index.mjs'), 'changed later');
  e = await refused(() => prep('1.1.0'));
  check('artifact install: an installed folder changed since is not reused', e?.code === 'verify', e?.message);
  fs.writeFileSync(path.join(a110.dir, 'packages', 'x', 'index.mjs'), 'export const v = "1.1.0";\n');
  check('artifact install: ... and once restored, it is reused again', (await prep('1.1.0')).reused === true);
  fs.writeFileSync(path.join(a110.dir, 'node_modules', 'other', 'other.node'), 'overwritten');
  e = await refused(() => prep('1.1.0'));
  check('artifact install: a folder whose native file changed since is not reused', e?.code === 'verify' && /other\.node changed \(native\)/.test(e.message), e?.message);
  fs.writeFileSync(path.join(a110.dir, 'node_modules', 'other', 'other.node'), 'other-native');
  fs.writeFileSync(path.join(a110.dir, ...REPAIRABLE_NATIVE.split('/')), 'another repair');
  e = await refused(() => prep('1.1.0'));
  check('artifact install: better-sqlite3\'s binary changed from its recorded repair is not reused', e?.code === 'verify' && /better_sqlite3\.node changed \(native\)/.test(e.message), e?.message);
  fs.writeFileSync(path.join(a110.dir, ...REPAIRABLE_NATIVE.split('/')), 'abi-here');
  // What the running core writes into its own folder (doctor's rule) is no change: a folder that ran is reused.
  const routeCopy = `apps/control-plane/.next/server/route-cache/APP_ROUTE/${'0a'.repeat(32)}/$/icon.svg.body`;
  for (const f of ['apps/control-plane/.next/trace', 'apps/control-plane/.next/cache/webpack/x.pack', routeCopy, 'apps/control-plane/..next.dodd-owners/.gitignore', 'apps/control-plane/..next.dodd-owners/owner-1/state.json']) { fs.mkdirSync(path.dirname(path.join(a110.dir, f)), { recursive: true }); fs.writeFileSync(path.join(a110.dir, f), 'runtime'); }
  check('artifact install: a folder that ran (.next/cache, trace, route cache, owner records) is still reused', (await prep('1.1.0')).reused === true);
  fs.writeFileSync(path.join(a110.dir, routeCopy), 'changed later');
  e = await refused(() => prep('1.1.0'));
  check('artifact install: a route cache entry that is not a copy of the shipped file stops the reuse', e?.code === 'verify' && /icon\.svg\.body not in the release/.test(e.message), e?.message);
  fs.writeFileSync(path.join(a110.dir, routeCopy), 'runtime');
  // The reuse check trusts this run's fetch, not the folder's own receipt.
  const rcFile = path.join(a110.dir, '.dodd-release-receipt.json');
  const rcGood = fs.readFileSync(rcFile, 'utf8');
  const forged = JSON.parse(rcGood);
  forged.repaired['node_modules/other/other.node'] = sha256File(path.join(a110.dir, 'node_modules', 'other', 'other.node'));
  fs.writeFileSync(path.join(a110.dir, 'node_modules', 'other', 'other.node'), 'swapped');
  forged.repaired['node_modules/other/other.node'] = createHash('sha256').update('swapped').digest('hex');
  fs.writeFileSync(rcFile, JSON.stringify(forged));
  e = await refused(() => prep('1.1.0'));
  check('artifact install: a receipt may excuse only better-sqlite3\'s binary, never another native file', e?.code === 'verify' && /other\.node/.test(e.message), e?.message);
  fs.writeFileSync(path.join(a110.dir, 'node_modules', 'other', 'other.node'), 'other-native');
  fs.writeFileSync(rcFile, JSON.stringify({ ...JSON.parse(rcGood), manifestSha256: 'e'.repeat(64) }));
  e = await refused(() => prep('1.1.0'));
  check('artifact install: a receipt whose manifest digest is not the fetched one is another build', e?.code === 'exists', e?.message);
  fs.writeFileSync(rcFile, rcGood);
  check('artifact install: ... with its receipt back, it is reused', (await prep('1.1.0')).reused === true);
  // A git prepare never removes a release artifact (the previous release after a rollback from git).
  e = await refused(() => prepareVersion(AV, { name: 'dodd-core', store: path.join(AV, 'no-store.git') }, '1.1.0'));
  check('prepareVersion (git) refuses to replace a release artifact folder', e?.code === 'exists' && /release artifact/.test(e.message) && readReceipt(a110.dir) !== null, e?.message);
  // 5: the git release folder of the same version is named for what it is, and never offered for removal.
  const gitSame = path.join(AV, 'dodd-core@8.8.8');
  fs.mkdirSync(gitSame);
  fs.writeFileSync(path.join(gitSame, '.git'), 'gitdir: elsewhere\n');
  e = await refused(() => installArtifact(AV, 'dodd-core', { receipt: { version: '8.8.8', assets: { manifest: {}, tarball: {} } } }));
  check('artifact install: a git release folder of the same version is reported as such, not as one to remove', e?.code === 'exists' && /git release folder/.test(e.message) && !/remove it/.test(e.message) && fs.existsSync(gitSame), e?.message);
  fs.mkdirSync(path.join(AV, 'dodd-core@9.9.9'));
  e = await refused(() => installArtifact(AV, 'dodd-core', { receipt: { version: '9.9.9', assets: { manifest: {}, tarball: {} } } }));
  check('artifact install: a folder without a receipt was not made by an installer and is left alone', e?.code === 'unfinished' && fs.existsSync(path.join(AV, 'dodd-core@9.9.9')), e?.message);

  // The cache: a removed release folder comes back offline, only when its bytes are the ones recorded.
  const cdir = path.join(AV, 'cache', `dodd-core-1.0.0-${process.platform}-${process.arch}`);
  const want = { commit: commitOf('1.0.0'), sha256: rc.assets.tarball.sha256 };
  check('removeVersionDir removes an artifact folder (no store to prune), its links not followed', removeVersionDir(null, d100).removed && !fs.existsSync(d100) && fs.existsSync(path.join(tmp, 'abuild', '1.0.0', 'packages', 'x', 'index.mjs')));
  const back = await prepareArtifactVersion(AV, { name: 'dodd-core' }, '1.0.0', { cacheOnly: true, expect: want, ensureNative: noNative });
  check('artifact cache: a removed folder is extracted again from the cache, offline', back.dir === d100 && !back.reused && readReceipt(d100)?.assets.tarball.sha256 === want.sha256);
  removeVersionDir(null, d100);
  e = await refused(() => prepareArtifactVersion(AV, { name: 'dodd-core' }, '1.0.0', { cacheOnly: true, expect: { ...want, sha256: 'f'.repeat(64) }, ensureNative: noNative }));
  check('artifact cache: a cached build other than the one recorded is refused', e?.code === 'digest' && !fs.existsSync(d100), e?.message);
  const tarball = path.join(cdir, path.basename(r100.tarball));
  const good = fs.readFileSync(tarball);
  fs.writeFileSync(tarball, Buffer.concat([good, Buffer.from('x')]));
  e = await refused(() => prepareArtifactVersion(AV, { name: 'dodd-core' }, '1.0.0', { cacheOnly: true, expect: want, ensureNative: noNative }));
  check('artifact cache: a tampered cached tarball is refused (its receipt is not trusted)', e?.code === 'digest' && /changed/.test(e.message) && !fs.existsSync(d100), e?.message);
  fs.writeFileSync(tarball, good);

  // GC of the cache keeps the current and previous releases' artifacts.
  writeState(AV, { repos: { 'dodd-core': { kind: 'artifact', link: path.join(tmp, 'aorg', 'dodd-core'), store: null, current: '1.1.0', previous: null } } });
  fs.mkdirSync(path.join(AV, 'cache', `dodd-core-0.9.0-${process.platform}-${process.arch}`));
  check('cache GC: only artifacts of no current or previous release are removable', cacheGcPlan(AV).map((d) => path.basename(d)).join() === `dodd-core-0.9.0-${process.platform}-${process.arch},dodd-core-1.0.0-${process.platform}-${process.arch}`, cacheGcPlan(AV).join());
  check('cache GC: a release named by a saved selection is kept', cacheGcPlan(AV, { keep: [{ name: 'dodd-core', version: '1.0.0' }] }).length === 1);

  // versions.mjs rollback on state.json as the bootstrap CLI writes it (no history): the link and state.json move together.
  await prepareArtifactVersion(AV, { name: 'dodd-core' }, '1.0.0', { cacheOnly: true, expect: want, ensureNative: noNative });
  const alink = path.join(tmp, 'aorg', 'dodd-core');
  fs.symlinkSync(path.join(AV, 'dodd-core@1.1.0'), alink, win ? 'junction' : 'dir');
  writeState(AV, { repos: { 'dodd-core': { kind: 'artifact', link: alink, store: null, current: '1.1.0', previous: '1.0.0' } } });
  const rb = spawnSync(process.execPath, [CLI, 'rollback', '--yes', '--core', path.join(AV, 'dodd-core@1.1.0'), '--org', path.join(tmp, 'aorg'), '--port', String(port)], { encoding: 'utf8', cwd: tmp, env: { ...process.env, DODD_HOME: '', JARVIS_HOME: '' } });
  const after = readState(AV).repos['dodd-core'];
  check('versions.mjs rollback with no history in state.json: link and state.json both on 1.0.0, history started',
    rb.status === 0 && samePath(linkTarget(alink), path.join(AV, 'dodd-core@1.0.0')) && after.current === '1.0.0' && after.previous === '1.1.0' && after.history?.length === 1 && after.kind === 'artifact', rb.stdout + rb.stderr);
  // state.json cannot be written (read-only on Windows; its folder read-only elsewhere): the link goes back, nothing rolls back.
  const stateFile = path.join(AV, 'state.json');
  const stateBefore = fs.readFileSync(stateFile, 'utf8');
  const lockDown = (on) => (win ? fs.chmodSync(stateFile, on ? 0o444 : 0o644) : fs.chmodSync(AV, on ? 0o555 : 0o755));
  lockDown(true);
  let writable = false;
  try { fs.writeFileSync(path.join(AV, 'probe.tmp'), 'x'); fs.rmSync(path.join(AV, 'probe.tmp')); writable = !win; } catch { /* locked down, as intended */ }
  if (writable) console.log('SKIP versions.mjs rollback with an unwritable state.json: this account writes read-only folders (root)');
  else {
    const rbFail = spawnSync(process.execPath, [CLI, 'rollback', '--yes', '--core', path.join(AV, 'dodd-core@1.0.0'), '--org', path.join(tmp, 'aorg'), '--port', String(port)], { encoding: 'utf8', cwd: tmp, env: { ...process.env, DODD_HOME: '', JARVIS_HOME: '' } });
    lockDown(false);
    // Off Windows the folder itself is read-only, so versions/.install.lock cannot be taken either: the
    // rollback is refused before anything moves. On Windows only state.json is read-only: the links go back.
    const putBack = /could not write .*state\.json/.test(rbFail.stderr) && /Every link is back/.test(rbFail.stderr);
    const lockRefused = !win && /\.install\.lock/.test(rbFail.stderr) && /Nothing was changed/.test(rbFail.stderr);
    check(`versions.mjs rollback that cannot write state.json changes nothing (${win ? 'the link is put back' : 'refused at the install lock, or the link put back'})`,
      rbFail.status !== 0 && (putBack || lockRefused)
      && samePath(linkTarget(alink), path.join(AV, 'dodd-core@1.0.0')) && fs.readFileSync(stateFile, 'utf8') === stateBefore, rbFail.stdout + rbFail.stderr);
  }
  lockDown(false);

  // A file symlink in a release folder (Windows needs the right to create one; skipped without it).
  const withFileLink = path.join(AV, 'dodd-core@7.7.7');
  fs.mkdirSync(withFileLink);
  fs.writeFileSync(path.join(withFileLink, 'a.txt'), 'a');
  let fileLink = true;
  try { fs.symlinkSync('a.txt', path.join(withFileLink, 'b.txt'), 'file'); } catch { fileLink = false; }
  if (fileLink) check('removeVersionDir removes a folder holding a file symlink', removeVersionDir(null, withFileLink).removed && !fs.existsSync(withFileLink) && !fs.readdirSync(AV).some((n) => n.startsWith('.gc-dodd-core@7.7.7')));
  else console.log('SKIP removeVersionDir with a file symlink: this account cannot create one');

  // ---------------------------------------------------------------- update and rollback hardening
  const vcli = (args, p = port) => spawnSync(process.execPath, [CLI, ...args, '--core', path.join(AV, 'dodd-core@1.0.0'), '--org', path.join(tmp, 'aorg'), '--port', String(p)], { encoding: 'utf8', cwd: tmp, env: { ...process.env, DODD_HOME: '', JARVIS_HOME: '' } });
  // 1. versions/.install.lock: re-entrant within one process; while dodd setup holds it, gc and rollback refuse.
  const outer = takeInstallLock(AV);
  const inner = takeInstallLock(AV);
  inner();
  const stillHeld = fs.existsSync(cliLock);
  const within = await prep('1.0.0');
  outer();
  check('install lock: re-entrant in one process (an install inside a switch), released by the outermost holder only', stillHeld && within.reused && !fs.existsSync(cliLock));
  fs.writeFileSync(cliLock, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), by: 'dodd-cli' }));
  const gcHeld = vcli(['gc', '--yes']);
  const rbHeld = vcli(['rollback', '--yes']);
  check('install lock held by dodd setup: gc --yes and rollback --yes refuse and change nothing', gcHeld.status !== 0 && /another install, update or rollback runs/.test(gcHeld.stderr) && rbHeld.status !== 0 && /Nothing was changed/.test(rbHeld.stderr)
    && samePath(linkTarget(alink), d100) && readState(AV).repos['dodd-core'].current === '1.0.0' && fs.existsSync(cliLock), gcHeld.stderr + rbHeld.stderr);
  fs.rmSync(cliLock);

  // 3. The commit rename, refused for a moment, is retried; refused every time, nothing is left.
  removeVersionDir(null, path.join(AV, 'dodd-core@1.1.0'));
  let busyTries = 0;
  const originalCwd = process.cwd();
  let busyOnce;
  try {
    busyOnce = await prep('1.1.0', { hooks: { rename: (t) => {
      if (busyTries++ < 2) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      // A Windows folder handle can still block the first real rename after
      // the two injected failures. Hold it for exactly that attempt.
      if (win) process.chdir(busyTries === 3 ? path.join(t, 'packages') : originalCwd);
    } } });
  } finally {
    process.chdir(originalCwd);
  }
  // The installer can recover from further transient filesystem refusals.
  // Check that every injected refusal was retried and the commit is complete.
  check('artifact install: retries EBUSY and a transient Windows directory lock',
    (win ? busyTries >= 4 : busyTries === 3) && !busyOnce.reused && folderKind(busyOnce.dir) === 'artifact'
    && readReceipt(busyOnce.dir)?.version === '1.1.0' && !leftovers().length, `${busyTries} tries`);
  removeVersionDir(null, busyOnce.dir);
  e = await refused(() => prep('1.1.0', { hooks: { rename: () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); } } }));
  check('artifact install: a commit rename refused every time fails, leaving no folder and no temporary one', e?.code === 'EPERM' && !fs.existsSync(path.join(AV, 'dodd-core@1.1.0')) && !leftovers().length, e?.message);

  // 4 and 8. Leftovers of any release go at the next install (a plain file named like one too); gc lists and removes them.
  fs.mkdirSync(path.join(AV, `.${'dodd-core@0.5.0'}.extract-424242`, 'x'), { recursive: true });
  fs.writeFileSync(path.join(AV, `.${'dodd-core@1.1.0'}.extract-5`), 'a plain file');
  const gcList = vcli(['gc']);
  check('gc lists the temporary folders of interrupted installs, of any release', gcList.status === 0 && /\.dodd-core@0\.5\.0\.extract-424242 \(left by an interrupted install\)/.test(gcList.stdout) && /\.dodd-core@1\.1\.0\.extract-5/.test(gcList.stdout) && leftovers().length === 2, gcList.stdout + gcList.stderr);
  let again110 = null;
  let againErr = null;
  try { again110 = await prep('1.1.0'); } catch (x) { againErr = x; }
  check('artifact install: leftovers of any release are removed, and a plain file named like one does not block it', again110 && !again110.reused && !leftovers().length, againErr?.message ?? leftovers().join());
  if (againErr) { for (const f of leftovers()) fs.rmSync(f, { recursive: true, force: true }); await prep('1.1.0'); }
  fs.mkdirSync(path.join(AV, `.${'dodd-core@0.4.0'}.extract-7`));
  const gcYes = vcli(['gc', '--yes']);
  check('gc --yes removes them, under the install lock', gcYes.status === 0 && /\.dodd-core@0\.4\.0\.extract-7: removed/.test(gcYes.stdout) && !leftovers().length && !fs.existsSync(cliLock), gcYes.stdout + gcYes.stderr);

  // 2. A rollback to a changed artifact folder is refused; --reextract replaces it from the cache first.
  const x110 = path.join(AV, 'dodd-core@1.1.0', 'packages', 'x', 'index.mjs');
  const x110good = fs.readFileSync(x110, 'utf8');
  fs.appendFileSync(x110, '// changed\n');
  const rbChanged = vcli(['rollback', '--yes']);
  check('rollback to a changed artifact folder: refused, nothing changed, --reextract offered', rbChanged.status !== 0 && /packages\/x\/index\.mjs changed/.test(rbChanged.stdout) && /--reextract/.test(rbChanged.stderr)
    && samePath(linkTarget(alink), d100) && readState(AV).repos['dodd-core'].current === '1.0.0', rbChanged.stdout + rbChanged.stderr);
  const rbFresh = vcli(['rollback', '--reextract', '--yes']);
  check('rollback --reextract: the folder replaced from the cached artifact, then rolled back to it', rbFresh.status === 0 && fs.readFileSync(x110, 'utf8') === x110good
    && samePath(linkTarget(alink), path.join(AV, 'dodd-core@1.1.0')) && readState(AV).repos['dodd-core'].current === '1.1.0', rbFresh.stdout + rbFresh.stderr);

  // 7. The refusal names the port that was checked.
  const busyPort = await freePort();
  const holder = net.createServer().listen(busyPort, '127.0.0.1');
  await new Promise((r) => holder.once('listening', r));
  const rbPort = vcli(['rollback', '--yes'], busyPort);
  holder.close();
  check('rollback refused while a dashboard listens names the port it checked', rbPort.status !== 0 && rbPort.stderr.includes(`port ${busyPort}`) && !rbPort.stderr.includes('38472'), rbPort.stderr);

  // 8. A --ws that is no workspace is refused; one with only its config is one.
  const notWs = path.join(tmp, 'not-a-ws');
  fs.mkdirSync(notWs);
  const cfgWs = path.join(tmp, 'config-only-ws');
  fs.mkdirSync(cfgWs);
  fs.writeFileSync(path.join(cfgWs, 'dodd.config.yaml'), 'moduleRoots: []\n');
  const rbNotWs = vcli(['rollback', '--ws', notWs]);
  const rbCfg = vcli(['rollback', '--ws', cfgWs]);
  check('rollback: a --ws without content/ or a config is refused; a workspace with only its config counts', rbNotWs.status !== 0 && /is not a Dodd workspace/.test(rbNotWs.stderr) && rbCfg.status === 0 && /Nothing changed/.test(rbCfg.stdout), rbNotWs.stderr + rbCfg.stdout + rbCfg.stderr);

  // 8. Half an artifact (only the manifest, or only the receipt) is no kind: refused, never removed as a failed git prepare.
  const halves = [['dodd-release.json', '6.6.6'], ['.dodd-release-receipt.json', '6.6.7']].map(([f, v]) => {
    const dir = path.join(AV, `dodd-core@${v}`);
    fs.mkdirSync(dir);
    fs.copyFileSync(path.join(d100, f), path.join(dir, f));
    return [dir, v];
  });
  const halfResults = [];
  for (const [dir, v] of halves) {
    const kind = await refused(async () => folderKind(dir));
    const gitPrep = await refused(async () => prepareVersion(AV, { name: 'dodd-core', store: path.join(AV, 'no-store.git') }, v));
    halfResults.push(kind?.code === 'incomplete' && gitPrep?.code === 'incomplete' && !removeVersionDir(null, dir).removed && fs.existsSync(dir));
  }
  check('folderKind refuses a folder with only the manifest or only the receipt; a git prepare and gc leave it alone', halfResults.every(Boolean), JSON.stringify(halfResults));

  // 5. A release artifact inside a git repository: its revision is the manifest's commit, never that repository's HEAD.
  const around = path.join(tmp, 'around');
  fs.mkdirSync(path.join(around, 'core'), { recursive: true });
  git(around, 'init', '-q');
  fs.writeFileSync(path.join(around, 'f.txt'), 'x');
  git(around, 'add', '-A');
  git(around, 'commit', '-q', '-m', 'around');
  fs.copyFileSync(path.join(d100, 'dodd-release.json'), path.join(around, 'core', 'dodd-release.json'));
  fs.writeFileSync(path.join(around, 'core', 'package.json'), JSON.stringify({ version: '1.0.0' }));
  fs.mkdirSync(path.join(around, 'plain'));
  const installed = [installedRevision(path.join(around, 'core'))];
  const cliRun = { state: 'updated', at: new Date(Date.now() + 1000).toISOString(), parentAttempt: null, after: installed };
  const noRev = await refused(async () => folderRevision(path.join(around, 'plain')));
  check('folderRevision: a manifest folder inside a git repository reads the manifest (no git fallback); the dashboard\'s revision then matches a CLI run',
    folderRevision(path.join(around, 'core')) === commitOf('1.0.0') && installed[0].revision === commitOf('1.0.0') && noRev?.code === 'no-revision'
    && cliSupersedesUpdate({ state: 'failed', at: new Date().toISOString() }, cliRun, installed), `${installed[0].revision} ${noRev?.message}`);

  // ---------------------------------------------------------------- round 1 of the review
  // R1. artifactOf is a lookup: half an artifact (the folder a rollback leaves) has no anchor, and no throw.
  check('artifactOf: a folder with only its manifest is no anchor (null), while folderKind still refuses it',
    artifactOf(path.join(AV, 'dodd-core@6.6.6')) === null && (await refused(async () => folderKind(path.join(AV, 'dodd-core@6.6.6'))))?.code === 'incomplete');
  // R7. The anchor carries the manifest digest, and a receipt pinning another manifest is refused.
  check('artifactOf records the manifest digest; a receipt pinning another manifest than the recorded one is refused',
    artifactOf(d100)?.manifestSha256 === readReceipt(d100).manifestSha256 && inspectArtifactFolder(d100).problems.length === 0
    && /another manifest/.test(inspectArtifactFolder(d100, { manifestSha256: 'e'.repeat(64) }).problems[0] ?? ''));

  // R6. A reused pid: judged only on the core's own records, by an exact birth that does not follow the wall clock.
  const myBirth = processBirth(process.pid);
  const cliShaped = { pid: process.pid, startedAt: new Date(0).toISOString(), by: 'dodd-cli' };
  check('install lock: this process has a stable birth; a CLI-shaped record (no birth) with a live pid and an old startedAt is held',
    myBirth !== null && processBirth(process.pid) === myBirth && !installHolderGone(cliShaped) && installHolderGone({ pid: 0 }) && installHolderGone({ pid: 'x' }), String(myBirth));
  fs.writeFileSync(cliLock, JSON.stringify(cliShaped));
  const cliHeld = await refused(async () => takeInstallLock(AV)());
  check('install lock: ... so the core does not take it from a live dodd setup, whatever its startedAt', cliHeld?.code === 'busy' && readLock(cliLock)?.by === 'dodd-cli', cliHeld?.message);
  check('install lock: a core record whose birth differs (a reused pid) is stale; an equal birth is held; a birth that cannot be read is held',
    installHolderGone({ ...cliShaped, by: 'dodd-core', birth: 'not-this-process' }) && !installHolderGone({ ...cliShaped, by: 'dodd-core', birth: myBirth })
    && !installHolderGone({ ...cliShaped, by: 'dodd-core', birth: 'not-this-process' }, { birthOf: () => null }));
  // Another container or computer on the folder: its number is another program's here, and its system can tell a start in another way.
  const told = (birth, at, birthOf = () => 'linux:b:2') => installHolderGone({ ...cliShaped, birth, ...(at && { at }) }, { birthOf });
  const here = place();
  check('a living holder elsewhere keeps the lock: another name or system in its record, or a start told in another way',
    !told('linux:b:1', here.replace(os.hostname(), 'another-host')) && !told('linux:b:1', here.replace(process.platform, 'plan9')) && !told('ps:Mon Jan  1', here) && !told('win:1') && !told('linux:b:1', undefined, () => 'ps:Mon Jan  1'));
  check('a reused number is still seen: here, in a container that started again under its name, and in a record without a place',
    told('linux:b:1', here) && told('linux:b:1', here.replace(/\d+\]$/, '1]')) && told('linux:b:1'));
  fs.writeFileSync(cliLock, JSON.stringify({ ...cliShaped, by: 'dodd-core', birth: 'not-this-process', at: here.replace(os.hostname(), 'another-host') }));
  const awayHeld = await refused(async () => takeInstallLock(AV)());
  check('install lock: the message of a held lock names the file and says when it is safe to delete it, with the other computer or container',
    awayHeld?.code === 'busy' && awayHeld.message.includes(`no Dodd runs on another computer or in another container that shares the folder, it is safe to delete ${cliLock}`), awayHeld?.message);
  fs.writeFileSync(cliLock, JSON.stringify({ ...cliShaped, by: 'dodd-core', birth: 'not-this-process' }));
  const overReused = takeInstallLock(AV);
  const tookOver = readLock(cliLock)?.by === 'dodd-core' && readLock(cliLock)?.birth === myBirth;
  // Only our own record is released: one that is no longer ours stays.
  fs.writeFileSync(cliLock, JSON.stringify({ pid: 999999, startedAt: new Date().toISOString(), by: 'dodd-cli' }));
  overReused();
  const notOurs = readLock(cliLock)?.pid === 999999;
  fs.rmSync(cliLock);
  fs.mkdirSync(cliLock);
  const asFolder = await refused(async () => takeInstallLock(AV)());
  fs.rmdirSync(cliLock);
  check('install lock: taken over from a reused pid; released only while it is ours; a folder in its place is named', tookOver && notOurs && asFolder?.code === 'busy' && /is a folder/.test(asFolder.message), asFolder?.message);

  // R3. A leftover that cannot be removed (a process holds it) does not block an install; gc takes it later.
  const heldLeft = path.join(AV, `.${'dodd-core@0.3.0'}.extract-77`);
  fs.mkdirSync(path.join(heldLeft, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(heldLeft, 'sub', 'f.txt'), 'x');
  const holdIt = win ? spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: path.join(heldLeft, 'sub'), stdio: 'ignore' }) : null;
  if (!win) fs.chmodSync(path.join(heldLeft, 'sub'), 0o555);
  removeVersionDir(null, d100);
  const heldLog = [];
  const pastHeld = await refused(() => prep('1.0.0', { log: (l) => heldLog.push(l) }));
  const stillThere = fs.existsSync(heldLeft);
  if (holdIt) await stop(holdIt);
  else fs.chmodSync(path.join(heldLeft, 'sub'), 0o755);
  check('artifact install: a leftover still in use is skipped (logged), never a reason to fail the install', pastHeld === null && fs.existsSync(d100)
    && (!stillThere || heldLog.some((l) => /extract-77: left by an interrupted install, still in use/.test(l))), `${pastHeld?.message} ${heldLog.join(' | ')}`);
  console.log(`NOTE leftover in use: kept ${stillThere}, logged ${heldLog.some((l) => /still in use/.test(l))}`);
  let gcHeld2;
  for (let i = 0; i < 20 && fs.existsSync(heldLeft); i++) { gcHeld2 = vcli(['gc', '--yes']); if (fs.existsSync(heldLeft)) await sleep(250); }
  check('gc --yes removes it once nothing holds it', !fs.existsSync(heldLeft), gcHeld2?.stdout);

  // R5. A commit rename that stays refused: the error is the rename's even when the clean-up fails too; the
  // temporary folder left goes at the next install. (Windows: a real EBUSY, a process with its cwd in the folder.)
  removeVersionDir(null, d100);
  const blockLog = [];
  // This standalone test owns its cwd. Acquire the directory handle
  // synchronously before rename and release it only after cleanup returns.
  try {
    e = await refused(() => prep('1.0.0', { log: (l) => blockLog.push(l), hooks: {
      beforeRename: (t) => { if (win) process.chdir(path.join(t, 'packages')); },
      rename: (t) => {
        if (win) return;
        fs.chmodSync(path.join(t, 'packages'), 0o555);
        throw Object.assign(new Error('EPERM (injected)'), { code: 'EPERM' });
      },
    } }));
  } finally {
    process.chdir(originalCwd);
  }
  const leftBehind = leftovers();
  for (const l of leftBehind) if (fs.existsSync(path.join(AV, l, 'packages'))) fs.chmodSync(path.join(AV, l, 'packages'), 0o755);
  check('artifact install: a rename refused past its retries fails with the rename\'s error, also when the clean-up fails', ['EBUSY', 'EPERM', 'EACCES'].includes(e?.code) && !fs.existsSync(d100)
    && (leftBehind.length === 0 || blockLog.some((l) => /could not be removed/.test(l))), `${e?.code} ${e?.message} ${blockLog.join(' | ')}`);
  console.log(`NOTE commit rename blocked: ${e?.code}, ${leftBehind.length} temporary folder(s) left, clean-up logged: ${blockLog.some((l) => /could not be removed/.test(l))}`);
  const nextOk = await prep('1.0.0');
  check('... and the next install removes what it left and installs', nextOk && !nextOk.reused && !leftovers().length, leftovers().join());

  // R4. --reextract moves the changed folder aside and puts it back when the fresh copy fails.
  const x100 = path.join(d100, 'packages', 'x', 'index.mjs');
  fs.appendFileSync(x100, '// changed\n');
  const changedBytes = fs.readFileSync(x100, 'utf8');
  const anchor100 = artifactOf(d100);
  e = await refused(() => replaceFromCache(AV, { name: 'dodd-core', artifact: anchor100, version: '1.0.0' }, { ensureNative: noNative, hooks: { afterExtract: () => { throw new Error('crash in the fresh copy'); } } }));
  const asides = () => fs.readdirSync(AV).filter((n) => n.includes('.changed-'));
  check('replaceFromCache: a failed fresh copy puts the changed folder back as it was', /back as it was/.test(e?.message ?? '') && fs.readFileSync(x100, 'utf8') === changedBytes && !asides().length && !leftovers().length, e?.message);

  // R8. Not cached: the refusal names how to get the release into the cache.
  const cache100 = path.join(AV, 'cache', `dodd-core-1.0.0-${process.platform}-${process.arch}`);
  fs.renameSync(cache100, `${cache100}.hidden`);
  const rbNoCache = vcli(['rollback', '--yes']);
  fs.renameSync(`${cache100}.hidden`, cache100);
  check('rollback to a changed folder whose release is not cached names the way out (fetch-release.mjs, then --reextract)', rbNoCache.status !== 0 && /fetch-release\.mjs --org/.test(rbNoCache.stderr) && /--tag v1\.0\.0/.test(rbNoCache.stderr), rbNoCache.stderr);
  const replaced = await replaceFromCache(AV, { name: 'dodd-core', artifact: anchor100, version: '1.0.0' }, { ensureNative: noNative });
  check('replaceFromCache: replaced from the cache, the changed copy removed', !replaced.reused && fs.readFileSync(x100, 'utf8') !== changedBytes && !asides().length && inspectArtifactFolder(d100).problems.length === 0);

  // A changed folder set aside and never put back: gc lists it and keeps it (it may be the only copy).
  const aside = path.join(AV, `.${'dodd-core@0.2.0'}.changed-5`);
  fs.mkdirSync(aside);
  const gcAside = vcli(['gc', '--yes']);
  check('gc lists a folder --reextract set aside and keeps it', gcAside.status === 0 && /changed-5: a changed release folder --reextract set aside/.test(gcAside.stdout) && fs.existsSync(aside), gcAside.stdout + gcAside.stderr);
  fs.rmdirSync(aside);}

await sleep(200);
try {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
} catch {
  /* temp */
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
