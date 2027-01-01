#!/usr/bin/env node
// Self-test for commit-content.mjs. Temp git repos (a workspace clone plus a bare
// remote) only; nothing touches a real workspace.
//
//   node ops/scripts/commit-content.selftest.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';
import { failureNote, whyFailed } from './lib/push-failure.mjs';

// The caller's own DODD_* switches (a port, a workspace, a job) must not steer what is tested here.
for (const k of Object.keys(process.env)) if (k.startsWith('DODD_') && !k.startsWith('DODD_SELFTEST_')) delete process.env[k];

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = path.join(CORE, 'ops', 'scripts', 'commit-content.mjs');
const partArg = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : null;
if (!partArg) {
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(['1', '2', '3', '4'].map((p) => new Promise((resolve) => {
    const c = spawn(process.execPath, [self, '--part', p], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  })));
  let totalPassed = 0;
  let totalFailed = 0;
  for (const r of runs) {
    const lines = r.out.trimEnd().split(/\r?\n/);
    const m = /^commit-content selftest: (\d+) passed, (\d+) failed$/.exec(lines.at(-1) ?? '');
    if (m) { totalPassed += Number(m[1]); totalFailed += Number(m[2]); lines.pop(); }
    else if (r.code !== 0) totalFailed += 1;
    if (lines.length && lines.some(Boolean)) console.log(lines.join('\n'));
    if (r.err) process.stderr.write(r.err);
  }
  console.log(`commit-content selftest: ${totalPassed} passed, ${totalFailed} failed`);
  process.exit(totalFailed || runs.some((r) => r.code !== 0) ? 1 : 0);
}
const want = (p) => partArg === 'all' || partArg === p;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), `dodd-commit-content-${partArg}-`));
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const g = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} in ${cwd}: ${r.stderr}`);
  return r.stdout.trim();
};
const baseEnv = (ws, extra = {}) => {
  const env = { ...process.env, DODD_HOME: ws, CLAUDE_CODE_SESSION_ID: '', COMMIT_CONTENT_LOCK_WAIT_MS: '60000', COMMIT_CONTENT_QUIET_MINUTES: '0', ...extra };
  delete env.JARVIS_HOME;
  return env;
};
const run = (ws, args, extra) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: baseEnv(ws, extra) });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const runAsync = (ws, args, extra) =>
  new Promise((resolve) => {
    const c = spawn(process.execPath, [SCRIPT, ...args], { env: baseEnv(ws, extra) });
    let o = '';
    c.stdout.on('data', (d) => (o += d));
    c.stderr.on('data', (d) => (o += d));
    c.on('close', (status) => resolve({ status, out: o }));
  });

let n = 0;
/** A bare remote plus a workspace clone with one commit on main. */
function setup() {
  const dir = path.join(TMP, `case-${++n}`);
  const remote = path.join(dir, 'remote.git');
  const ws = path.join(dir, 'ws');
  fs.mkdirSync(dir, { recursive: true });
  g(dir, 'init', '--bare', '-b', 'main', remote);
  g(dir, 'init', '-b', 'main', ws);
  g(ws, 'config', 'user.name', 'Selftest');
  g(ws, 'config', 'user.email', 'selftest@example.com');
  g(ws, 'config', 'core.autocrlf', 'false');
  put(path.join(ws, '.gitignore'), '.dodd/\n');
  put(path.join(ws, 'content', 'tasks', 'T-0001-first.md'), '---\nid: T-0001\n---\n');
  put(path.join(ws, 'content', 'missions', 'm1', 'README.md'), '# m1\n');
  g(ws, 'add', '-A');
  g(ws, 'commit', '-m', 'init');
  g(ws, 'remote', 'add', 'origin', remote);
  g(ws, 'push', '-u', 'origin', 'main');
  return { dir, remote, ws };
}
const ledger = (ws) => {
  const f = path.join(ws, '.dodd', 'commit-content.jsonl');
  const events = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const rows = new Map();
  for (const r of events) {
    if (r.rebasedFrom) rows.delete(r.rebasedFrom);
    rows.set(r.sha, r);
  }
  return [...rows.values()];
};
const filesIn = (ws, ref = 'HEAD') => g(ws, 'show', '--name-only', '--format=', ref).split('\n').filter(Boolean).sort();

// 1. Refusals: no DODD_HOME, not a git repo, not on main, nothing selected, path outside.
if (want('links') || want('1')) {
  const { ws, dir } = setup();
  const outside = path.join(dir, 'outside');
  put(path.join(outside, 'external-canary.md'), 'outside\n');
  const link = path.join(ws, 'content', 'missions', 'linked');
  fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  const head = g(ws, 'rev-parse', 'HEAD');
  for (const selection of [['--paths', 'content/missions/linked/external-canary.md'], ['--paths', 'content'], ['--machine']]) {
    for (const mode of ['--dry-run', '--no-push']) {
      const r = run(ws, [...selection, mode]);
      check(`refuses links before scanning ${selection.join(' ')} ${mode}`,
        r.status === 2 && /link/i.test(r.out) && !r.out.includes('external-canary'), r.out);
    }
  }
  check('linked files never staged or committed', g(ws, 'rev-parse', 'HEAD') === head && !g(ws, 'diff', '--cached', '--name-only'));
  fs.unlinkSync(link);
}
// Change the directory at a Git call boundary without relying on scheduler timing.
if (want('swaps') || want('1')) {
  const preload = path.join(TMP, 'swap.cjs');
  put(preload, `
    const cp = require('node:child_process'), fs = require('node:fs'), path = require('node:path');
    const spawn = cp.spawnSync;
    const swap = () => {
      const dir = path.join(process.env.DODD_HOME, 'content', 'tasks');
      fs.renameSync(dir, dir + '-saved');
      fs.symlinkSync(process.env.OUTSIDE, dir, process.platform === 'win32' ? 'junction' : 'dir');
    };
    const unswap = () => {
      const dir = path.join(process.env.DODD_HOME, 'content', 'tasks');
      fs.unlinkSync(dir);
      fs.renameSync(dir + '-saved', dir);
    };
    // Another writer moves main through plumbing, which does not need the index lock.
    const move = () => {
      const run = (...a) => spawn('git', a, { cwd: process.env.DODD_HOME, encoding: 'utf8' }).stdout.trim();
      run('update-ref', 'refs/heads/main', run('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'other writer'));
    };
    const failRename = process.env.RENAME_FAILS === undefined ? 0 : process.env.RENAME_FAILS === 'all' ? Infinity : Number(process.env.RENAME_FAILS);
    let renames = 0;
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (path.basename(from) === 'index.lock' && renames++ < failRename) throw Object.assign(new Error('EPERM: held'), { code: 'EPERM' });
      return rename(from, to);
    };
    cp.spawnSync = (cmd, args, options) => {
      const point = process.env.SWAP;
      if (args[0] === 'commit-tree' && point === 'edit') {
        fs.writeFileSync(path.join(process.env.DODD_HOME, 'content', 'tasks', 'selected.md'), 'later edit');
      }
      if (args[0] === 'status' && (point === 'before' || point === 'dry')) swap();
      if (args[0] === 'rev-parse' && args[2] === 'index' && point === 'index') swap();
      if (args[0] === 'diff' && args.includes('--cached') && point === 'index') unswap();
      if (args[0] === 'commit-tree' && point === 'head') move();
      // A file goes back to its committed bytes after status, before it is read.
      if (args[0] === 'rev-parse' && args[2] === 'index' && point === 'revert') {
        fs.writeFileSync(path.join(process.env.DODD_HOME, 'content', 'tasks', 'T-0001-first.md'), '---\\nid: T-0001\\n---\\n');
      }
      // Git 2.34: no "hook run".
      if (point === 'oldgit' && args[0] === '--version') return { status: 0, stdout: 'git version 2.34.1\\n', stderr: '' };
      if (point === 'oldgit' && args[0] === 'hook') return { status: 129, stdout: '', stderr: 'git: hook is not a git command' };
      const result = spawn(cmd, args, options);
      if (args[0] === 'status' && point === 'dry') unswap();
      if ((args[0] === 'status' && point === 'after') || (args[0] === 'cat-file' && point === 'scan')) swap();
      return result;
    };
    require('node:module').syncBuiltinESMExports();
  `);
  for (const point of ['before', 'after', 'scan']) {
    const { ws, dir } = setup();
    const outside = path.join(dir, 'outside');
    const head = g(ws, 'rev-parse', 'HEAD');
    put(path.join(ws, 'content', 'tasks', 'selected.md'), 'inside\n');
    put(path.join(outside, 'selected.md'), 'outside\n');
    put(path.join(outside, 'external-canary.md'), 'private\n');
    const r = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', 'content/tasks',
      point === 'before' ? '--dry-run' : '--no-push'], { encoding: 'utf8', env: baseEnv(ws, { SWAP: point, OUTSIDE: outside }) });
    const link = path.join(ws, 'content', 'tasks');
    check(`swap ${point}: refuse without exposing outside names`, fs.lstatSync(link).isSymbolicLink()
      && r.status === 2 && /link|junction/i.test(r.stderr) && !(r.stdout + r.stderr).includes('external-canary'), r.stdout + r.stderr);
    fs.unlinkSync(link);
    check(`swap ${point}: preserve HEAD, staging and ledger`, g(ws, 'rev-parse', 'HEAD') === head
      && !g(ws, 'diff', '--cached', '--name-only') && !ledger(ws).length && !fs.existsSync(path.join(ws, '.git/index.lock')));
  }
  // A junction visible only while the file is read (between the index lookup and the staging check).
  // Git reports "/" on Windows, so every folder on the way to the file must be walked.
  {
    const { ws, dir } = setup();
    const outside = path.join(dir, 'outside');
    const head = g(ws, 'rev-parse', 'HEAD');
    put(path.join(ws, 'content', 'tasks', 'selected.md'), 'inside\n');
    put(path.join(outside, 'selected.md'), 'outside bytes\n');
    const r = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', 'content/tasks'], { encoding: 'utf8', env: baseEnv(ws, { SWAP: 'index', OUTSIDE: outside }) });
    check('swap during the snapshot: refuse and commit nothing', r.status === 2 && /link|junction/i.test(r.stderr) && g(ws, 'rev-parse', 'HEAD') === head
      && !ledger(ws).length && !fs.existsSync(path.join(ws, '.git/index.lock')), r.stdout + r.stderr);
  }
  // A junction visible only to Git status: its names must not be printed once it is gone.
  {
    const { ws, dir } = setup();
    const outside = path.join(dir, 'outside');
    put(path.join(ws, 'content', 'tasks', 'selected.md'), 'inside\n');
    put(path.join(outside, 'external-canary.md'), 'private\n');
    const r = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', 'content/tasks', '--dry-run'], { encoding: 'utf8', env: baseEnv(ws, { SWAP: 'dry', OUTSIDE: outside }) });
    check('dry run: names listed through a removed junction are not printed', r.status === 2 && !(r.stdout + r.stderr).includes('external-canary'), r.stdout + r.stderr);
  }
  // Another writer moves main between the private index and the commit.
  {
    const { ws } = setup();
    put(path.join(ws, 'content', 'tasks', 'selected.md'), 'mine\n');
    const r = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', 'content/tasks'], { encoding: 'utf8', env: baseEnv(ws, { SWAP: 'head' }) });
    check('main moved mid-commit: refuse, keep the other commit, record nothing', r.status === 3 && /main moved/.test(r.stderr)
      && g(ws, 'log', '-1', '--format=%s') === 'other writer' && !ledger(ws).length && !fs.existsSync(path.join(ws, '.git/index.lock'))
      && g(ws, 'status', '--porcelain', '--', 'content/tasks').includes('selected.md'), r.stdout + r.stderr);
  }
  // The scanned tree equals HEAD's: no empty commit, no ledger row.
  {
    const { ws } = setup();
    const head = g(ws, 'rev-parse', 'HEAD');
    put(path.join(ws, 'content', 'tasks', 'T-0001-first.md'), 'changed\n');
    const r = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', 'content/tasks', '--push'], { encoding: 'utf8', env: baseEnv(ws, { SWAP: 'revert' }) });
    check('reverted before the snapshot: nothing to commit, no empty commit or ledger row', r.status === 3 && /nothing to commit/.test(r.stderr)
      && g(ws, 'rev-parse', 'HEAD') === head && !ledger(ws).length && !fs.existsSync(path.join(ws, '.git/index.lock')), r.stdout + r.stderr);
  }
  // Git before 2.36 has no "git hook run": hooks run directly (POSIX) or the run is refused up front (Windows).
  {
    const { ws, dir } = setup();
    const head = g(ws, 'rev-parse', 'HEAD');
    const hooks = path.join(dir, 'hooks');
    g(ws, 'config', 'core.hooksPath', hooks);
    put(path.join(hooks, 'pre-commit'), '#!/bin/sh\ntouch "$GIT_INDEX_FILE.hook-ran"\n[ -z "$REFUSE" ] || { echo "fixture refused" >&2; exit 1; }\n');
    fs.chmodSync(path.join(hooks, 'pre-commit'), 0o755);
    put(path.join(ws, 'content', 'tasks', 'T-0001-first.md'), 'changed\n');
    const env = { SWAP: 'oldgit' };
    const refused = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', 'content/tasks'], { encoding: 'utf8', env: baseEnv(ws, { ...env, REFUSE: '1' }) });
    if (process.platform === 'win32') {
      check('old git on Windows: refused before any side effect', refused.status === 2 && /2\.36/.test(refused.stderr)
        && g(ws, 'rev-parse', 'HEAD') === head && !fs.existsSync(path.join(ws, '.dodd', 'locks', 'commit-content.lock')), refused.stdout + refused.stderr);
    } else {
      check('old git: a refusing hook is run directly and blocks the commit', refused.status === 3 && /fixture refused/.test(refused.stderr)
        && g(ws, 'rev-parse', 'HEAD') === head && !ledger(ws).length, refused.stdout + refused.stderr);
      const ok = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', 'content/tasks'], { encoding: 'utf8', env: baseEnv(ws, env) });
      check('old git: the hook ran and the commit landed', ok.status === 0 && g(ws, 'rev-parse', 'HEAD') !== head && ledger(ws).length === 1, ok.stdout + ok.stderr);
    }
  }
  // Windows can refuse the final index rename while a scanner holds .git/index.
  for (const fails of ['2', 'all']) {
    const { ws } = setup();
    put(path.join(ws, 'content', 'tasks', 'T-0001-first.md'), 'changed\n');
    const r = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', 'content/tasks'], { encoding: 'utf8', env: baseEnv(ws, { SWAP: 'none', RENAME_FAILS: fails }) });
    const out = r.stdout + r.stderr;
    const sha = g(ws, 'rev-parse', 'HEAD');
    check('index rename fails ' + fails + ': commit and ledger row kept, index consistent', ledger(ws).some((x) => x.sha === sha)
      && g(ws, 'show', 'HEAD:content/tasks/T-0001-first.md') === 'changed' && !g(ws, 'status', '--porcelain', '--', 'content/tasks')
      && (fails === '2' ? r.status === 0 : r.status === 3 && /index could not be updated/.test(out)), out);
  }
  const { ws } = setup();
  const file = 'content/tasks/selected.md';
  put(path.join(ws, file), 'scanned bytes\n');
  const edit = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--paths', file], {
    encoding: 'utf8', env: baseEnv(ws, { SWAP: 'edit' }),
  });
  check('a late edit stays unstaged and the commit uses the scanned blob', edit.status === 0
    && g(ws, 'show', 'HEAD:' + file) === 'scanned bytes' && g(ws, 'show', ':' + file) === 'scanned bytes'
    && fs.readFileSync(path.join(ws, file), 'utf8') === 'later edit', edit.stdout + edit.stderr);
}
if (want('1')) {
{
  const { ws, dir } = setup();
  let r = run('', ['--paths', 'content']);
  check('refuses without DODD_HOME', r.status === 2 && /DODD_HOME is not set/.test(r.out), r.out);
  const plain = path.join(dir, 'plain');
  fs.mkdirSync(plain);
  r = run(plain, ['--paths', 'x']);
  check('refuses a folder that is not a git checkout', r.status === 2 && /not a git checkout/.test(r.out), r.out);
  r = run(ws, []);
  check('refuses without --paths or --machine', r.status === 2, r.out);
  r = run(ws, ['--paths', '../elsewhere']);
  check('refuses a path outside the workspace', r.status === 2 && /outside the workspace/.test(r.out), r.out);
  r = run(ws, ['--paths', 'content', '--task', 'nope']);
  check('refuses a malformed --task', r.status === 2, r.out);
  r = run(ws, ['--machine', '--push', '--no-push']);
  check('refuses conflicting publication flags', r.status === 2 && /mutually exclusive/.test(r.out), r.out);
  g(ws, 'switch', '-c', 'side');
  r = run(ws, ['--paths', 'content']);
  check('refuses a branch other than main', r.status === 2 && /not main/.test(r.out) && r.out.includes(`Switch to it (the folder then has main's files): git -C "${ws}" checkout main`), r.out);
  g(ws, 'switch', 'main');
  r = run(ws, ['--paths', 'content']);
  check('nothing to commit exits 0', r.status === 0 && /nothing to commit/.test(r.out), r.out);
}

// 1b. What `git init` makes where init.defaultBranch isn't main: the refusal names the way out, before and after a first commit.
for (const committed of [false, true]) {
  const ws = path.join(TMP, `master-${committed}`);
  fs.mkdirSync(ws);
  g(ws, 'init', '-b', 'master');
  g(ws, 'config', 'user.name', 'Selftest');
  g(ws, 'config', 'user.email', 'selftest@example.com');
  put(path.join(ws, 'content', 'a.md'), 'a\n');
  if (committed) g(ws, 'commit', '--allow-empty', '-m', 'init');
  let r = run(ws, ['--paths', 'content']);
  const way = `git -C "${ws}" checkout -b main`;
  check(`on master ${committed ? 'with' : 'without'} a commit: the refusal names the command`, r.status === 2 && r.out.includes(`Make main from here: ${way}`), r.out);
  g(ws, 'checkout', '-b', 'main');
  r = run(ws, ['--paths', 'content']);
  check(`on master ${committed ? 'with' : 'without'} a commit: after that command it commits`, r.status === 0 && g(ws, 'log', '-1', '--name-only', '--format=').trim() === 'content/a.md', r.out);
}

// 2. Only the listed paths are staged and committed; trailers; push; ledger.
{
  const { ws, remote } = setup();
  put(path.join(ws, 'content', 'missions', 'm1', 'sessions', 's1', 'summary.md'), '# s1\n');
  put(path.join(ws, 'content', 'missions', 'm1', 'sessions', 's1', 'learnings.md'), '# l\n');
  put(path.join(ws, 'content', 'missions', 'm1', 'README.md'), '# m1 changed\n');
  put(path.join(ws, 'content', 'inbox', 'other-session-note.md'), 'not mine\n');
  put(path.join(ws, 'content', 'missions', 'm2', 'staged-by-someone-else.md'), 'theirs\n');
  g(ws, 'add', 'content/missions/m2/staged-by-someone-else.md');
  const r = run(ws, ['--paths', 'content/missions/m1/sessions/s1', 'content/missions/m1/README.md', '--task', 'T-0042', '--session', 'sess-abc', '--message', 'Session: s1', '--push']);
  check('explicit paths: exit 0', r.status === 0, r.out);
  check('explicit paths: exactly those files committed', JSON.stringify(filesIn(ws)) === JSON.stringify(['content/missions/m1/README.md', 'content/missions/m1/sessions/s1/learnings.md', 'content/missions/m1/sessions/s1/summary.md']), filesIn(ws));
  const msg = g(ws, 'log', '-1', '--format=%B');
  check('trailers: Task', /^Task: T-0042$/m.test(msg), msg);
  check('trailers: Session', /^Session: sess-abc$/m.test(msg), msg);
  check('trailers: Committed-by', /^Committed-by: commit-content$/m.test(msg), msg);
  check('subject is --message', msg.startsWith('Session: s1\n'), msg);
  const status = g(ws, 'status', '--porcelain', '-uall');
  check('unlisted file left untracked', /^\?\? content\/inbox\/other-session-note\.md$/m.test(status), status);
  check('file another session staged stays staged and uncommitted', /^A  content\/missions\/m2\/staged-by-someone-else\.md$/m.test(status), status);
  check('pushed to the remote', g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD'));
  const l = ledger(ws);
  check('ledger: one line with sha, paths, task, session', l.length === 1 && l[0].sha === g(ws, 'rev-parse', 'HEAD') && l[0].paths.length === 3 && l[0].task === 'T-0042' && l[0].session === 'sess-abc' && l[0].pushed === true, JSON.stringify(l));
  check('lock removed after the run', !fs.existsSync(path.join(ws, '.dodd', 'locks', 'commit-content.lock')));
}

// The default creates a local snapshot without touching the publication ref.
{
  const { ws, remote } = setup();
  const remoteHead = g(remote, 'rev-parse', 'main');
  const refs = g(ws, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/dodd', 'refs/remotes');
  const file = 'content/tasks/T-0001-first.md';
  put(path.join(ws, file), 'local snapshot\n');
  const r = run(ws, ['--machine']);
  const sha = g(ws, 'rev-parse', 'HEAD');
  check('default: snapshot is visible locally and recorded pending', r.status === 0 && /committed .*Content/.test(r.out) &&
    sha !== remoteHead && g(ws, 'show', `HEAD:${file}`) === 'local snapshot' &&
    ledger(ws).some((row) => row.sha === sha && !row.pushed), r.out);
  check('default: remote and publication refs stay unchanged', g(remote, 'rev-parse', 'main') === remoteHead &&
    refs === g(ws, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/dodd', 'refs/remotes'));
  g(ws, 'remote', 'remove', 'origin');
  const retry = run(ws, ['--machine']);
  check('default: clean-tree run needs no remote', retry.status === 0 &&
    g(ws, 'rev-parse', 'HEAD') === sha && ledger(ws).length === 1 && !ledger(ws)[0].pushed, retry.out);
}

// 3. --machine selects both workspace trees and respects Git ignore rules.
{
  const { ws } = setup();
  put(path.join(ws, 'content', 'tasks', 'T-0001-first.md'), '---\nid: T-0001\nstatus: done\n---\n');
  put(path.join(ws, 'content', 'tasks', 'T-0002-new.md'), '---\nid: T-0002\n---\n');
  put(path.join(ws, 'content', 'tasks', 'comments', 'T-0002.jsonl'), '{"a":1}\n');
  put(path.join(ws, 'content', 'tasks', 'settings.yaml'), 'projects: []\n');
  put(path.join(ws, 'content', 'ops-runs', 'job-a', '2026-11', '2026-11-06-job-a.md'), '# report\n');
  put(path.join(ws, 'content', 'missions', 'm1', 'notes.md'), 'session work\n');
  put(path.join(ws, 'profiles', '_defaults.yaml'), 'repos: []\n');
  put(path.join(ws, 'dodd.config.yaml'), 'jobs: {}\n');
  fs.appendFileSync(path.join(ws, '.gitignore'), '.env\n');
  put(path.join(ws, 'profiles', '.env'), 'ignored fixture\n');
  const r = run(ws, ['--machine', '--no-push'], { CLAUDE_CODE_SESSION_ID: 'env-session' });
  check('machine: exit 0', r.status === 0, r.out);
  check('machine: selects content and profiles', JSON.stringify(filesIn(ws)) === JSON.stringify([
    'content/missions/m1/notes.md',
    'content/ops-runs/job-a/2026-11/2026-11-06-job-a.md',
    'content/tasks/T-0001-first.md',
    'content/tasks/T-0002-new.md',
    'content/tasks/comments/T-0002.jsonl',
    'content/tasks/settings.yaml',
    'profiles/_defaults.yaml',
  ]), filesIn(ws));
  check('machine: session trailer from CLAUDE_CODE_SESSION_ID', /^Session: env-session$/m.test(g(ws, 'log', '-1', '--format=%B')));
  check('--no-push leaves the remote behind', /ahead 1/.test(g(ws, 'status', '-sb')), g(ws, 'status', '-sb'));

  // A trashed task is a deletion under content/tasks/: committed as one. A job run carries no session.
  fs.rmSync(path.join(ws, 'content', 'tasks', 'T-0002-new.md'));
  const d = run(ws, ['--machine', '--no-push'], { CLAUDE_CODE_SESSION_ID: 'env-session', DODD_JOB_NAME: 'content-commit' });
  check('machine: deletion exit 0', d.status === 0, d.out);
  check('machine: the deletion is committed', g(ws, 'show', '--name-status', '--format=', 'HEAD') === 'D\tcontent/tasks/T-0002-new.md', g(ws, 'show', '--name-status', '--format=', 'HEAD'));
  check('machine: a job run has no Session trailer', !/^Session:/m.test(g(ws, 'log', '-1', '--format=%B')), g(ws, 'log', '-1', '--format=%B'));
}

// 3b. --machine leaves files still being written and scratch folders for a later run.
{
  const { ws } = setup();
  const old = (rel, text = 'x\n') => {
    const file = path.join(ws, rel);
    put(file, text);
    const t = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(file, t, t);
  };
  old('content/missions/m1/old.md');
  old('content/missions/m1/_parts-not/ok.md'); // only the exact folder names are scratch
  old('content/missions/m1/_parts/a.md');
  old('content/missions/m1/_tools/b.mjs');
  old('content/tasks/leftover.tmp');
  old('profiles/_tools/keep.md'); // the scratch rule covers content/ only
  put(path.join(ws, 'content', 'missions', 'm1', 'fresh.md'), 'being written\n');
  const quiet = { COMMIT_CONTENT_QUIET_MINUTES: '10' };
  const dry = run(ws, ['--machine', '--dry-run'], quiet);
  check('quiet: dry run lists what waits', dry.status === 0 && /left 4 file\(s\)/.test(dry.out) &&
    /waits {2}content\/missions\/m1\/fresh\.md/.test(dry.out) && /waits {2}content\/missions\/m1\/_parts\/a\.md/.test(dry.out), dry.out);
  const r = run(ws, ['--machine', '--no-push'], quiet);
  check('quiet: exit 0', r.status === 0, r.out);
  check('quiet: only settled content is committed', JSON.stringify(filesIn(ws)) === JSON.stringify([
    'content/missions/m1/_parts-not/ok.md',
    'content/missions/m1/old.md',
    'profiles/_tools/keep.md',
  ]), filesIn(ws));
  const left = g(ws, 'status', '--porcelain', '--untracked-files=all').split('\n').map((l) => l.slice(3)).sort();
  check('quiet: skipped files stay in the worktree', JSON.stringify(left) === JSON.stringify([
    'content/missions/m1/_parts/a.md',
    'content/missions/m1/_tools/b.mjs',
    'content/missions/m1/fresh.md',
    'content/tasks/leftover.tmp',
  ]), left);
  // The next run, once the file has settled: it is committed; scratch never is.
  const t = new Date(Date.now() - 20 * 60 * 1000);
  fs.utimesSync(path.join(ws, 'content', 'missions', 'm1', 'fresh.md'), t, t);
  const next = run(ws, ['--machine', '--no-push'], quiet);
  check('quiet: a settled file is committed by the next run', next.status === 0 && JSON.stringify(filesIn(ws)) === JSON.stringify(['content/missions/m1/fresh.md']), next.out);
  const again = run(ws, ['--machine', '--no-push'], quiet);
  check('quiet: scratch alone leaves nothing to commit', again.status === 0 && /nothing to commit/.test(again.out) && /left 3 file\(s\)/.test(again.out), again.out);
  // --quiet-minutes 0 turns the wait off (scratch still waits); an explicit --paths file is always committed.
  put(path.join(ws, 'content', 'missions', 'm1', 'now.md'), 'x\n');
  const zero = run(ws, ['--machine', '--no-push', '--quiet-minutes', '0'], quiet);
  check('quiet: --quiet-minutes 0 commits a fresh file but not scratch', zero.status === 0 && JSON.stringify(filesIn(ws)) === JSON.stringify(['content/missions/m1/now.md']), zero.out);
  const named = run(ws, ['--paths', 'content/missions/m1/_parts/a.md', '--no-push'], quiet);
  check('quiet: a file named with --paths is committed anyway', named.status === 0 && JSON.stringify(filesIn(ws)) === JSON.stringify(['content/missions/m1/_parts/a.md']), named.out);
  const bad = run(ws, ['--machine', '--quiet-minutes', 'soon']);
  check('quiet: a bad value is refused', bad.status === 2 && /--quiet-minutes/.test(bad.out), bad.out);
  // A deletion is never held back.
  fs.rmSync(path.join(ws, 'content', 'missions', 'm1', 'old.md'));
  const del = run(ws, ['--machine', '--no-push'], quiet);
  check('quiet: a deletion is committed at once', del.status === 0 && g(ws, 'show', '--name-status', '--format=', 'HEAD') === 'D\tcontent/missions/m1/old.md', del.out);
}
// A tracked file in a _tools/ or _parts/ folder (or a tracked *.tmp) is content: its edits commit as usual.
{
  const { ws } = setup();
  const tools = path.join(ws, 'content', 'missions', 'm1', 'evidence', '_tools', 'render.mjs');
  const tmp = path.join(ws, 'content', 'missions', 'm1', 'keep.tmp');
  put(tools, 'v1\n');
  put(tmp, 'v1\n');
  const add = run(ws, ['--paths', 'content/missions/m1/evidence/_tools/render.mjs', 'content/missions/m1/keep.tmp', '--no-push'], { COMMIT_CONTENT_QUIET_MINUTES: '10' });
  check('tracked scratch: committed on purpose with --paths', add.status === 0 && filesIn(ws).length === 2, add.out);
  const t = new Date(Date.now() - 60 * 60 * 1000);
  for (const f of [tools, tmp]) { put(f, 'v2\n'); fs.utimesSync(f, t, t); }
  put(path.join(ws, 'content', 'missions', 'm1', 'evidence', '_tools', 'new.mjs'), 'x\n');
  fs.utimesSync(path.join(ws, 'content', 'missions', 'm1', 'evidence', '_tools', 'new.mjs'), t, t);
  const r = run(ws, ['--machine', '--no-push'], { COMMIT_CONTENT_QUIET_MINUTES: '10' });
  check('tracked scratch: an edit commits, a new file there still waits', r.status === 0 && JSON.stringify(filesIn(ws)) === JSON.stringify([
    'content/missions/m1/evidence/_tools/render.mjs',
    'content/missions/m1/keep.tmp',
  ]) && /left 1 file\(s\)/.test(r.out), JSON.stringify({ files: filesIn(ws), out: r.out }));
}
// A future mtime: within a minute it counts as just written; further ahead it is not "recent" (it would never commit).
{
  const { ws } = setup();
  const far = path.join(ws, 'content', 'missions', 'm1', 'from-the-future.md');
  const near = path.join(ws, 'content', 'missions', 'm1', 'skewed.md');
  put(far, 'x\n');
  put(near, 'x\n');
  fs.utimesSync(far, new Date(Date.now() + 2 * 86_400_000), new Date(Date.now() + 2 * 86_400_000));
  fs.utimesSync(near, new Date(Date.now() + 20_000), new Date(Date.now() + 20_000));
  const r = run(ws, ['--machine', '--no-push'], { COMMIT_CONTENT_QUIET_MINUTES: '10' });
  check('future mtime: two days ahead commits, 20 s ahead waits', r.status === 0 &&
    JSON.stringify(filesIn(ws)) === JSON.stringify(['content/missions/m1/from-the-future.md']) && /left 1 file\(s\)/.test(r.out), JSON.stringify({ files: filesIn(ws), out: r.out }));
}
// Option edges: --help shows --quiet-minutes, a missing value is refused, an empty variable means the default.
{
  const { ws } = setup();
  const help = run(ws, ['--help']);
  check('quiet: --help documents --quiet-minutes', help.status === 0 && /--quiet-minutes N/.test(help.out), help.out);
  const missing = run(ws, ['--machine', '--dry-run', '--quiet-minutes']);
  check('quiet: --quiet-minutes without a value is refused', missing.status === 2 && /--quiet-minutes/.test(missing.out), missing.out);
  const flagNext = run(ws, ['--machine', '--quiet-minutes', '--dry-run']);
  check('quiet: --quiet-minutes followed by a flag is refused', flagNext.status === 2 && /--quiet-minutes/.test(flagNext.out), flagNext.out);
  put(path.join(ws, 'content', 'missions', 'm1', 'fresh.md'), 'x\n');
  const blank = run(ws, ['--machine', '--dry-run'], { COMMIT_CONTENT_QUIET_MINUTES: '' });
  check('quiet: an empty variable uses the default window', blank.status === 0 && /left 1 file\(s\).*last 10 min/.test(blank.out), blank.out);
}
// A file written while the run is waiting on the lock is left for the next run.
{
  const { ws } = setup();
  put(path.join(ws, 'content', 'missions', 'm1', 'settled.md'), 'x\n');
  const t = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(path.join(ws, 'content', 'missions', 'm1', 'settled.md'), t, t);
  const running = runAsync(ws, ['--machine', '--no-push'], { COMMIT_CONTENT_QUIET_MINUTES: '10', COMMIT_CONTENT_TEST_HOLD_MS: '2000' });
  await new Promise((resolve) => setTimeout(resolve, 700));
  put(path.join(ws, 'content', 'missions', 'm1', 'written-during-run.md'), 'half a draft\n');
  const r = await running;
  check('quiet: a file written during the run is left for the next one', r.status === 0 &&
    JSON.stringify(filesIn(ws)) === JSON.stringify(['content/missions/m1/settled.md']) &&
    /\?\? content\/missions\/m1\/written-during-run\.md/.test(g(ws, 'status', '--porcelain', '--untracked-files=all')), r.out);
}

// 4. --dry-run stages nothing and commits nothing.
{
  const { ws } = setup();
  put(path.join(ws, 'content', 'missions', 'm1', 'new.md'), 'x\n');
  const head = g(ws, 'rev-parse', 'HEAD');
  const r = run(ws, ['--paths', 'content/missions/m1', '--dry-run']);
  check('dry-run: exit 0 and lists the file', r.status === 0 && /content\/missions\/m1\/new\.md/.test(r.out), r.out);
  check('dry-run: HEAD unchanged', g(ws, 'rev-parse', 'HEAD') === head);
  check('dry-run: nothing staged', g(ws, 'diff', '--cached', '--name-only') === '');
  check('dry-run: no ledger line', ledger(ws).length === 0);
}

// Preview the complete outgoing range, including commits later than a blocker.
{
  const { ws, remote } = setup();
  const base = g(remote, 'rev-parse', 'main');
  const selected = 'content/missions/m1/queued.md';
  put(path.join(ws, selected), '# queued\n');
  const queued = run(ws, ['--machine', '--no-push']);
  check('preview: creates a recorded pending commit in the fixture', queued.status === 0, queued.out);
  const recorded = g(ws, 'rev-parse', 'HEAD');
  put(path.join(ws, 'project-context.yaml'), 'projects: []\n');
  g(ws, 'add', 'project-context.yaml');
  g(ws, 'commit', '-m', 'outside scope');
  const blocked = g(ws, 'rev-parse', 'HEAD');
  const adopt = 'profiles/sample.yaml';
  put(path.join(ws, adopt), 'label: Sample\n');
  g(ws, 'add', adopt);
  g(ws, 'commit', '-m', 'adoptable');
  const head = g(ws, 'rev-parse', 'HEAD');
  const pendingFile = 'content/missions/m1/uncommitted.md';
  put(path.join(ws, pendingFile), '# working tree\n');
  const refs = g(ws, 'show-ref');
  const index = fs.readFileSync(path.join(ws, '.git/index'));
  const ledgerFile = path.join(ws, '.dodd/commit-content.jsonl');
  const journal = fs.readFileSync(ledgerFile);
  const preview = run(ws, ['--machine', '--push', '--dry-run']);
  check('preview: shows separate prospective changes and full outgoing range',
    preview.status === 3 && preview.out.includes(pendingFile) && preview.out.includes('3 outgoing commit(s)') &&
    preview.out.includes(base) && preview.out.includes(head), preview.out);
  check('preview: classifies recorded, blocked and adoptable commits in order',
    preview.out.includes(`${recorded} (1 path(s)) eligible: matches ledger`) &&
    preview.out.includes(`${blocked} (1 path(s)) blocked: 1 file(s) outside the selected paths`) &&
    preview.out.includes(`${head} (1 path(s)) eligible: eligible for adoption`) &&
    preview.out.indexOf(recorded + ' (') < preview.out.indexOf(blocked + ' (') &&
    preview.out.indexOf(blocked + ' (') < preview.out.indexOf(head + ' ('), preview.out);
  check('preview: leaves refs, index, ledger, working tree and remote intact',
    refs === g(ws, 'show-ref') && index.equals(fs.readFileSync(path.join(ws, '.git/index'))) &&
    journal.equals(fs.readFileSync(ledgerFile)) && fs.readFileSync(path.join(ws, pendingFile), 'utf8') === '# working tree\n' &&
    g(remote, 'rev-parse', 'main') === base);
}

// A remote update should be visible even when neither its ref nor its objects
// have been fetched by the workspace.
{
  const { ws, dir, remote } = setup();
  const peer = path.join(dir, 'peer');
  g(dir, 'clone', remote, peer);
  g(peer, 'config', 'user.name', 'Selftest');
  g(peer, 'config', 'user.email', 'selftest@example.com');
  put(path.join(peer, 'content/peer.md'), '# peer\n');
  g(peer, 'add', 'content/peer.md');
  g(peer, 'commit', '-m', 'peer change');
  g(peer, 'push', 'origin', 'main');
  const tip = g(remote, 'rev-parse', 'main');
  const refs = g(ws, 'show-ref');
  const fetchHead = path.join(ws, '.git/FETCH_HEAD');
  const preview = run(ws, ['--machine', '--push', '--dry-run']);
  check('preview: observes the remote tip even when it is newer than origin/main',
    preview.status === 0 && preview.out.includes(`0 outgoing commit(s), origin/main ${tip}`), preview.out);
  check('preview: importing missing objects leaves refs and FETCH_HEAD alone',
    refs === g(ws, 'show-ref') && !fs.existsSync(fetchHead));
  g(ws, 'remote', 'remove', 'origin');
  const offline = run(ws, ['--machine', '--dry-run']);
  check('preview: default works without an origin', offline.status === 0 && !offline.out.includes('pending publication'), offline.out);
  const missing = run(ws, ['--machine', '--push', '--dry-run']);
  check('preview: unreachable origin gives a clear failure', missing.status === 3 && missing.out.includes('could not read origin/main'), missing.out);
}
}

/** What the dashboard is told of a push that was stopped on purpose, or null. */
const stopFile = (ws) => path.join(ws, '.dodd', 'cache', 'content-push-stop.json');
const stop = (ws) => { try { return JSON.parse(fs.readFileSync(stopFile(ws), 'utf8')); } catch { return null; } };

// 5. Secret scan: a token-shaped string aborts, unstages, prints file and rule only.
if (want('2')) {
{
  const { ws } = setup();
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5); // built at runtime so the core's own leak scan stays clean
  put(path.join(ws, 'content', 'missions', 'm1', 'leaky.md'), `token: ${fake}\n`);
  put(path.join(ws, 'content', 'missions', 'm1', 'clean.md'), `an email ${'a' + '@' + 'b.co'} and ${'C0' + 'AAAA1111'} are fine here\n`); // built at runtime, like the token
  const head = g(ws, 'rev-parse', 'HEAD');
  const r = run(ws, ['--paths', 'content/missions/m1']);
  check('leak: exit 1', r.status === 1, r.out);
  check('leak: names the file and the rule', /content\/missions\/m1\/leaky\.md\s+token-github/.test(r.out), r.out);
  check('leak: the secret value is not printed', !r.out.includes(fake) && !r.out.includes(fake.slice(4, 20)), r.out);
  check('leak: nothing committed', g(ws, 'rev-parse', 'HEAD') === head);
  check('leak: staging undone', g(ws, 'diff', '--cached', '--name-only') === '', g(ws, 'diff', '--cached', '--name-only'));
  check('leak: lock removed', !fs.existsSync(path.join(ws, '.dodd', 'locks', 'commit-content.lock')));
  fs.rmSync(path.join(ws, 'content', 'missions', 'm1', 'leaky.md'));
  const r2 = run(ws, ['--paths', 'content/missions/m1', '--no-push']);
  check('leak: emails and Slack ids alone do not block', r2.status === 0 && filesIn(ws).includes('content/missions/m1/clean.md'), r2.out);
}

// 6. Lock: two concurrent runs serialize; a live lock times out; a stale lock is taken over.
{
  const { ws, remote } = setup();
  put(path.join(ws, 'content', 'missions', 'm1', 'a.md'), 'a\n');
  put(path.join(ws, 'content', 'missions', 'm2', 'b.md'), 'b\n');
  const [a, b] = await Promise.all([
    runAsync(ws, ['--paths', 'content/missions/m1/a.md', '--message', 'run a', '--push'], { COMMIT_CONTENT_TEST_HOLD_MS: '1500' }),
    runAsync(ws, ['--paths', 'content/missions/m2/b.md', '--message', 'run b', '--push'], { COMMIT_CONTENT_TEST_HOLD_MS: '1500' }),
  ]);
  check('lock: both concurrent runs succeed', a.status === 0 && b.status === 0, `${a.out}\n---\n${b.out}`);
  check('lock: the second run waited', /waiting for another commit-content run/.test(a.out + b.out), `${a.out}\n---\n${b.out}`);
  const subjects = g(ws, 'log', '-2', '--format=%s').split('\n').sort();
  check('lock: two separate commits', JSON.stringify(subjects) === JSON.stringify(['run a', 'run b']), subjects);
  check('lock: two final ledger records', ledger(ws).length === 2, JSON.stringify(ledger(ws)));
  check('lock: remote has both', g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD'));

  const lock = path.join(ws, '.dodd', 'locks', 'commit-content.lock');
  put(path.join(ws, 'content', 'missions', 'm1', 'c.md'), 'c\n');
  put(lock, JSON.stringify({ pid: process.pid, time: new Date().toISOString(), host: os.hostname() }));
  const t = run(ws, ['--paths', 'content/missions/m1/c.md'], { COMMIT_CONTENT_LOCK_WAIT_MS: '800' });
  check('lock: a live holder makes the run give up with exit 4', t.status === 4, t.out);
  check('lock: a foreign lock is not removed', fs.existsSync(lock));
  put(lock, JSON.stringify({ pid: process.pid, time: new Date(Date.now() - 11 * 60 * 1000).toISOString(), host: os.hostname() }));
  const liveOld = run(ws, ['--paths', 'content/missions/m1/c.md', '--no-push'], { COMMIT_CONTENT_LOCK_WAIT_MS: '100' });
  check('lock: an old live holder is not displaced', liveOld.status === 4 && fs.existsSync(lock), liveOld.out);
  put(lock, JSON.stringify({ pid: 2147483647, time: new Date(Date.now() - 11 * 60 * 1000).toISOString(), host: os.hostname() }));
  const s = run(ws, ['--paths', 'content/missions/m1/c.md', '--no-push']);
  check('lock: a stale lock (over 10 minutes) is taken over', s.status === 0 && /stale lock/.test(s.out), s.out);
  check('lock: removed after the run', !fs.existsSync(lock));
}

// 7. Divergent origin: preserve dirty work/index, then rebase once when clean.
{
  const { dir, ws, remote } = setup();
  const other = path.join(dir, 'other');
  g(dir, 'clone', remote, other);
  g(other, 'config', 'user.name', 'Other');
  g(other, 'config', 'user.email', 'other@example.com');
  put(path.join(other, 'content', 'missions', 'm9', 'README.md'), '# from the other PC\n');
  g(other, 'add', '-A');
  g(other, 'commit', '-m', 'other pc');
  g(other, 'push', 'origin', 'main');
  put(path.join(ws, 'content', 'missions', 'm1', 'mine.md'), 'mine\n');
  put(path.join(ws, 'content', 'missions', 'm1', 'README.md'), '# dirty, not mine\n');
  const blocked = run(ws, ['--paths', 'content/missions/m1/mine.md', '--push']);
  check('rebase: dirty work defers publication', blocked.status === 0 && /publication pending:.*dirty/.test(blocked.out), blocked.out);
  check('rebase: the other dirty file is still dirty', /^ ?M content\/missions\/m1\/README\.md$/m.test(g(ws, 'status', '--porcelain')), g(ws, 'status', '--porcelain'));
  g(ws, 'restore', 'content/missions/m1/README.md');
  const r = run(ws, ['--paths', 'content/missions/m1/mine.md', '--push']);
  check('rebase: clean-tree retry exit 0', r.status === 0, r.out);
  check('rebase: said it rebased', /rebasing pending commits on origin\/main/.test(r.out), r.out);
  check('rebase: remote has the commit on top of the other one', g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD') && g(ws, 'log', '-2', '--format=%s').split('\n')[1] === 'other pc');
  check('rebase: ledger has the post-rebase sha', ledger(ws)[0]?.sha === g(ws, 'rev-parse', 'HEAD'));
}
}

// 8. Failed network publication survives a restart without further file changes.
if (want('3')) {
{
  const { ws, remote, dir } = setup();
  const oldRemote = g(remote, 'rev-parse', 'main');
  g(ws, 'remote', 'set-url', 'origin', path.join(dir, 'unavailable.git'));
  put(path.join(ws, 'content/tasks/T-0001-first.md'), 'pending push\n');
  const failedPush = run(ws, ['--machine', '--push']);
  const sha = g(ws, 'rev-parse', 'HEAD');
  check('retry: unavailable remote is a publication notice after local success', failedPush.status === 0 &&
    /committed .*Content/.test(failedPush.out) && /publication pending: could not read origin\/main/.test(failedPush.out), failedPush.out);
  check('stop: no network is no stop on purpose, and one failure gives no reason', stop(ws) && stop(ws).why === undefined, JSON.stringify(stop(ws)));
  check('retry: local commit remains visible and pending', sha !== oldRemote &&
    g(ws, 'show', 'HEAD:content/tasks/T-0001-first.md') === 'pending push' && ledger(ws).some((r) => r.sha === sha && !r.pushed), failedPush.out);
  check('retry: failed publication changes no remote', g(remote, 'rev-parse', 'main') === oldRemote);
  g(ws, 'remote', 'set-url', 'origin', remote);
  const dry = run(ws, ['--machine', '--push', '--dry-run']);
  check('retry: dry run exposes pending push without publishing', dry.status === 0 && /pending publication/.test(dry.out) && g(remote, 'rev-parse', 'main') === oldRemote, dry.out);
  const retry = run(ws, ['--machine', '--push']);
  check('retry: clean-tree run publishes the recorded commit', retry.status === 0 && /nothing to commit/.test(retry.out) && g(remote, 'rev-parse', 'main') === sha, retry.out);
  check('retry: no additional content commit', g(ws, 'rev-parse', 'HEAD') === sha);
  check('retry: final receipt marks the same commit pushed', ledger(ws).length === 1 && ledger(ws)[0].pushed, JSON.stringify(ledger(ws)));
}

// The actual push can be refused after the remote boundary was fetched.
{
  const { ws, dir, remote } = setup();
  const base = g(remote, 'rev-parse', 'main');
  const hooks = path.join(dir, 'hooks');
  const commitHook = path.join(hooks, 'pre-commit');
  const pushHook = path.join(hooks, 'pre-push');
  g(ws, 'config', 'core.hooksPath', hooks);
  put(commitHook, '#!/bin/sh\necho "fixture refused the commit" >&2\nexit 1\n');
  fs.chmodSync(commitHook, 0o755);
  put(pushHook, '#!/bin/sh\ntouch .dodd/pre-push-ran\nexit 1\n');
  fs.chmodSync(pushHook, 0o755);
  const file = 'content/tasks/T-0001-first.md';
  put(path.join(ws, file), 'pending after hook refusal\n');
  const blocked = run(ws, ['--machine', '--push']);
  check('stop: a refusing pre-commit hook is remembered', stop(ws)?.why === 'commit-hook', JSON.stringify(stop(ws)));
  check('pre-commit hook: refusal is a local failure and skips publication', blocked.status === 3 &&
    /fixture refused the commit/.test(blocked.out) && !fs.existsSync(path.join(ws, '.dodd/pre-push-ran')) &&
    g(ws, 'rev-parse', 'HEAD') === base && g(ws, 'diff', '--cached', '--name-only') === '' && ledger(ws).length === 0, blocked.out);
  fs.unlinkSync(commitHook);
  const refused = run(ws, ['--machine', '--push']);
  const sha = g(ws, 'rev-parse', 'HEAD');
  check('pre-push hook: refusal is a separate publication notice', refused.status === 0 &&
    /publication pending: push failed/.test(refused.out), refused.out);
  check('stop: a refusing pre-push hook is remembered', stop(ws)?.why === 'hook', JSON.stringify(stop(ws)));
  check('pre-push hook: executed and remote stayed at its base', fs.existsSync(path.join(ws, '.dodd/pre-push-ran')) &&
    g(remote, 'rev-parse', 'main') === base);
  check('pre-push hook: snapshot remains visible in HEAD and the pending ledger', sha !== base &&
    g(ws, 'show', `HEAD:${file}`) === 'pending after hook refusal' && ledger(ws).some((r) => r.sha === sha && !r.pushed));
  fs.unlinkSync(pushHook);
  const retry = run(ws, ['--machine', '--push']);
  check('pre-push hook: next explicit push publishes the same snapshot once', retry.status === 0 &&
    g(ws, 'rev-parse', 'HEAD') === sha && g(remote, 'rev-parse', 'main') === sha && ledger(ws).length === 1 && ledger(ws)[0].pushed, retry.out);
}

// 9. A machine job can publish existing scoped commits. Out-of-scope commits still block it.
for (const recorded of [false, true]) {
  const { ws, remote } = setup();
  const base = g(remote, 'rev-parse', 'main');
  const outside = 'dodd.config.yaml';
  put(path.join(ws, outside), 'jobs: {}\n');
  if (recorded) run(ws, ['--paths', outside, '--no-push']);
  else {
    g(ws, 'add', outside);
    g(ws, 'commit', '-m', 'unrelated local work');
  }
  put(path.join(ws, 'content/tasks/T-0001-first.md'), 'machine work\n');
  const r = run(ws, ['--machine', '--push']);
  check(`scope: ${recorded ? 'recorded' : 'unrecorded'} out-of-scope commit is refused`,
    r.status === 0 && /publication pending:.*outside the selected paths/.test(r.out), r.out);
  check('stop: a commit that this push may not take along is remembered', stop(ws)?.why === 'commits', JSON.stringify(stop(ws)));
  check('scope: remote unchanged', g(remote, 'rev-parse', 'main') === base);
  check('scope: machine content is retained and recorded locally', ledger(ws).some((l) => l.paths.includes('content/tasks/T-0001-first.md') && !l.pushed));
}

{
  const { ws, remote } = setup();
  const summary = 'content/missions/m1/sessions/s1/summary.md';
  const profile = 'profiles/_defaults.yaml';
  put(path.join(ws, summary), '# summary\n');
  const local = run(ws, ['--paths', summary, '--no-push']);
  check('scope: recorded summary stays local for that invocation', local.status === 0 && g(remote, 'rev-parse', 'main') !== g(ws, 'rev-parse', 'HEAD'), local.out);
  put(path.join(ws, profile), 'repos: []\n');
  g(ws, 'add', profile);
  g(ws, 'commit', '-m', 'manually update profile');
  const head = g(ws, 'rev-parse', 'HEAD');
  const explicit = run(ws, ['--paths', 'content', 'profiles', '--push']);
  check('scope: explicit publication still requires a ledger record', explicit.status === 0 && /publication pending:.*no ledger record/.test(explicit.out) &&
    g(remote, 'rev-parse', 'main') !== head, explicit.out);
  const r = run(ws, ['--machine', '--push']);
  check('scope: scheduled push publishes both commits', r.status === 0 && g(remote, 'rev-parse', 'main') === head && g(remote, 'show', `main:${summary}`) === '# summary', r.out);
  check('scope: records the adopted commit and its receipt', ledger(ws).some((row) => row.sha === head && row.adopted && row.pushed && row.paths[0] === profile));
}

{
  const { dir, ws, remote } = setup();
  const other = path.join(dir, 'other');
  g(dir, 'clone', remote, other);
  g(other, 'config', 'user.name', 'Other');
  g(other, 'config', 'user.email', 'other@example.com');
  put(path.join(other, 'content/inbox/remote.md'), '# remote\n');
  g(other, 'add', 'content/inbox/remote.md');
  g(other, 'commit', '-m', 'remote note');
  g(other, 'push', 'origin', 'main');
  const remoteHead = g(remote, 'rev-parse', 'main');
  put(path.join(ws, 'profiles/_defaults.yaml'), 'repos: []\n');
  g(ws, 'add', 'profiles/_defaults.yaml');
  g(ws, 'commit', '-m', 'manual profile');
  const localHead = g(ws, 'rev-parse', 'HEAD');
  const r = run(ws, ['--machine', '--push']);
  check('scope: divergent manual history is preserved', r.status === 0 && /publication pending:.*commits made outside/.test(r.out) &&
    g(ws, 'rev-parse', 'HEAD') === localHead && g(remote, 'rev-parse', 'main') === remoteHead, r.out);
}

// 10. An overlapping staged selection must survive refusal byte-for-byte.
{
  const { ws } = setup();
  const file = 'content/tasks/T-0001-first.md';
  put(path.join(ws, file), 'staged version\n');
  g(ws, 'add', file);
  put(path.join(ws, file), 'working version\n');
  const head = g(ws, 'rev-parse', 'HEAD');
  const staged = g(ws, 'show', `:${file}`);
  const r = run(ws, ['--machine']);
  check('staging: overlapping selection refuses without committing', r.status === 2 && g(ws, 'rev-parse', 'HEAD') === head, r.out);
  check('staging: index and worktree versions are preserved', g(ws, 'show', `:${file}`) === staged && fs.readFileSync(path.join(ws, file), 'utf8') === 'working version\n');
}

// 11. Corrupt history is refused rather than forgetting pending publication.
}
if (want('4')) {
{
  const { ws, remote } = setup();
  const base = g(remote, 'rev-parse', 'main');
  put(path.join(ws, '.dodd/commit-content.jsonl'), '{broken\n');
  const r = run(ws, ['--machine']);
  check('ledger: malformed records fail closed', r.status === 3 && /ledger.*invalid/.test(r.out), r.out);
  check('ledger: corrupt ledger is preserved and nothing published', fs.readFileSync(path.join(ws, '.dodd/commit-content.jsonl'), 'utf8') === '{broken\n' && g(remote, 'rev-parse', 'main') === base);
}

for (const [label, paths, reason] of [
  ['invalid path', [null], /ledger.*invalid/],
  ['mismatched path', ['content/tasks/different.md'], /changed paths differ from the ledger/],
]) {
  const { ws, remote } = setup();
  const base = g(remote, 'rev-parse', 'main');
  put(path.join(ws, 'content/tasks/T-0001-first.md'), 'pending content\n');
  run(ws, ['--machine', '--no-push']);
  const head = g(ws, 'rev-parse', 'HEAD');
  const journal = path.join(ws, '.dodd/commit-content.jsonl');
  const damaged = JSON.stringify({ ...ledger(ws)[0], paths }) + '\n';
  put(journal, damaged);
  const r = run(ws, ['--machine', '--push']);
  check(`ledger: ${label} fails publication`, r.status === 3 && reason.test(r.out), r.out);
  check(`ledger: ${label} preserves local and remote refs and the journal`,
    g(ws, 'rev-parse', 'HEAD') === head && g(remote, 'rev-parse', 'main') === base &&
    fs.readFileSync(journal, 'utf8') === damaged);
}

// 12. A server-accepted push whose completion event was lost is recovered once.
{
  const { ws } = setup();
  put(path.join(ws, 'content/tasks/T-0001-first.md'), 'accepted remotely\n');
  run(ws, ['--machine', '--no-push']);
  g(ws, 'push', 'origin', 'main');
  const r = run(ws, ['--machine', '--push']);
  check('receipt: previously accepted push is completed', r.status === 0 && ledger(ws).length === 1 && ledger(ws)[0].pushed, r.out);
  const before = fs.readFileSync(path.join(ws, '.dodd/commit-content.jsonl'), 'utf8');
  const again = run(ws, ['--machine', '--push']);
  check('receipt: completed retries append no duplicate events', again.status === 0 && fs.readFileSync(path.join(ws, '.dodd/commit-content.jsonl'), 'utf8') === before, again.out);
}

// 13. A rebase conflict aborts without losing the pending commit or content.
{
  const { dir, ws, remote } = setup();
  const other = path.join(dir, 'other');
  g(dir, 'clone', remote, other);
  g(other, 'config', 'user.name', 'Other');
  g(other, 'config', 'user.email', 'other@example.com');
  const file = 'content/tasks/T-0001-first.md';
  put(path.join(other, file), 'remote conflicting content\n');
  g(other, 'add', file);
  g(other, 'commit', '-m', 'remote conflicting change');
  g(other, 'push', 'origin', 'main');
  const remoteHead = g(remote, 'rev-parse', 'main');
  put(path.join(ws, file), 'local conflicting content\n');
  const r = run(ws, ['--machine', '--push']);
  check('conflict: rebase fails visibly and aborts', r.status === 3 && /rebase failed; aborted/.test(r.out), r.out);
  check('conflict: local branch and pending content survive', g(ws, 'branch', '--show-current') === 'main' && fs.readFileSync(path.join(ws, file), 'utf8') === 'local conflicting content\n' && ledger(ws).some((l) => l.sha === g(ws, 'rev-parse', 'HEAD') && !l.pushed));
  check('stop: a remote with other changes is remembered', stop(ws)?.why === 'diverged', JSON.stringify(stop(ws)));
  check('conflict: remote unchanged', g(remote, 'rev-parse', 'main') === remoteHead);
}

// 14. Scan unpublished blobs whether or not the commit already has a ledger record.
for (const recorded of [true, false]) {
  const { ws, remote } = setup();
  const base = g(remote, 'rev-parse', 'main');
  const file = 'content/tasks/T-0001-first.md';
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5);
  put(path.join(ws, file), `token: ${fake}\n`);
  g(ws, 'add', file);
  g(ws, 'commit', '-m', 'fixture legacy pending commit');
  const sha = g(ws, 'rev-parse', 'HEAD');
  if (recorded) put(path.join(ws, '.dodd/commit-content.jsonl'), JSON.stringify({ time: new Date().toISOString(), sha, paths: [file], task: null, session: null, pushed: false }) + '\n');
  const r = run(ws, ['--machine', '--push']);
  check(`pending secret: refuses a ${recorded ? 'recorded' : 'unrecorded'} commit`, r.status === 1 && /token-github/.test(r.out) && /secret scan of unpublished history/.test(r.out), r.out);
  check('stop: a key in a waiting commit is remembered with its file, never the key', stop(ws)?.why === 'key-in-commit' && stop(ws).files.join() === file && !fs.readFileSync(stopFile(ws), 'utf8').includes(fake.slice(4, 20)), JSON.stringify(stop(ws)));
  check('pending secret: remote unchanged and secret not echoed', g(remote, 'rev-parse', 'main') === base && !r.out.includes(fake));
}

// 14b. --machine leaves out only the file with a finding: the rest is committed, the run still fails, nothing is pushed.
{
  const { ws, remote } = setup();
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5);
  const first = 'content/tasks/T-0001-first.md', leaky = 'content/missions/m1/leaky.md';
  const before = g(remote, 'rev-parse', 'main');
  put(path.join(ws, leaky), `token: ${fake}\n`);
  put(path.join(ws, first), `changed, token: ${fake}\n`); // committed before, and changed now
  put(path.join(ws, 'content/missions/m1/fine.md'), 'fine\n');
  put(path.join(ws, 'profiles/fine.yaml'), 'a: 1\n');
  fs.rmSync(path.join(ws, 'content/missions/m1/README.md'));
  let r = run(ws, ['--machine', '--push']);
  const done = ['content/missions/m1/README.md', 'content/missions/m1/fine.md', 'profiles/fine.yaml'];
  check('one out: the run fails', r.status === 1, r.out);
  check('one out: the rest is committed, also a deletion', filesIn(ws).join() === done.join(), filesIn(ws).join() + r.out);
  check('one out: both files are named with the rule, the value is not', r.out.includes(`${leaky}  token-github`) && r.out.includes(`${first}  token-github`) && !r.out.includes(fake.slice(4, 20)), r.out);
  check('one out: the message of the commit names only what is in it', !/leaky|T-0001/.test(g(ws, 'log', '-1', '--format=%B')) && /3 file\(s\)/.test(r.out), r.out);
  check('one out: a changed file keeps its committed version in the commit and the index', !g(ws, 'show', `HEAD:${first}`).includes(fake) && !g(ws, 'show', `:${first}`).includes(fake));
  check('one out: a new file is in neither', !g(ws, 'ls-files', leaky) && !g(ws, 'ls-tree', '-r', '--name-only', 'HEAD').includes('leaky'));
  check('one out: the files stay as they are, nothing is staged', fs.readFileSync(path.join(ws, leaky), 'utf8').includes(fake) && fs.readFileSync(path.join(ws, first), 'utf8').includes(fake) && !g(ws, 'diff', '--cached', '--name-only'));
  check('one out: nothing is pushed, and the notice names the files', g(remote, 'rev-parse', 'main') === before && stop(ws)?.why === 'key' && stop(ws).files.sort().join() === [leaky, first].join(), JSON.stringify(stop(ws)) + r.out);
  check('one out: the ledger has the commit as not pushed, with its own files', ledger(ws).length === 1 && ledger(ws)[0].pushed === false && [...ledger(ws)[0].paths].sort().join() === done.join());
  check('one out: no lock is left', !fs.existsSync(path.join(ws, '.git/index.lock')) && !fs.existsSync(path.join(ws, '.dodd/locks/commit-content.lock')));

  const head = g(ws, 'rev-parse', 'HEAD');
  r = run(ws, ['--machine', '--push']);
  check('one out: with a finding in every file nothing is committed', r.status === 1 && /nothing committed/.test(r.out) && g(ws, 'rev-parse', 'HEAD') === head && !g(ws, 'diff', '--cached', '--name-only'), r.out);

  put(path.join(ws, 'content/tasks/T-0002.md'), 'fine\n');
  for (const args of [['--paths', 'content', 'profiles'], ['--machine', '--paths', 'content']]) {
    r = run(ws, args);
    check(`one out: ${args.join(' ')} still commits all or nothing`, r.status === 1 && /nothing committed/.test(r.out) && g(ws, 'rev-parse', 'HEAD') === head, r.out);
  }

  // A committed file that is renamed and gets a key: the old name goes, the new one waits in the folder.
  g(ws, 'checkout', '-q', '--', first);
  fs.renameSync(path.join(ws, first), path.join(ws, 'content/tasks/T-0001-renamed.md'));
  fs.appendFileSync(path.join(ws, 'content/tasks/T-0001-renamed.md'), `token: ${fake}\n`);
  r = run(ws, ['--machine', '--no-push']);
  check('one out: a renamed file with a key is left out under its new name', r.status === 1 && filesIn(ws).join() === [first, 'content/tasks/T-0002.md'].join()
    && fs.existsSync(path.join(ws, 'content/tasks/T-0001-renamed.md')) && r.out.includes('T-0001-renamed.md  token-github'), filesIn(ws).join() + r.out);

  for (const f of [leaky, 'content/tasks/T-0001-renamed.md']) put(path.join(ws, f), 'taken out\n');
  r = run(ws, ['--machine', '--push']);
  check('one out: once the key is gone, all is committed and pushed', r.status === 0 && filesIn(ws).join() === [leaky, 'content/tasks/T-0001-renamed.md'].join()
    && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD') && !stop(ws), r.out);
  check('one out: no pushed version ever held the key', !g(remote, 'log', '-p', 'main').includes(fake));
}

// A committed file is a folder now, with a key in it: the path that Git calls deleted must not bring the folder along.
for (const beside of [true, false]) {
  const { ws, remote } = setup();
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5);
  put(path.join(ws, 'content/notes'), 'a file\n');
  run(ws, ['--machine', '--push']);
  fs.rmSync(path.join(ws, 'content/notes'));
  put(path.join(ws, 'content/notes/secret.md'), `token: ${fake}\n`);
  if (beside) put(path.join(ws, 'content/notes/fine.md'), 'fine\n');
  const r = run(ws, ['--machine', '--push']);
  const label = `one out: a file that became a folder with a key${beside ? ' and another file' : ''}`;
  check(`${label}: the key is in no commit and not in the index`, r.status === 1 && !g(ws, 'log', '-p', '--all').includes(fake) && !g(ws, 'ls-files').includes('secret.md'), r.out);
  check(`${label}: the rest is committed`, filesIn(ws).join() === ['content/notes', ...(beside ? ['content/notes/fine.md'] : [])].join(), filesIn(ws).join() + r.out);
  put(path.join(ws, 'content/notes/secret.md'), 'taken out\n');
  const next = run(ws, ['--machine', '--push']);
  check(`${label}: after the repair all is pushed`, next.status === 0 && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD') && !g(remote, 'log', '-p', 'main').includes(fake), next.out);
}

// A folder renamed only in case: where case doesn't count, Git keeps the committed spelling, so its name for a new file there is not the one on the disk.
// A folder that became a file. Neither may stop the run, and the scan has to see the file under both names.
for (const [label, from, to, at] of [
  ['a folder renamed only in case', 'content/Notes', 'content/notes', 'content/notes/new.md'],
  ['a folder that became a file', 'content/Notes', null, 'content/Notes'],
]) {
  const { ws, remote } = setup();
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5);
  const folds = g(ws, 'config', '--default', 'false', '--get', 'core.ignorecase') === 'true';
  put(path.join(ws, from, 'old.md'), 'old\n');
  run(ws, ['--machine', '--push']);
  if (to) {
    fs.renameSync(path.join(ws, from), path.join(ws, 'content/between'));
    fs.renameSync(path.join(ws, 'content/between'), path.join(ws, to));
  } else fs.rmSync(path.join(ws, from), { recursive: true });
  put(path.join(ws, at), `token: ${fake}\n`);
  put(path.join(ws, 'content/tasks/T-0002.md'), 'fine\n');
  const before = g(ws, 'rev-parse', 'HEAD');
  let r = run(ws, ['--paths', 'content', '--no-push']);
  check(`${label}: named paths with a key are not committed`, r.status === 1 && g(ws, 'rev-parse', 'HEAD') === before && !g(ws, 'diff', '--cached', '--name-only'), r.out);
  r = run(ws, ['--machine', '--push']);
  check(`${label}: a new file with a key is named as on the disk, the rest is committed`, r.status === 1 && r.out.includes(`${at}  token-github`) && filesIn(ws).includes('content/tasks/T-0002.md'), r.out);
  check(`${label}: the key is in no commit and not in the index`, !g(ws, 'log', '-p', '--all').includes(fake) && !g(ws, 'grep', '--cached', '-l', '-e', '').split('\n').some((n) => g(ws, 'show', `:${n}`).includes(fake)));
  put(path.join(ws, at), 'taken out\n');
  r = run(ws, ['--machine', '--push']);
  const name = to && folds ? 'content/Notes/new.md' : at;
  check(`${label}: without the key the file is committed and pushed`, r.status === 0 && filesIn(ws).join() === name && g(ws, 'show', `HEAD:${name}`) === 'taken out' && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD'), filesIn(ws).join() + r.out);
  check(`${label}: nothing is left to commit, and the ledger has Git's names`, !g(ws, 'status', '--porcelain', '--untracked-files=all') && ledger(ws).at(-1).paths.join() === name, g(ws, 'status', '--porcelain') + JSON.stringify(ledger(ws).at(-1)));
  // Both at once, in one commit of a deletion and a new file.
  if (!to) {
    fs.rmSync(path.join(ws, at));
    put(path.join(ws, from, 'old.md'), 'old\n');
    run(ws, ['--machine', '--push']);
    fs.rmSync(path.join(ws, from), { recursive: true });
    put(path.join(ws, at), 'a file\n');
    r = run(ws, ['--machine', '--push']);
    check(`${label}: the old files go and the new one comes in one commit`, r.status === 0 && filesIn(ws).join() === ['content/Notes', 'content/Notes/old.md'].join() && !g(ws, 'status', '--porcelain'), filesIn(ws).join() + r.out);
  }
}

// The hard form: in the renamed folder a committed file is changed too, below it is another folder, and a letter that Git doesn't fold.
for (const [label, from, to, ignorecase] of [
  ['renamed in case, old and new files', 'content/Notes', 'content/notes', null],
  ['renamed in case, a letter that Git does not fold', 'content/\u00dcbung', 'content/\u00fcbung', null],
  ['renamed in case, core.ignorecase off', 'content/Notes', 'content/notes', 'false'],
]) {
  const { ws, remote } = setup();
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5);
  g(ws, 'config', 'core.quotepath', 'false');
  if (ignorecase) g(ws, 'config', 'core.ignorecase', ignorecase);
  for (const n of ['a.md', 'b.md', 'Sub/c.md']) put(path.join(ws, from, n), 'old\n');
  run(ws, ['--machine', '--push']);
  fs.renameSync(path.join(ws, from), path.join(ws, 'content/between'));
  fs.renameSync(path.join(ws, 'content/between'), path.join(ws, to));
  const oneDisk = fs.existsSync(path.join(ws, from)), at = oneDisk && !ignorecase && from === 'content/Notes' ? from : to;
  put(path.join(ws, to, 'a.md'), 'changed\n');
  fs.rmSync(path.join(ws, to, 'b.md'));
  put(path.join(ws, to, 'Sub/new.md'), 'new\n');
  put(path.join(ws, to, 'new.md'), `token: ${fake}\n`);
  put(path.join(ws, 'content/tasks/T-0002.md'), 'fine\n');
  let r = run(ws, ['--machine', '--push']);
  const has = (name) => g(ws, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').includes(name);
  check(`${label}: all but the file with a key is saved`, r.status === 1 && g(ws, 'show', `HEAD:${at}/a.md`) === 'changed' && !has(`${from}/b.md`) && has(`${at}/Sub/new.md`) && has('content/tasks/T-0002.md') && !has(`${at}/new.md`), r.out);
  check(`${label}: the file with a key is named as on the disk`, r.out.includes(`${to}/new.md  token-github`), r.out);
  put(path.join(ws, to, 'new.md'), 'taken out\n');
  r = run(ws, ['--machine', '--push']);
  check(`${label}: after the repair all is pushed, and the key never was`, r.status === 0 && has(`${at}/new.md`) && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD') && !g(ws, 'log', '-p', '--all').includes(fake), r.out);
  check(`${label}: nothing is left to commit`, !g(ws, 'status', '--porcelain', '--untracked-files=all'), g(ws, 'status', '--porcelain', '--untracked-files=all'));
  check(`${label}: one folder stays one folder`, new Set(g(ws, 'ls-files', 'content').split('\n').map((n) => n.split('/')[1]).filter((n) => n.toLowerCase() === from.split('/')[1].toLowerCase())).size === 1, g(ws, 'ls-files', 'content'));
  const head = g(ws, 'rev-parse', 'HEAD');
  r = run(ws, ['--machine', '--push']);
  check(`${label}: a run with nothing new is no failure and makes no commit`, r.status === 0 && g(ws, 'rev-parse', 'HEAD') === head, r.out);
}

// A single file renamed in case, with a letter that Git doesn't fold: a rename as any other. With a key it keeps its old name and version.
{
  const { ws } = setup();
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5), from = 'content/\u00c4/a.md', to = 'content/\u00e4/a.md';
  g(ws, 'config', 'core.quotepath', 'false');
  put(path.join(ws, from), 'old\n');
  put(path.join(ws, 'content/\u00c4.md'), 'old\n');
  run(ws, ['--machine']);
  for (const e of ['', '.md']) {
    fs.renameSync(path.join(ws, `content/\u00c4${e}`), path.join(ws, 'content/between'));
    fs.renameSync(path.join(ws, 'content/between'), path.join(ws, `content/\u00e4${e}`));
  }
  put(path.join(ws, to), `token: ${fake}\n`);
  let r = run(ws, ['--machine']);
  const oneDisk = fs.existsSync(path.join(ws, from));
  check('a letter that Git does not fold: the file is renamed', r.status === 1 && ['content/\u00e4.md', 'content/\u00c4.md'].map((n) => g(ws, 'ls-files').split('\n').includes(n)).join() === 'true,false', r.out);
  if (oneDisk) check('a letter that Git does not fold: a file with a key keeps its committed name and version', g(ws, 'show', `HEAD:${from}`) === 'old' && !g(ws, 'ls-files').includes(to), r.out);
  put(path.join(ws, to), 'taken out\n');
  r = run(ws, ['--machine']);
  check('a letter that Git does not fold: after the repair nothing is left', r.status === 0 && !g(ws, 'status', '--porcelain') && g(ws, 'show', `HEAD:${to}`) === 'taken out' && !g(ws, 'log', '-p', '--all').includes(fake), r.out + g(ws, 'status', '--porcelain'));
}

// Only a part of the renamed folder is committed at first (a file still being written, or one that is named): the rest follows, and nothing stays double.
for (const first of [['--machine', '--quiet-minutes', '10'], ['--paths', 'content/\u00fcbung/a.md']]) {
  const { ws, remote } = setup();
  g(ws, 'config', 'core.quotepath', 'false');
  for (const n of ['a.md', 'b.md', 'c.md']) put(path.join(ws, 'content/\u00dcbung', n), 'old\n');
  run(ws, ['--machine', '--push']);
  fs.renameSync(path.join(ws, 'content/\u00dcbung'), path.join(ws, 'content/between'));
  fs.renameSync(path.join(ws, 'content/between'), path.join(ws, 'content/\u00fcbung'));
  if (!fs.existsSync(path.join(ws, 'content/\u00dcbung'))) continue; // here the two are different folders
  for (const n of ['a.md', 'c.md']) fs.utimesSync(path.join(ws, 'content/\u00fcbung', n), new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
  put(path.join(ws, 'content/\u00fcbung/b.md'), 'changed\n');
  const listed = () => g(ws, 'ls-files', 'content').split('\n').filter((n) => /bung/.test(n)).map((n) => n.slice(-4)).sort().join();
  run(ws, first);
  check(`a part first (${first[0]}): every file is there once`, listed() === 'a.md,b.md,c.md', listed());
  const r = run(ws, ['--machine', '--push']);
  check(`a part first (${first[0]}): then the rest, once, under the new name`, r.status === 0 && listed() === 'a.md,b.md,c.md' && !/\u00dcbung/.test(g(ws, 'ls-files')) && !g(ws, 'status', '--porcelain') && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD'), r.out + g(ws, 'ls-files', 'content'));
}

// Named paths in the spelling on the disk: also what Git lists under the committed one, and the push takes it along.
for (const [args, want] of [
  [['content/notes'], ['content/Notes/a.md', 'content/Notes/b.md', 'content/Notes/new.md']],
  [['content/Notes'], ['content/Notes/a.md', 'content/Notes/b.md', 'content/Notes/new.md']],
  [['content/notes/a.md'], ['content/Notes/a.md']],
]) {
  const { ws, remote } = setup();
  for (const n of ['a.md', 'b.md']) put(path.join(ws, 'content/Notes', n), 'old\n');
  run(ws, ['--machine', '--push']);
  if (fs.existsSync(path.join(ws, 'content/notes')) && g(ws, 'config', '--default', 'false', '--get', 'core.ignorecase') === 'true') {
    fs.renameSync(path.join(ws, 'content/Notes'), path.join(ws, 'content/between'));
    fs.renameSync(path.join(ws, 'content/between'), path.join(ws, 'content/notes'));
    put(path.join(ws, 'content/notes/a.md'), 'changed\n');
    put(path.join(ws, 'content/notes/new.md'), 'new\n');
    fs.rmSync(path.join(ws, 'content/notes/b.md'));
    const r = run(ws, ['--paths', ...args, '--push']);
    check(`named in either spelling: ${args.join()} is committed whole and pushed`, r.status === 0 && filesIn(ws).join() === want.join() && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD'), filesIn(ws).join() + r.out);
  }
}

// A folder that Git folds, and in it one that it doesn't, named in either spelling: the push takes it along.
for (const named of ['content/notes/\u00e4', 'content/Notes/\u00c4', 'content/Notes/\u00c4/a.md']) {
  const { ws, remote } = setup();
  put(path.join(ws, 'content/Notes/\u00c4/a.md'), 'old\n');
  run(ws, ['--machine', '--push']);
  for (const [a, b] of [['content/Notes/\u00c4', 'content/Notes/\u00e4'], ['content/Notes', 'content/notes']]) {
    fs.renameSync(path.join(ws, a), path.join(ws, 'content/between'));
    fs.renameSync(path.join(ws, 'content/between'), path.join(ws, b));
  }
  put(path.join(ws, 'content/notes/\u00e4/a.md'), 'changed\n');
  if (fs.existsSync(path.join(ws, 'content/Notes'))) {
    const r = run(ws, ['--paths', named, '--push']);
    check(`two levels of both kinds (${named.length}): committed and pushed, nothing left`, r.status === 0 && !g(ws, 'status', '--porcelain') && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD'), r.out + g(ws, 'status', '--porcelain'));
  }
}

// Staged by somebody beside the selection, where a folder took the file's place: nothing is committed, the staging stays.
for (const tracked of [true, false]) {
  const { ws } = setup();
  if (tracked) {
    put(path.join(ws, 'content/b'), 'a file\n');
    run(ws, ['--machine']);
  }
  put(path.join(ws, 'content/b'), 'staged\n');
  g(ws, 'add', 'content/b');
  fs.rmSync(path.join(ws, 'content/b'));
  put(path.join(ws, 'content/b/c.md'), 'new\n');
  put(path.join(ws, 'content/tasks/T-0002.md'), 'fine\n');
  const before = g(ws, 'rev-parse', 'HEAD');
  const r = run(ws, ['--paths', 'content/b/c.md', 'content/tasks/T-0002.md']);
  check(`staged beside the selection (${tracked ? 'a changed' : 'a new'} file): refused, and the staging stays`, r.status === 2 && g(ws, 'rev-parse', 'HEAD') === before && g(ws, 'show', ':content/b') === 'staged' && !fs.existsSync(path.join(ws, '.git/index.lock')), r.out);
}

// Announced with `git add -N`, then gone or replaced by a folder: no obstacle for the rest.
for (const replaced of [true, false]) {
  const { ws } = setup();
  put(path.join(ws, 'content/x'), 'soon\n');
  g(ws, 'add', '-N', 'content/x');
  fs.rmSync(path.join(ws, 'content/x'));
  if (replaced) put(path.join(ws, 'content/x/b.md'), 'new\n');
  put(path.join(ws, 'content/tasks/T-0002.md'), 'fine\n');
  const r = run(ws, ['--machine']);
  check(`announced and ${replaced ? 'replaced by a folder' : 'gone'}: the rest is saved`, r.status === 0 && filesIn(ws).join() === ['content/tasks/T-0002.md', ...(replaced ? ['content/x/b.md'] : [])].join(), filesIn(ws).join() + r.out);
}

// Two spellings of one folder that an earlier version committed: one file is listed twice, and both follow it.
{
  const { ws } = setup();
  put(path.join(ws, 'content/Two/a.md'), 'old\n');
  if (fs.existsSync(path.join(ws, 'content/two'))) {
    run(ws, ['--machine']);
    g(ws, 'config', 'core.ignorecase', 'false');
    g(ws, 'update-index', '--add', '--cacheinfo', `100644,${g(ws, 'rev-parse', 'HEAD:content/Two/a.md')},content/two/a.md`);
    g(ws, 'commit', '-q', '-m', 'both');
    put(path.join(ws, 'content/Two/a.md'), 'new\n');
    put(path.join(ws, 'content/Two/b.md'), 'new\n');
    const r = run(ws, ['--machine']);
    check('two spellings of one folder: a change is saved', r.status === 0 && g(ws, 'show', 'HEAD:content/Two/a.md') === 'new' && g(ws, 'show', 'HEAD:content/two/a.md') === 'new' && filesIn(ws).some((n) => n.endsWith('/b.md')), r.out);
  }
}

// Only the new file of a folder that took a file's place is named: the file goes with it, and the ledger says so.
{
  const { ws } = setup();
  put(path.join(ws, 'content/b'), 'a file\n');
  run(ws, ['--machine', '--push']);
  fs.rmSync(path.join(ws, 'content/b'));
  put(path.join(ws, 'content/b/c.md'), 'new\n');
  const r = run(ws, ['--paths', 'content/b/c.md', '--no-push']);
  check('a folder in place of a file, only its file named: both are in the commit and the ledger', r.status === 0 && filesIn(ws).join() === 'content/b,content/b/c.md' && [...ledger(ws).at(-1).paths].sort().join() === 'content/b,content/b/c.md', r.out);
  check('a folder in place of a file, only its file named: nothing is left', !g(ws, 'status', '--porcelain'), g(ws, 'status', '--porcelain'));
}

// Line ends that Git converts: the file is listed as changed, and nothing of it would be committed.
{
  const { ws, remote } = setup();
  put(path.join(ws, '.gitattributes'), '* text=auto\n');
  put(path.join(ws, 'content/ends.md'), 'one\ntwo\n');
  g(ws, 'add', '.gitattributes', 'content/ends.md');
  g(ws, 'commit', '-q', '-m', 'ends');
  put(path.join(ws, 'content/ends.md'), 'one\r\ntwo\r\n');
  let r = run(ws, ['--machine', '--push']);
  check('line ends only: the job does not fail', r.status === 0, r.out);
  put(path.join(ws, 'content/tasks/T-0002.md'), 'fine\n');
  put(path.join(ws, 'content/ends.md'), 'one\r\ntwo\r\n');
  r = run(ws, ['--machine', '--push']);
  check('line ends only: another file beside it is saved, and the ledger has only that', r.status === 0 && filesIn(ws).join() === 'content/tasks/T-0002.md' && ledger(ws).at(-1).paths.join() === 'content/tasks/T-0002.md', r.out);
}

// 14c. --machine leaves out a link and all below it, and names the link, not what it leads to.
{
  const { ws, dir, remote } = setup();
  const outside = path.join(dir, 'outside');
  const before = g(remote, 'rev-parse', 'main');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  put(path.join(outside, 'external-canary.md'), 'outside\n');
  put(path.join(outside, 'T-0001-first.md'), 'outside\n');
  fs.symlinkSync(outside, path.join(ws, 'content/missions/linked'), type);
  fs.renameSync(path.join(ws, 'content/tasks'), path.join(dir, 'tasks-moved')); // a committed folder is a link now
  fs.symlinkSync(outside, path.join(ws, 'content/tasks'), type);
  put(path.join(ws, 'content/missions/m1/fine.md'), 'fine\n');
  const r = run(ws, ['--machine', '--push']);
  check('link out: the run fails and names both links', r.status === 2 && /^ {2}content\/missions\/linked$/m.test(r.out) && /^ {2}content\/tasks$/m.test(r.out), r.out);
  check('link out: the rest is committed', filesIn(ws).join() === 'content/missions/m1/fine.md', filesIn(ws).join() + r.out);
  check('link out: what lies behind a link is neither named nor committed', !r.out.includes('external-canary') && !g(ws, 'ls-tree', '-r', '--name-only', 'HEAD').includes('canary'), r.out);
  check('link out: files of a folder that became a link are not committed as deleted', g(ws, 'show', 'HEAD:content/tasks/T-0001-first.md').includes('id: T-0001') && !g(ws, 'diff', '--cached', '--name-only'));
  check('link out: nothing is pushed', g(remote, 'rev-parse', 'main') === before && stop(ws)?.why === 'link', JSON.stringify(stop(ws)));
  const head = g(ws, 'rev-parse', 'HEAD');
  const again = run(ws, ['--machine', '--push']);
  check('link out: with only links left it fails and commits nothing', again.status === 2 && g(ws, 'rev-parse', 'HEAD') === head, again.out);
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5);
  put(path.join(ws, 'content/missions/m1/leaky.md'), `token: ${fake}\n`);
  put(path.join(ws, 'content/missions/m1/fine-2.md'), 'fine\n');
  const both = run(ws, ['--machine', '--no-push']);
  check('link out: together with a key both are named, the rest is committed', both.status === 1 && /leaky\.md {2}token-github/.test(both.out) && /^ {2}content\/tasks$/m.test(both.out)
    && filesIn(ws).join() === 'content/missions/m1/fine-2.md', both.out);
  for (const l of ['content/missions/linked', 'content/tasks']) fs.unlinkSync(path.join(ws, l));
  check('link out: the linked folder is untouched', fs.readdirSync(outside).sort().join() === 'T-0001-first.md,external-canary.md');
  fs.symlinkSync(outside, path.join(ws, 'content', fake), type);
  const named = run(ws, ['--machine', '--no-push']);
  check('link out: a link whose name holds a key is not named', named.status !== 0 && !named.out.includes(fake.slice(4, 20)) && /a name that is not shown/.test(named.out), named.out);
  fs.unlinkSync(path.join(ws, 'content', fake));
}

// Many links, some of them leading back here: Git never walks behind them. Too many for one command: nothing is committed, at once and without a lock.
for (const count of [150, 700]) {
  const { ws, dir } = setup();
  const outside = path.join(dir, 'outside');
  put(path.join(outside, 'external-canary.md'), 'outside\n');
  const many = path.join(ws, 'content/missions/m1/node_modules');
  fs.mkdirSync(many, { recursive: true });
  for (let i = 0; i < count; i++) fs.symlinkSync([outside, ws, path.join(ws, 'content')][i % 3], path.join(many, `a-package-with-a-long-name-${i}`), process.platform === 'win32' ? 'junction' : 'dir');
  put(path.join(ws, 'content/missions/m1/fine.md'), 'fine\n');
  const head = g(ws, 'rev-parse', 'HEAD');
  const start = Date.now();
  const r = run(ws, ['--machine', '--push']);
  const fits = count === 150;
  check(`link out: ${count} links: ${fits ? 'the rest is committed' : 'nothing is committed, and one is named'}`, r.status === 2 && stop(ws)?.why === 'link' && !r.out.includes('external-canary')
    && /node_modules\/a-package/.test(r.out) && (fits ? filesIn(ws).join() === 'content/missions/m1/fine.md' && /and 130 more/.test(r.out) : g(ws, 'rev-parse', 'HEAD') === head && /and 699 more, too many/.test(r.out)), r.out);
  check(`link out: ${count} links: it ends soon and leaves no lock`, Date.now() - start < 14000 && !fs.existsSync(path.join(ws, '.git/index.lock')), `${Date.now() - start} ms`);
  const named = run(ws, ['--paths', 'content/missions/m1/fine.md']);
  check(`link out: ${count} links: named paths go on`, named.status === 0, named.out);
}

// 15. A push that was stopped on purpose is remembered for the dashboard until the next good one.
{
  const { ws, remote } = setup();
  const fake = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5);
  const leaky = 'content/missions/m1/leaky.md';
  const why = () => JSON.stringify(stop(ws));
  put(path.join(ws, leaky), `token: ${fake}\n`);
  run(ws, ['--machine', '--no-push']);
  run(ws, ['--machine', '--push', '--dry-run']);
  check('stop: without a push, and in a preview, nothing is remembered', !fs.existsSync(stopFile(ws)));
  const r = run(ws, ['--machine', '--push']);
  check('stop: a key is remembered with its file', r.status === 1 && stop(ws)?.why === 'key' && stop(ws).files.join() === leaky && stop(ws).more === 0 && Date.parse(stop(ws).at) > 0, why());
  check('stop: the key itself is not in the record', !fs.readFileSync(stopFile(ws), 'utf8').includes(fake.slice(4, 20)));
  run(ws, ['--paths', 'content/tasks', '--push']);
  check('stop: a run over other files that sends nothing leaves it', stop(ws)?.why === 'key', why());
  run(ws, ['--machine', '--push'], { COMMIT_CONTENT_QUIET_MINUTES: '10' });
  check('stop: a run that leaves the file for later leaves it', stop(ws)?.why === 'key', why());
  run(ws, ['--machine']);
  run(ws, ['--machine', '--no-push', '--dry-run']);
  check('stop: a run that only leaves the push out, or a preview, leaves it', stop(ws)?.why === 'key', why());
  const off = run(ws, ['--machine', '--no-push']);
  check('stop: it goes when the push of the job is switched off, whatever the run finds', off.status === 1 && !fs.existsSync(stopFile(ws)), off.out + why());
  run(ws, ['--machine', '--push']);
  put(path.join(ws, leaky), 'token: taken out\n');
  const good = run(ws, ['--machine', '--push']);
  check('stop: the next good push forgets it', good.status === 0 && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD') && !fs.existsSync(stopFile(ws)), good.out + why());

  const named = `content/missions/m1/${fake}.md`;
  put(path.join(ws, named), `token: ${fake}\n`);
  run(ws, ['--paths', named, '--push']);
  check('stop: a file name that holds a key is only counted', stop(ws)?.why === 'key' && stop(ws).files.length === 0 && stop(ws).more === 1 && !fs.readFileSync(stopFile(ws), 'utf8').includes(fake.slice(4, 20)), why());
  fs.rmSync(path.join(ws, named));
  run(ws, ['--machine', '--push']);
  check('stop: with the file gone and nothing left to send, it is forgotten', !fs.existsSync(stopFile(ws)), why());

  put(stopFile(ws), '{broken');
  put(path.join(ws, 'content/tasks/T-0001-first.md'), 'good again\n');
  const over = run(ws, ['--machine', '--push']);
  check('stop: a damaged record is no obstacle and goes too', over.status === 0 && !fs.existsSync(stopFile(ws)), over.out);

  put(path.join(ws, 'content/tasks/T-0001-first.md'), 'staged by hand\n');
  g(ws, 'add', 'content/tasks/T-0001-first.md');
  run(ws, ['--machine', '--push']);
  check('stop: files staged by somebody else are remembered', stop(ws)?.why === 'staged' && stop(ws).files.join() === 'content/tasks/T-0001-first.md', why());
  g(ws, 'reset', '-q');
  run(ws, ['--paths', 'content/tasks/T-0001-first.md']);
  put(path.join(ws, 'content/tasks/T-0002-other.md'), 'other\n');
  const part = run(ws, ['--paths', 'content/tasks/T-0002-other.md', '--push']);
  check('stop: a commit of Dodd that a push of named paths leaves is only waiting', /outside the selected paths/.test(part.out) && stop(ws)?.why === 'waiting', part.out + why());
  g(ws, 'checkout', '-qb', 'side');
  run(ws, ['--machine', '--push']);
  check('stop: another branch than main is remembered', stop(ws)?.why === 'branch', why());
  g(ws, 'checkout', '-q', 'main');

  const guard = path.join(remote, 'hooks', 'pre-receive');
  put(guard, '#!/bin/sh\nexit 1\n');
  fs.chmodSync(guard, 0o755);
  run(ws, ['--machine', '--push']);
  check('stop: a refusal by a rule of the server is remembered', stop(ws)?.why === 'server', why());
  fs.rmSync(guard);
  run(ws, ['--machine', '--push']);
  check('stop: and forgotten after the next good push', !fs.existsSync(stopFile(ws)), why());

  g(ws, 'remote', 'set-url', '--push', 'origin', path.join(remote, 'gone'));
  put(path.join(ws, 'content/tasks/T-0001-first.md'), 'no rights\n');
  const away = run(ws, ['--machine', '--push']);
  check('stop: a push that could not be sent is no stop on purpose', /push failed/.test(away.out) && stop(ws) && stop(ws).why === undefined, away.out + why());

  fs.symlinkSync(remote, path.join(ws, 'content', 'elsewhere'), process.platform === 'win32' ? 'junction' : 'dir');
  run(ws, ['--machine', '--push']);
  check('stop: a link among the content is remembered', stop(ws)?.why === 'link', why());
}

// 16. Why a push failed: one word, found by Git's own, and nothing else of what it said. The login is made up here.
const LOGIN = ['mia', 'pa55' + 'phrase'].join(':');
{
  const url = `https://${LOGIN}@git.example.com/mia/notes.git/`, refused = '!\tabc:refs/heads/main\t[remote rejected] ';
  const fails = [
    ['fetch', 'network', `fatal: unable to access '${url}': Could not resolve host: git.example.com`],
    ['fetch', 'network', `fatal: unable to access '${url}': Failed to connect to git.example.com port 443 after 21 ms: Could not connect to server`],
    ['push', 'network', `fatal: unable to access '${url}': Recv failure: Connection reset by peer`],
    ['fetch', 'network', 'ssh: connect to host git.example.com port 22: Connection timed out\r\nfatal: Could not read from remote repository.'],
    ['fetch', 'sign-in', `fatal: Authentication failed for '${url}'`],
    ['fetch', 'sign-in', `fatal: could not read Password for '${url}': terminal prompts disabled`],
    ['fetch', 'sign-in', 'git' + '@git.example.com: Permission denied (publickey).\r\nfatal: Could not read from remote repository.'],
    ['push', 'rights', `remote: Permission to mia/notes.git denied to ${LOGIN}.\nfatal: unable to access '${url}': The requested URL returned error: 403`],
    ['push', 'rights', 'ERROR: Permission to mia/notes.git denied to ben.\nfatal: Could not read from remote repository.'],
    ['push', 'rights', "remote: error: cannot lock ref 'refs/heads/main': Unable to create '/srv/notes.git/refs/heads/main.lock': Permission denied        ", `${refused}(failed to update refs)`],
    ['fetch', 'rights', `remote: Write access to repository not granted.\nfatal: unable to access '${url}': The requested URL returned error: 403`],
    ['push', 'rights', 'ERROR: The key you are authenticating with has been marked as read only.\nfatal: Could not read from remote repository.'],
    ['push', 'rights', 'remote: error: insufficient permission for adding an object to repository database ./objects', `${refused}(unpacker error)`],
    ['push', 'other', `remote: GitLab is in maintenance mode.\nfatal: unable to access '${url}': The requested URL returned error: 403`],
    ['fetch', 'other', `fatal: unable to access '${url}': The requested URL returned error: 403`],
    ['push', 'other', `remote: The repository is temporarily read-only. Please try again later.\nfatal: unable to access '${url}': The requested URL returned error: 403`],
    ['push', 'other', `remote: You can't push code to a read-only GitLab instance.\nfatal: unable to access '${url}': The requested URL returned error: 403`],
    ['push', 'rights', `remote: Permission to mia/maintenance.git denied to mia.\nfatal: unable to access '${url}': The requested URL returned error: 403`],
    ['push', 'other', `fatal: unable to access '${url}': The requested URL returned error: 503`],
    ['push', 'other', 'error: remote unpack failed: unable to create temporary object directory', `${refused}(unpacker error)`], // also a full disk
    ['fetch', 'other', `fatal: repository '${url}' not found`],
    ['fetch', 'other', `Schwerwiegender Fehler: ${url}`],
    ['push', 'newer', '', '!\tabc:refs/heads/main\t[rejected] (fetch first)'],
  ];
  for (const [step, why, stderr, stdout = ''] of fails) {
    const r = { status: 128, stdout, stderr }, note = failureNote(step, r);
    check(`failure: ${why} for ${stderr.replaceAll(LOGIN, '...').slice(0, 60)}`, whyFailed(step, r) === why, whyFailed(step, r));
    check('failure: the note for the log has nothing of what Git said', !/mia|pa55|example|notes|srv/.test(note), note);
  }
  const late = { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } };
  check('failure: no answer at all is the network, a push that takes too long is not', whyFailed('fetch', late) === 'network' && whyFailed('push', late) === 'other');
  check('failure: the number of an answer that is not known is in the log', / code 128, HTTP 503$/.test(failureNote('push', { status: 128, stderr: fails.find(([, , said]) => said.endsWith('503'))[2] })));
}

// 17. A push that failed is remembered for the same notice: what somebody has to repair at once, what can pass only when it lasts.
{
  const { ws, remote } = setup();
  const why = () => JSON.stringify(stop(ws)), file = 'content/tasks/T-0001-first.md';
  const quiet = () => Boolean(stop(ws)) && stop(ws).why === undefined;
  const private_ = (r) => !/mia|pa55|127\.0\.0\.1|fatal/.test(r.out + (fs.existsSync(stopFile(ws)) ? fs.readFileSync(stopFile(ws), 'utf8') : ''));
  const earlier = (hours) => put(stopFile(ws), JSON.stringify({ ...stop(ws), since: new Date(Date.now() - hours * 3_600_000).toISOString() }));
  const nobody = `git://${LOGIN}@127.0.0.1:1/notes.git`;
  g(ws, 'remote', 'set-url', 'origin', nobody);
  run(ws, ['--machine', '--push']);
  check('failed: with nothing to send, nothing is remembered', !fs.existsSync(stopFile(ws)), why());
  put(path.join(ws, file), 'one\n');
  const first = run(ws, ['--machine', '--push']);
  check('failed: one failure of the network gives no reason to show, only its time', first.status === 0 && stop(ws)?.since === stop(ws)?.at && quiet() && /no connection to the remote/.test(first.out), first.out + why());
  check('failed: no login and no word of Git in the output or the record', private_(first), first.out + why());
  const since = stop(ws)?.since;
  run(ws, ['--machine', '--push']);
  check('failed: another one soon after keeps the first time and stays quiet', stop(ws)?.since === since && quiet(), why());
  earlier(4);
  const lasting = run(ws, ['--machine', '--push']);
  check('failed: one that lasts is shown', stop(ws)?.why === 'network' && private_(lasting), lasting.out + why());

  g(ws, 'remote', 'set-url', 'origin', remote);
  run(ws, ['--machine', '--push']);
  check('failed: the next good push forgets it', !fs.existsSync(stopFile(ws)) && g(remote, 'rev-parse', 'main') === g(ws, 'rev-parse', 'HEAD'), why());

  put(path.join(ws, file), 'two\n');
  g(ws, 'remote', 'set-url', 'origin', nobody);
  run(ws, ['--machine', '--push']);
  put(stopFile(ws), JSON.stringify({ ...stop(ws), at: new Date(Date.now() - 5 * 3_600_000).toISOString(), since: new Date(Date.now() - 6 * 3_600_000).toISOString() }));
  g(ws, 'remote', 'set-url', 'origin', remote);
  g(ws, 'push', '-q', 'origin', 'main');
  put(path.join(ws, file), 'three\n');
  g(ws, 'remote', 'set-url', 'origin', nobody);
  run(ws, ['--machine', '--push']);
  check('failed: after a good push by hand the count begins again', stop(ws)?.why === undefined && Date.now() - Date.parse(stop(ws)?.since) < 60_000, why());
  for (const damaged of ['{broken', 'null', '[]', '{"at":"soon","since":7}', JSON.stringify({ at: new Date().toISOString(), since: '2999-01-01T00:00:00Z' })]) {
    put(stopFile(ws), damaged);
    const r = run(ws, ['--machine', '--push']);
    check(`failed: a damaged record (${damaged.slice(0, 12)}) is no obstacle and no alarm`, r.status === 0 && stop(ws)?.since === stop(ws)?.at && quiet(), r.out + why());
  }

  // A push that goes to another address than the fetch can meet something newer every time.
  const other = path.join(path.dirname(remote), 'other.git');
  fs.rmSync(stopFile(ws), { force: true });
  g(ws, 'remote', 'set-url', 'origin', remote);
  g(path.dirname(remote), 'clone', '-q', '--bare', remote, other);
  g(other, 'update-ref', 'refs/heads/main', g(other, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit-tree', '-p', 'main', '-m', 'newer', 'main^{tree}'));
  g(ws, 'remote', 'set-url', '--push', 'origin', other);
  const once = run(ws, ['--machine', '--push']);
  check('failed: something newer at the remote once is quiet', /has something newer/.test(once.out) && quiet(), once.out + why());
  earlier(4);
  run(ws, ['--machine', '--push']);
  check('failed: ... and is shown when it lasts', stop(ws)?.why === 'other', why());

  // The remote answers a push with a status of its own.
  let status = 403;
  const server = http.createServer((_, res) => { res.writeHead(status, status === 401 ? { 'WWW-Authenticate': 'Basic realm="x"' } : {}); res.end(); });
  await new Promise((go) => server.listen(0, '127.0.0.1', go));
  g(ws, 'remote', 'set-url', 'origin', remote);
  g(ws, 'remote', 'set-url', '--push', 'origin', `http://${LOGIN}@127.0.0.1:${server.address().port}/notes.git`);
  const push = () => runAsync(ws, ['--machine', '--push'], { NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', LANG: 'de_DE.UTF-8', LANGUAGE: 'de' });
  const rights = await push();
  check('failed: no right to write is shown at the first failure', stop(ws)?.why === 'rights' && private_(rights) && /no right to write/.test(rights.out), rights.out + why());
  status = 503;
  await push();
  check('failed: what can pass does not take its place', stop(ws)?.why === 'rights', why());
  status = 401;
  const signIn = await push();
  check('failed: a refused sign-in is shown at the first failure', stop(ws)?.why === 'sign-in' && private_(signIn), signIn.out + why());

  // One notice: a stop on purpose first, until a run has looked at what it was about.
  const held = (files) => put(stopFile(ws), JSON.stringify({ at: new Date().toISOString(), why: 'key', files, more: 0, selection: ['content', 'profiles'] }));
  held([file]);
  g(ws, 'remote', 'set-url', 'origin', nobody);
  run(ws, ['--machine', '--push']);
  check('failed: a stop on purpose stays when the network fails', stop(ws)?.why === 'key', why());
  g(ws, 'remote', 'set-url', 'origin', remote);
  put(path.join(ws, 'content/tasks/T-0002-other.md'), 'other\n');
  await runAsync(ws, ['--paths', 'content/tasks', '--push'], { NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' });
  check('failed: ... and when a run over other files is refused', stop(ws)?.why === 'key', why());
  status = 503;
  await push();
  check('failed: a stop on purpose stays when the push fails for what can pass', stop(ws)?.why === 'key', why());
  status = 401;
  g(ws, 'remote', 'set-url', 'origin', `http://127.0.0.1:${server.address().port}/notes.git`);
  await push();
  check('failed: a stop on purpose stays when the fetch is refused, as nothing was looked at', stop(ws)?.why === 'key', why());
  g(ws, 'remote', 'set-url', 'origin', remote);
  await push();
  check('failed: once the key is gone and the remote refuses, that is said', stop(ws)?.why === 'sign-in', why());
  put(path.join(ws, 'content/tasks/leaky.md'), `token: ${'gh' + 'p_' + 'A1b2C3d4'.repeat(5)}\n`);
  await push();
  check('failed: a stop on purpose takes the place of a failure', stop(ws)?.why === 'key', why());
  await new Promise((go) => server.close(go));
}

// 18. The reason is found by Git's own words, so fetch and push run in the C locale, also where no translation is installed to show it.
{
  const { ws } = setup();
  const seen = (name) => path.join(ws, '.dodd', name).replaceAll('\\', '/');
  const read = (name) => (fs.existsSync(seen(name)) ? fs.readFileSync(seen(name), 'utf8').trim() : 'not run');
  put(path.join(ws, 'content/tasks/T-0001-first.md'), 'locale\n');
  put(path.join(ws, '.git/hooks/pre-push'), `#!/bin/sh\necho "$LC_ALL" > '${seen('lc-push')}'\n`);
  fs.chmodSync(path.join(ws, '.git/hooks/pre-push'), 0o755);
  run(ws, ['--machine', '--push'], { LC_ALL: '' });
  check('failed: the push runs in the C locale', read('lc-push') === 'C', read('lc-push'));
  g(ws, 'remote', 'set-url', 'origin', 'ssh://git.invalid/notes.git');
  run(ws, ['--machine', '--push'], { LC_ALL: '', GIT_SSH_VARIANT: 'ssh', GIT_SSH_COMMAND: `echo "$LC_ALL" > '${seen('lc-fetch')}'; false` });
  check('failed: the fetch runs in the C locale', read('lc-fetch') === 'C', read('lc-fetch'));
}

// 19. A push made by hand is told from one before the record by its place in Git's log, which has only whole seconds, and not by the
// clock. The dates of the pushes are given here.
{
  const { ws, remote } = setup();
  const why = () => JSON.stringify(stop(ws)), file = 'content/tasks/T-0001-first.md';
  const second = (ms = Date.now()) => Math.floor(ms / 1000);
  const hand = (time) => {
    const r = spawnSync('git', ['push', '-q', 'origin', 'main'], { cwd: ws, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: `@${time} +0000` } });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  const edit = (text) => put(path.join(ws, file), `${text}\n`);
  const fail = () => {
    g(ws, 'remote', 'set-url', 'origin', 'git://127.0.0.1:1/notes.git');
    const r = run(ws, ['--machine', '--push']);
    g(ws, 'remote', 'set-url', 'origin', remote);
    if (r.status !== 0) throw new Error(r.out);
  };
  // A failure that lasts is shown, so the next one shows whether the first still counts.
  const lasts = () => put(stopFile(ws), JSON.stringify({ ...stop(ws), since: new Date(Date.now() - 4 * 3_600_000).toISOString() }));
  const counts = () => stop(ws)?.why === 'network';
  const anew = () => Boolean(stop(ws)) && stop(ws).why === undefined;

  edit('one'); fail(); fail(); lasts();
  hand(second(Date.parse(stop(ws).at)));
  edit('two'); fail();
  check('order: two failures, then a push by hand in the same second: the count begins again', anew(), why());

  edit('three'); hand(second()); edit('four'); fail(); lasts(); fail();
  check('order: a push by hand, then a failure in the same second: the failure counts', counts(), why());

  hand(second() - 86_400);
  edit('five'); fail();
  check('order: a push by hand after the clock was set back is still after the failure', anew(), why());

  edit('six'); hand(second() + 86_400); edit('seven'); fail(); lasts(); fail();
  check('order: a push from before the clock was set back is still before the failure', counts(), why());

  // A record of an older version has no such place: the times decide, as before.
  const older = (at) => put(stopFile(ws), JSON.stringify({ at: new Date(at).toISOString(), since: new Date(at - 4 * 3_600_000).toISOString(), why: 'network', files: [], more: 0, selection: [] }));
  edit('eight'); older(Date.now() - 60_000); hand(second()); edit('nine'); fail();
  check('order: a record without a place, and a push after its time: the count begins again', anew(), why());
  older(Date.now() + 2_000); fail();
  check('order: a record without a place, and no push after its time: the failure counts', counts(), why());
  lasts(); put(stopFile(ws), JSON.stringify({ ...stop(ws), seen: 'gone from the log', at: new Date(Date.now() - 60_000).toISOString() }));
  edit('ten'); hand(second()); edit('eleven'); fail();
  check('order: a place that the log no longer has: the times decide', anew(), why());

  edit('twelve');
  g(ws, 'remote', 'set-url', 'origin', 'git://127.0.0.1:1/notes.git');
  const both = await Promise.all([0, 1].map(() => runAsync(ws, ['--machine', '--push'])));
  g(ws, 'remote', 'set-url', 'origin', remote);
  check('order: two runs at the same time leave one whole record', both.every((r) => r.status === 0) && typeof stop(ws)?.since === 'string', both.map((r) => r.out).join('') + why());
  lasts(); hand(second(Date.parse(stop(ws).at))); edit('thirteen'); fail();
  check('order: ... and a push by hand after them is seen', anew(), why());

  // With log.showSignature Git writes a line above each signed commit, here the same one for all. No key is needed for that.
  g(ws, 'config', 'log.showSignature', 'true');
  const signed = (subject) => {
    const who = 't <t@example.org> 1 +0000';
    const commit = `tree ${g(ws, 'rev-parse', 'HEAD^{tree}')}\nparent ${g(ws, 'rev-parse', 'HEAD')}\nauthor ${who}\ncommitter ${who}\n`
      + `gpgsig -----BEGIN SSH SIGNATURE-----\n c2ln\n -----END SSH SIGNATURE-----\n\n${subject}\n`;
    const made = spawnSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: ws, encoding: 'utf8', input: commit });
    if (made.status !== 0) throw new Error(made.stderr);
    g(ws, 'update-ref', 'refs/heads/main', made.stdout.trim());
  };
  signed('Signed'); hand(second()); edit('fourteen'); fail(); lasts(); fail();
  signed('Signed again'); hand(second()); edit('fifteen'); fail();
  check('order: signed commits with log.showSignature: a push by hand is seen', anew(), why());
}
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`commit-content selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
