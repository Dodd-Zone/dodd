#!/usr/bin/env node
// Self-test for reading git's answers whole (lib/git-status.mjs): an answer over 1 MB is read to its end, and an answer
// that could not be read is never taken for an empty one. The functions of lib/releases.mjs, the release-check job, and
// whole upgrades of a made-up single checkout: a large CHANGELOG.md goes through; more changes than 1 MB of `git status`,
// and a `git status` that fails, is stopped or never ends its list, are refused with every change still there.
// Disposable folders under the OS temp folder, local bare repos as origins, an ephemeral port.
//
//   node ops/scripts/git-answers.selftest.mjs

import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from './lib/free-port.mjs';
import { keepChanges, keepCommits, undoHalfway } from './lib/way-back.mjs';
import { changelogBetween, fetchReleaseBranch, releaseTagState, repoState, unreleasedChanges, upgradeNotesBetween, upgradeProblems } from './lib/releases.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MB = 1024 * 1024;
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed += 1;
  else failed += 1;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `  (${String(detail).slice(0, 900)})` : ''}`);
};
/** What fn returns, or the message it throws with. */
const said = (fn) => { try { return fn(); } catch (e) { return `threw: ${e.message}`; } };
for (const k of Object.keys(process.env)) if (k.startsWith('DODD_')) delete process.env[k];

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-git-answers-')));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * MB }).trim();
const put = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 'test'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false'], ['core.longpaths', 'true'], ['gc.auto', '0']]) git(dir, 'config', k, v);
}
function release(dir, version, edits = {}) {
  for (const [f, t] of Object.entries(edits)) put(dir, f, t);
  put(dir, 'package.json', JSON.stringify({ name: path.basename(dir), version }));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `Release ${version}`);
  git(dir, 'tag', `v${version}`);
}
/** A changelog of more than 1 MB: the new release on top, and one old release with a very long text. */
const longLog = (version, text) => `# Changelog\n\n## ${version} (2026-02-01)\n\n- ${text}\n\n### Upgrade notes\n\n- Do this by hand.\n\n## 1.0.0 (2026-01-01)\n\n${'- An old line of the changelog.\n'.repeat(40_000)}`;
/** Take the stored object of a file at a revision away, as a damaged disk does: git knows the file and can't read it. */
function damage(dir, spec) {
  const id = git(dir, 'rev-parse', spec);
  const file = path.join(git(dir, 'rev-parse', '--absolute-git-dir'), 'objects', id.slice(0, 2), id.slice(2));
  fs.chmodSync(file, 0o666);
  const bytes = fs.readFileSync(file);
  fs.rmSync(file);
  return () => fs.writeFileSync(file, bytes);
}

// A `git` first on the PATH that gives a wrong answer to the command GIT_TEST_FOR and passes every other on.
// GIT_TEST_HOW: fails, stopped, endless (over the limit of 64 MB); GIT_TEST_ONCE: a file that is there once it did;
// GIT_TEST_IN: only in the folder of this name.
// Windows starts no script by this name, so what uses it is left out there.
const posix = process.platform !== 'win32';
const bin = path.join(TMP, 'bin');
const realGit = posix ? execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim() : 'git';
put(bin, 'git', `#!/bin/sh
hit=
for a in "$@"; do [ "$a" = "$GIT_TEST_FOR" ] && hit=1; done
[ -z "$GIT_TEST_IN" ] || case "$PWD" in */"$GIT_TEST_IN") ;; *) hit= ;; esac
if [ -n "$hit" ] && { [ -z "$GIT_TEST_ONCE" ] || [ ! -e "$GIT_TEST_ONCE" ]; }; then
  [ -n "$GIT_TEST_ONCE" ] && : > "$GIT_TEST_ONCE"
  case "$GIT_TEST_HOW" in
    fails) echo "fatal: made-up failure" >&2; exit 128 ;;
    stopped) kill -9 $$ ;;
    endless) exec '${process.execPath}' -e "const b = Buffer.alloc(1 << 20, ' M some/changed/file.txt\\\\n'); let n = 0; const w = () => { while (n++ < 66) if (!process.stdout.write(b)) return void process.stdout.once('drain', w); }; process.stdout.on('error', () => process.exit(1)); w();" ;;
  esac
fi
exec '${realGit}' "$@"
`);
fs.chmodSync(path.join(bin, 'git'), 0o755);
const wrongGit = (command, how, once) => ({ PATH: `${bin}${path.delimiter}${process.env.PATH}`, GIT_TEST_FOR: command, GIT_TEST_HOW: how, ...(once && { GIT_TEST_ONCE: once }) });
/** fn with that git in this process. */
function withGit(vars, fn) {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return fn(); } finally { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
const WRONG = [['fails', /made-up failure/], ['stopped', /git was stopped \(SIGKILL\)/], ['endless', /git wrote more than 64 MB/]];

const outward = [];
try {
  // ---------- the functions ----------
  const pack = path.join(TMP, 'pack');
  initRepo(pack);
  release(pack, '1.0.0', { 'a.txt': 'a\n' });
  release(pack, '1.1.0', { 'CHANGELOG.md': longLog('1.1.0', 'A new thing.') });
  release(pack, '1.2.0', { 'changelog/1.2.0.md': '# 1.2.0\n\n## Upgrade steps\n\n- **After:** restart.\n', 'CHANGELOG.md': '# Changelog\n\n## 1.2.0 (2026-03-01)\n\n- Short.\n' });

  check('changelogBetween reads a CHANGELOG.md over 1 MB', said(() => changelogBetween(pack, '1.0.0', '1.1.0').map((s) => s.version).join()) === '1.1.0');
  check('upgradeNotesBetween finds the steps in it', said(() => upgradeNotesBetween(pack, '1.0.0', '1.1.0', { name: 'p' }).map((n) => n.label).join()) === 'p 1.1.0');
  check('a release without a CHANGELOG.md has no sections, and that is no fault', said(() => changelogBetween(pack, '0.9.0', '1.0.0').length) === 0);
  let mend = damage(pack, 'v1.1.0:CHANGELOG.md');
  const noLog = said(() => changelogBetween(pack, '1.0.0', '1.1.0'));
  check('a CHANGELOG.md that git can\'t read is said, not "no sections"', /^threw: CHANGELOG\.md at v1\.1\.0 can't be read: /.test(noLog), JSON.stringify(noLog));
  mend();
  mend = damage(pack, 'v1.2.0:changelog/1.2.0.md');
  const noSteps = said(() => upgradeNotesBetween(pack, '1.1.0', '1.2.0'));
  check('nor is a changelog/<version>.md that git can\'t read "no steps"', /^threw: changelog\/1\.2\.0\.md at v1\.2\.0 can't be read: /.test(noSteps), JSON.stringify(noSteps));
  mend();

  const REF = 'refs/dodd/release-check/stage';
  git(pack, 'switch', '-q', '-c', 'stage');
  for (let i = 1; i <= 3; i += 1) git(pack, 'commit', '-q', '--allow-empty', '-F', (put(TMP, 'message', `Change ${i}\n\n${'A long line of a commit message.\n'.repeat(15_000)}`), path.join(TMP, 'message')));
  git(pack, 'update-ref', REF, 'stage');
  git(pack, 'switch', '-q', 'main');
  const waiting = () => unreleasedChanges(pack, { ref: REF, branch: 'stage', latest: '1.2.0' });
  check('unreleasedChanges reads a log over 1 MB', said(() => waiting().count) === 3, said(() => waiting().count));
  mend = damage(pack, `${REF}~1`);
  const noChanges = said(waiting);
  check('a log that git can\'t read is said, not "nothing new"', /^threw: its changes can't be read: /.test(noChanges), JSON.stringify(noChanges));
  mend();

  check('a clean checkout has no changes', repoState(pack).dirty?.length === 0 && !repoState(pack).dirtyUnread && !upgradeProblems(repoState(pack), '1.2.0').length);
  const index = path.join(pack, '.git', 'index');
  const goodIndex = fs.readFileSync(index);
  fs.writeFileSync(index, 'no index');
  let state = repoState(pack);
  check('changes that git can\'t list are null with the reason, and block an upgrade', state.dirty === null && /index/.test(state.dirtyUnread ?? '') && upgradeProblems(state, '1.2.0').some((p) => /has uncommitted changes is not known: git status failed/.test(p)), JSON.stringify([state.dirty, state.dirtyUnread]));
  fs.writeFileSync(index, goodIndex);
  // Entries of the index without a file: git status lists each one, and nothing has to be written.
  const blob = git(pack, 'rev-parse', 'HEAD:a.txt');
  execFileSync('git', ['update-index', '--index-info'], { cwd: pack, input: Array.from({ length: 6000 }, (_, i) => `100644 ${blob}\t${'n'.repeat(200)}/${i}.txt\n`).join('') });
  check('(setup) git status answers with more than 1 MB', git(pack, 'status', '--porcelain').length > MB);
  state = repoState(pack);
  const [problem = ''] = upgradeProblems(state, '1.2.0');
  check('repoState reads a git status over 1 MB', state.dirty?.length === 6000, `${state.dirty?.length} ${state.dirtyUnread}`);
  check('and the upgrade is refused with a short list', /uncommitted changes in /.test(problem) && problem.endsWith('\nand 5980 more') && problem.split('\n').length === 22, problem.slice(-200));
  fs.writeFileSync(index, goodIndex);
  if (posix) {
    for (const [how, why] of WRONG) {
      const s = withGit(wrongGit('status', how), () => repoState(pack));
      check(`git status goes wrong (${how}): not known, and why`, s.dirty === null && why.test(s.dirtyUnread ?? ''), JSON.stringify([s.dirty?.length, s.dirtyUnread]));
    }
    check('release tags that git can\'t list are unread, not "none"', withGit(wrongGit('for-each-ref', 'fails'), () => releaseTagState(pack)).unread === true);
    check('nor when it can\'t say which of them are on main', withGit(wrongGit('--merged', 'fails'), () => releaseTagState(pack)).unread === true);
    const neither = withGit(wrongGit('v1.0.0', 'fails'), () => said(() => changelogBetween(pack, '0.9.0', '1.0.0')));
    check('a file is missing only when git lists the release without it', /^threw: CHANGELOG\.md at v1\.0\.0 can't be read: /.test(neither), JSON.stringify(neither));
    const noVersion = withGit(wrongGit(`${git(pack, 'rev-parse', REF)}:package.json`, 'fails'), () => said(waiting));
    check('a package.json of the branch that git can\'t read is said, not "no release prepared"', /^threw: package\.json at [0-9a-f]+ can't be read: /.test(noVersion), JSON.stringify(noVersion));
  }

  // ---------- the way back, its functions ----------
  const wb = path.join(TMP, 'way-back');
  initRepo(wb);
  git(wb, 'config', 'diff.autoRefreshIndex', 'false'); // with it git diff names every file of a fresh index
  release(wb, '1.0.0', { 'gone.txt': 'old\n', 'swap': 'a file\n', 'turn/x.txt': 'x\n', 'dir/a.txt': 'a\n', 'same.txt': 'same\n', 'text.txt': 'old\n' });
  for (const f of ['gone.txt', 'swap', 'turn']) fs.rmSync(path.join(wb, f), { recursive: true });
  release(wb, '1.1.0', { 'swap/in.txt': 'in\n', 'turn': 'a file\n', 'text.txt': 'new\n', 'new.txt': 'new\n' });
  const [r0, r1] = ['v1.0.0', 'v1.1.0'].map((t) => git(wb, 'rev-parse', `${t}^{commit}`));
  const keepIn = path.join(TMP, 'kept', 'core');
  const saved = (dir, f) => { try { return fs.readFileSync(path.join(dir ?? '', f), 'utf8'); } catch { return null; } };
  const fresh = () => { git(wb, 'reset', '-q', '--hard', r1); git(wb, 'clean', '-q', '-ffdx'); fs.rmSync(path.join(TMP, 'kept'), { recursive: true, force: true }); };
  const keep = () => said(() => keepChanges(wb, r1, r0, keepIn));
  let k = keep();
  check('nothing of the release itself is copied, a folder where a file was neither', k.files?.length === 0 && !fs.existsSync(keepIn), JSON.stringify(k));
  put(wb, 'gone.txt', 'mine\n');
  put(wb, 'swap/own.txt', 'mine\n');
  put(wb, 'swap/in.txt', 'mine\n');
  put(wb, 'staged.txt', 'mine\n');
  git(wb, 'add', 'staged.txt');
  put(wb, 'meant.txt', 'mine\n');
  git(wb, 'add', '-N', 'meant.txt');
  initRepo(path.join(wb, 'repo'));
  release(path.join(wb, 'repo'), '1.0.0');
  git(wb, 'add', 'repo'); // a reset leaves this folder
  k = keep();
  check('untracked files where the old release has one, staged ones, and a changed file that only the new release has are copied', k.files?.join() === 'gone.txt,meant.txt,staged.txt,swap/in.txt,swap/own.txt' && k.files.every((f) => saved(k.kept, f) === 'mine\n'), JSON.stringify(k));
  if (posix) check('and nobody else may open the copy', fs.existsSync(keepIn) && (fs.statSync(keepIn).mode & 0o777) === 0o700);
  fresh();
  fs.rmSync(path.join(wb, 'dir'), { recursive: true });
  put(wb, 'dir', 'mine\n');
  k = keep();
  check('a file of one\'s own in place of a folder is copied', k.files?.join() === 'dir' && saved(k.kept, 'dir') === 'mine\n', JSON.stringify(k));
  fresh();
  put(wb, 'text.txt', 'mine\n');
  keep();
  put(wb, 'text.txt', 'old\n'); // as a reset that was stopped halfway leaves it
  k = keep();
  check('a second way back leaves the first copy alone', k.files?.length === 0 && saved(keepIn, 'text.txt') === 'mine\n', JSON.stringify(k));
  put(wb, 'text.txt', 'mine again\n');
  k = keep();
  check('and copies a new change beside it', saved(k.kept, 'text.txt') === 'mine again\n' && saved(keepIn, 'text.txt') === 'mine\n', JSON.stringify(k));
  fresh();
  git(wb, 'commit', '-q', '--allow-empty', '-m', 'My own');
  const mineAt = git(wb, 'rev-parse', 'HEAD');
  const ref = keepCommits(wb, mineAt, r1, 'txn');
  check('a commit made during the update keeps a name', git(wb, 'rev-parse', ref) === mineAt && keepCommits(wb, r1, r1, 'none') === null);
  fresh();
  git(wb, 'reset', '-q', '--hard', r0);
  put(wb, 'new.txt', 'new\n');
  git(wb, 'update-index', '--skip-worktree', 'text.txt'); // as a sparse checkout does
  fs.rmSync(path.join(wb, 'text.txt'));
  const undone = said(() => undoHalfway(wb, r0, r1));
  check('a refused fast-forward wrote nothing: a new file stays, though the release has the same, and a sparse checkout stays sparse', undone === undefined && saved(wb, 'new.txt') === 'new\n' && saved(wb, 'text.txt') === null, undone);
  git(wb, 'update-index', '--no-skip-worktree', 'text.txt');
  git(wb, 'checkout', '-q', '--', 'text.txt');
  for (const f of ['swap', 'turn', 'text.txt']) fs.rmSync(path.join(wb, f), { recursive: true }); // text.txt: git had not written the new one yet
  put(wb, 'swap/in.txt', 'in\n');
  put(wb, 'turn', 'a file\n');
  undoHalfway(wb, r0, r1);
  check('a half-finished fast-forward goes back where a file became a folder, and the other way round', git(wb, 'status', '--porcelain') === '', git(wb, 'status', '--porcelain'));
  put(wb, 'text.txt', 'ne'); // cut by a full disk, both
  put(wb, 'new.txt', '');
  put(wb, 'swap2', 'mine\n');
  put(wb, 'same.txt', 'mine\n');
  undoHalfway(wb, r0, r1, path.join(TMP, 'kept', 'cut'));
  check('so do files that a full disk cut, and files of one\'s own stay', saved(wb, 'text.txt') === 'old\n' && saved(wb, 'new.txt') === null && saved(wb, 'swap2') === 'mine\n' && saved(wb, 'same.txt') === 'mine\n', git(wb, 'status', '--porcelain'));

  // Somebody shortened a file while the update was stopped: what is left is also the beginning of the new release's.
  put(wb, 'text.txt', 'ne');
  put(wb, 'new.txt', 'n');
  const shortened = said(() => undoHalfway(wb, r0, r1, keepIn));
  check('a file that holds only the beginning of the new one is copied before it goes back', shortened?.files?.join() === 'new.txt,text.txt' && saved(shortened.kept, 'text.txt') === 'ne' && saved(shortened.kept, 'new.txt') === 'n' && git(wb, 'status', '--porcelain') === 'M same.txt\n?? swap2', `${JSON.stringify(shortened)} ${git(wb, 'status', '--porcelain')}`);
  put(wb, 'text.txt', '');
  check('an empty one holds nothing to copy, and nothing is copied twice', said(() => undoHalfway(wb, r0, r1, keepIn)) === undefined && saved(wb, 'text.txt') === 'old\n' && !fs.existsSync(`${keepIn}-2`));

  // Git writes the files and the index first, and moves the branch last.
  const startOver = () => { git(wb, 'reset', '-q', '--hard', r0); git(wb, 'clean', '-q', '-ffdx'); };
  startOver();
  const branchLock = path.join(wb, '.git', 'refs', 'heads', 'main.lock');
  fs.writeFileSync(branchLock, '');
  const noBranch = said(() => git(wb, 'merge', '-q', '--ff-only', r1));
  put(wb, 'staged.txt', 'mine\n');
  put(wb, 'text.txt', 'mine\n');
  git(wb, 'add', 'staged.txt', 'text.txt');
  const backAgain = said(() => undoHalfway(wb, r0, r1)); // the lock file is still there
  check('a fast-forward that could not move the branch goes back, its index too, and what somebody staged stays', /main\.lock/.test(noBranch) && backAgain === undefined && git(wb, 'status', '--porcelain') === 'A  staged.txt\nM  text.txt', `${backAgain} ${git(wb, 'status', '--porcelain')}`);
  fs.rmSync(branchLock);
  startOver();
  git(wb, 'commit', '-q', '--allow-empty', '-m', 'The same files');
  const sameFiles = git(wb, 'rev-parse', 'HEAD');
  startOver();
  put(wb, 'staged.txt', 'mine\n');
  git(wb, 'add', 'staged.txt');
  const nothingToDo = said(() => undoHalfway(wb, r0, sameFiles));
  check('two releases with the same files: nothing to take back, and a staged file stays', nothingToDo === undefined && git(wb, 'status', '--porcelain') === 'A  staged.txt', nothingToDo);
  startOver();
  fs.rmSync(path.join(wb, 'swap'));
  fs.mkdirSync(path.join(wb, 'swap')); // git was stopped before it wrote swap/in.txt
  undoHalfway(wb, r0, r1);
  check('so does an old file where git had only made the folder of a new one', git(wb, 'status', '--porcelain') === '', git(wb, 'status', '--porcelain'));
  const [one, two] = ['one', 'two'].map((m) => { git(wb, 'reset', '-q', '--hard', r1); git(wb, 'commit', '-q', '--allow-empty', '-m', m); const c = git(wb, 'rev-parse', 'HEAD'); return { c, ref: keepCommits(wb, c, r1, 'twice') }; });
  check('a second way back leaves the commit of the first its name', one.ref !== two.ref && git(wb, 'rev-parse', one.ref) === one.c && git(wb, 'rev-parse', two.ref) === two.c, JSON.stringify([one, two]));

  // ---------- a whole upgrade of a single checkout ----------
  const org = path.join(TMP, 'org');
  const core = path.join(org, 'dodd-core');
  const ws = path.join(org, 'ws');
  const scripts = path.join(core, 'ops', 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  for (const f of ['upgrade.mjs', 'update.mjs', 'packs.mjs', 'adapter-action.mjs']) fs.copyFileSync(path.join(CORE, 'ops', 'scripts', f), path.join(scripts, f));
  fs.cpSync(path.join(CORE, 'ops', 'scripts', 'lib'), path.join(scripts, 'lib'), { recursive: true });
  fs.cpSync(path.join(CORE, 'packages', 'core-lib', 'src'), path.join(core, 'packages', 'core-lib', 'src'), { recursive: true });
  fs.copyFileSync(path.join(CORE, 'packages', 'core-lib', 'package.json'), path.join(core, 'packages', 'core-lib', 'package.json'));
  put(core, 'packages/job-config/package.json', '{}');
  put(core, 'modules/updates/jobs/release-check/check.mjs', fs.readFileSync(path.join(CORE, 'modules/updates/jobs/release-check/check.mjs')));
  put(core, 'apps/control-plane/stop-running.mjs', 'process.exit(0);\n');
  put(core, 'ops/scripts/doctor.mjs', "console.log('0 failed, 0 warning(s), 1 ok');\n");
  put(core, 'ops/scripts/migrate.mjs', 'process.exit(0);\n');
  put(core, '.gitignore', 'node_modules\n');
  // 5,000 files with long names: with all of them changed, git status answers with more than 1 MB.
  const notes = Array.from({ length: 5000 }, (_, i) => `notes/${'long-name-'.repeat(20)}${i}.txt`);
  for (const f of notes) put(core, f, 'as released\n');
  initRepo(core);
  release(core, '1.0.0', { 'CHANGELOG.md': '# Changelog\n\n## 1.0.0 (2026-01-01)\n' });
  for (const pkg of ['job-config', 'core-lib']) {
    const link = path.join(core, 'packages', pkg, 'node_modules');
    fs.symlinkSync(path.join(CORE, 'packages', pkg, 'node_modules'), link, posix ? 'dir' : 'junction');
    outward.push(link);
  }
  const origin = path.join(TMP, 'origin.git');
  git(TMP, 'init', '-q', '--bare', '-b', 'main', origin);
  git(core, 'remote', 'add', 'origin', origin);
  git(core, 'push', '-q', 'origin', 'main');
  git(core, 'branch', '-q', 'next');
  const publish = (version, edits) => { git(core, 'switch', '-q', 'next'); release(core, version, edits); git(core, 'push', '-q', 'origin', 'next:main', '--tags'); git(core, 'switch', '-q', 'main'); };
  put(ws, 'content/.keep', '');
  put(ws, 'dodd.config.yaml', 'moduleRoots: []\n');
  const port = String(await freePort());
  const run = (args, more = {}) => spawnSync(process.execPath, args, { cwd: core, encoding: 'utf8', env: { ...process.env, DODD_NO_BROWSER: '1', ...more }, maxBuffer: 64 * MB });
  const upgrade = (args, more) => run([path.join(scripts, 'upgrade.mjs'), '--ws', ws, '--port', port, ...args], more);
  const tail = (r) => `exit ${r.status ?? r.signal}: ${r.stderr.slice(-500)} ${r.stdout.slice(-300)}`;
  const head = () => git(core, 'rev-parse', 'HEAD');
  const transactions = () => { const d = path.join(ws, '.dodd', 'updates', 'txn'); return fs.existsSync(d) ? fs.readdirSync(d).length : 0; };

  publish('1.1.0', { 'CHANGELOG.md': longLog('1.1.0', 'The line of the new release.') });
  const large = upgrade(['--yes']);
  check('a whole upgrade with a CHANGELOG.md over 1 MB goes through and shows its text and steps',
    fs.statSync(path.join(core, 'CHANGELOG.md')).size > MB && large.status === 0 && head() === git(core, 'rev-parse', 'v1.1.0^{commit}') && /The line of the new release\./.test(large.stdout) && /### core 1\.1\.0\n\n- Do this by hand\./.test(large.stdout), tail(large));

  // The migration of the next release fails: an upgrade that did not see the changes would go back with git reset --hard.
  publish('1.2.0', { 'ops/scripts/migrate.mjs': 'process.exit(1);\n', 'CHANGELOG.md': '# Changelog\n\n## 1.2.0 (2026-03-01)\n\n- Short.\n' });
  const from = head();
  let before = transactions();
  const digest = (files) => { const h = createHash('sha256'); for (const f of files) h.update(f).update('\0').update(fs.readFileSync(path.join(core, f))).update('\0'); return h.digest('hex'); };
  const goBack = () => { git(core, 'reset', '-q', '--hard', from); fs.rmSync(path.join(ws, '.dodd', 'updates'), { recursive: true, force: true }); before = 0; };
  const refused = (r, why) => r.status === 2 && why.test(r.stderr) && head() === from && transactions() === before;
  const change = (files) => { for (const f of files) put(core, f, `my own text ${f.length} \u0576\r\nwithout an end`); return digest(files); };
  const all = change(notes);
  check('(setup) git status answers with more than 1 MB', git(core, 'status', '--porcelain').length > MB);
  const many = upgrade(['--yes']);
  check('a whole upgrade over more than 1 MB of git status is refused before anything moves', refused(many, /uncommitted changes in [^\n]+\n(?:[^\n]+\n){20}and 4980 more/), tail(many));
  check('and all 5,000 changed files are there, byte for byte', digest(notes) === all);
  const asked = upgrade(['--check', '--json']);
  check('--check --json names it in an answer that its readers can take', asked.stdout.length < MB / 8 && said(() => JSON.parse(asked.stdout).problems[0].code) === 'checkout', tail(asked));
  goBack();
  if (posix) {
    const few = notes.slice(0, 3);
    const mine = change(few);
    for (const [how, why] of WRONG) {
      const always = upgrade(['--yes'], wrongGit('status', how));
      check(`a whole upgrade where git status goes wrong (${how}) is refused, and the changes are there`, refused(always, new RegExp(`is not known: git status failed \\([^)]*${why.source.replace(/^.*?(made-up|SIGKILL|more than).*$/, '$1')}`)) && digest(few) === mine, tail(always));
      if (digest(few) !== mine) { goBack(); change(few); }
      const once = upgrade(['--yes'], wrongGit('status', how, path.join(TMP, `once-${how}`)));
      check(`the same when it goes wrong (${how}) only the first time`, refused(once, /is not known: git status failed/) && digest(few) === mine, tail(once));
      if (digest(few) !== mine) { goBack(); change(few); }
    }
    git(core, 'checkout', '-q', '--', 'notes');
    const noChangelog = upgrade(['--yes'], wrongGit('v1.2.0:CHANGELOG.md', 'endless'));
    check('a changelog that can\'t be read ends the upgrade with the reason, before anything moves', refused(noChangelog, /^upgrade: the changelog of core v1\.2\.0 could not be read, .*git wrote more than 64 MB/m), tail(noChangelog));
    const noTags = upgrade(['--check'], wrongGit('for-each-ref', 'fails'));
    check('release tags that can\'t be listed are said', noTags.status === 2 && /git could not list the release tags/.test(noTags.stderr), tail(noTags));
  }

  // ---------- the way there and the way back ----------
  publish('1.3.0', { 'docs/new.md': 'of the release\n', [notes[0]]: 'as released later\n' }); // its migration still fails
  git(core, 'checkout', '-q', '--', 'notes');
  before = transactions();
  const exclude = path.join(core, '.git', 'info', 'exclude');
  put(core, '.git/info/exclude', 'docs/new.md\n');
  put(core, 'docs/new.md', 'my own\n');
  check('(setup) git status does not name an ignored file', git(core, 'status', '--porcelain') === '');
  const inTheWay = upgrade(['--yes']);
  const own = path.join(core, 'docs', 'new.md');
  check('an ignored file where the new release has one stops the upgrade, is named, and is there', inTheWay.status === 2 && /docs\/new\.md/.test(inTheWay.stderr) && head() === from && fs.existsSync(own) && fs.readFileSync(own, 'utf8') === 'my own\n', tail(inTheWay));
  goBack();
  fs.rmSync(own, { force: true });
  fs.rmSync(exclude);

  const kept = (name) => { const d = path.join(ws, '.dodd', 'updates', 'kept'); const [id] = fs.existsSync(d) ? fs.readdirSync(d) : []; const f = id && path.join(d, id, 'core', name); return f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; };
  git(core, 'update-index', '--assume-unchanged', notes[1]);
  put(core, notes[1], 'my own\n');
  check('(setup) git status does not name a file marked as unchanged', git(core, 'status', '--porcelain') === '');
  const wayBack = upgrade(['--yes']);
  check('the way back copies a change that git status did not name into the workspace, and says where', wayBack.status === 2 && head() === from && kept(notes[1]) === 'my own\n' && /1 file\(s\) of core were changed since the update looked, copied to /.test(wayBack.stderr), tail(wayBack));
  git(core, 'update-index', '--no-assume-unchanged', notes[1]);
  goBack();
  const nothing = upgrade(['--yes']);
  check('a way back with nothing changed copies nothing', nothing.status === 2 && head() === from && git(core, 'status', '--porcelain') === '' && !fs.existsSync(path.join(ws, '.dodd', 'updates', 'kept')) && !/copied to/.test(nothing.stderr), tail(nothing));
  goBack();
  if (posix && process.getuid() !== 0) { // root may write everywhere
    fs.chmodSync(path.join(core, 'notes'), 0o555);
    const halfway = upgrade(['--yes']);
    fs.chmodSync(path.join(core, 'notes'), 0o755);
    check('a fast-forward that stops halfway leaves no file of the new release', halfway.status === 2 && /Permission denied/.test(halfway.stderr) && head() === from && git(core, 'status', '--porcelain') === '', `${git(core, 'status', '--porcelain')} ${tail(halfway)}`);
    goBack();
    git(core, 'clean', '-q', '-f', '-d', 'docs');
  }
  publish('1.4.0', { 'ops/scripts/migrate.mjs': `import { execFileSync } from 'node:child_process';\nexecFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'My own'], { cwd: ${JSON.stringify(core)} });\nprocess.exit(1);\n` });
  const committed = upgrade(['--yes']);
  const [, name] = /git keeps it as (refs\/dodd\/kept\/\S+) in /.exec(committed.stderr) ?? [];
  check('the last line names the ref of a commit made during the update', committed.status === 2 && head() === from && Boolean(name) && git(core, 'log', '-1', '--format=%s', name) === 'My own', tail(committed));
  goBack();
  upgrade(['--yes'], { DODD_UPGRADE_FAULT: 'rollback:migrations' }); // the way back stops at its start
  const [txn] = fs.readdirSync(path.join(ws, '.dodd', 'updates', 'txn'));
  put(path.join(ws, '.dodd', 'updates', 'kept', txn, 'core'), 'mine.txt', 'mine\n'); // as a try that stopped behind its copies
  const recovered = upgrade(['--recover', '--yes']);
  check('so does the last line of --recover', recovered.status === 0 && head() === from && /: rolled-back\. [^\n]*git keeps it as refs\/dodd\/kept\/\S+ in [^\n]*$/.test(recovered.stdout.trim()), tail(recovered));
  check('... and it names what an earlier try copied', new RegExp(`An earlier try to go back copied files of core to [^\\n]*${txn}[\\\\/]core\\.`).test(recovered.stdout.trim().split('\n').at(-1)), tail(recovered));
  goBack();

  put(pack, 'modules/m/dodd.module.yaml', 'name: m\n');
  put(ws, 'dodd.config.yaml', 'moduleRoots:\n  - ../../pack/modules\n');
  const notAsked = upgrade(['--to', '1.1.0']); // the core stays; the pack has no origin to ask
  check('a pack whose releases could not be read is never "Up to date"', notAsked.status === 0 && /is not known for pack pack \(/.test(notAsked.stdout) && !/Up to date/.test(notAsked.stdout), tail(notAsked));
  put(ws, 'dodd.config.yaml', 'moduleRoots: []\n');
  if (posix) {
    const why = upgrade(['--yes'], wrongGit('ls-tree', 'fails'));
    check('a step file that git can\'t look for: the reason is that, not "does not exist"', why.status === 2 && /can't be read: fatal: made-up failure/.test(why.stderr), tail(why));
  }

  // ---------- a pack that git can't read, while the core stays ----------
  if (posix) {
    const src = path.join(TMP, 'pack-src');
    initRepo(src);
    release(src, '1.0.0', { 'modules/thing/module.yaml': 'name: thing\n' });
    const packOrigin = path.join(TMP, 'pack-origin.git');
    git(TMP, 'init', '-q', '--bare', '-b', 'main', packOrigin);
    git(src, 'remote', 'add', 'origin', packOrigin);
    git(src, 'push', '-q', 'origin', 'main', '--tags');
    const thing = path.join(org, 'packages', 'thing');
    git(TMP, 'clone', '-q', packOrigin, thing);
    put(ws, 'dodd.config.yaml', 'moduleRoots:\n  - ../packages/thing/modules\n');
    const stay = ['--to', '1.1.0'];
    const onlyThing = (command) => ({ ...wrongGit(command, 'fails'), GIT_TEST_IN: 'thing' });
    const nothing = upgrade(['--check', ...stay]);
    check('(setup) nothing to install', nothing.status === 0 && /^Up to date\.$/m.test(nothing.stdout), tail(nothing));
    const unlisted = upgrade(['--check', ...stay], onlyThing('for-each-ref'));
    check('release tags of a pack that can\'t be listed are said, and never end in "Up to date"', /Pack thing: [^\n]*git could not list its release tags/.test(unlisted.stdout) && /is not known for pack thing \(/.test(unlisted.stdout) && !/Up to date/.test(unlisted.stdout), tail(unlisted));
    // The core has a newer release here, so the updater gets its plan from a stand-in for upgrade.mjs.
    const real = fs.readFileSync(path.join(scripts, 'upgrade.mjs'));
    put(core, 'ops/scripts/upgrade.mjs', "console.log(JSON.stringify({ core: { current: '1.1.0', target: null }, packs: [{ name: 'thing', current: '1.0.0', target: null, fetchError: 'git could not list its release tags' }], upToDate: true, blockers: [] }));\n");
    const idle = run([path.join(scripts, 'update.mjs'), '--ws', ws, '--port', port]);
    check('nor does dodd update say "Up to date" then', idle.status === 0 && /not known for pack thing \(git could not list its release tags\)/.test(idle.stdout) && !/Up to date/.test(idle.stdout), tail(idle));
    fs.writeFileSync(path.join(scripts, 'upgrade.mjs'), real);
    release(src, '1.1.0', { 'CHANGELOG.md': longLog('1.1.0', 'A line of the pack.') });
    git(src, 'push', '-q', 'origin', 'main', '--tags');
    const packHead = git(thing, 'rev-parse', 'HEAD');
    before = transactions();
    const shown = upgrade(['--check', ...stay]);
    check('the steps of a pack\'s CHANGELOG.md over 1 MB are named', shown.status === 0 && /Upgrade notes in: thing 1\.1\.0\./.test(shown.stdout), tail(shown));
    const lost = upgrade(['--yes', ...stay], onlyThing('v1.1.0:CHANGELOG.md'));
    check('a pack\'s changelog that can\'t be read ends the upgrade with the reason, before anything moves', refused(lost, /^upgrade: the changelog of pack thing v1\.1\.0 could not be read, .*made-up failure/m) && git(thing, 'rev-parse', 'HEAD') === packHead, tail(lost));
    put(ws, 'dodd.config.yaml', 'moduleRoots: []\n');
  }

  // ---------- the release-check job ----------
  git(core, 'switch', '-q', 'next');
  for (let i = 0; i < 3; i += 1) git(core, 'commit', '-q', '--allow-empty', '-F', path.join(TMP, 'message'));
  git(core, 'push', '-q', 'origin', 'next:stage');
  git(core, 'switch', '-q', 'main');
  check('(setup) the branch is fetched', fetchReleaseBranch(core).ok);
  const job = (more) => run([path.join(core, 'modules/updates/jobs/release-check/check.mjs')], { DODD_HOME: ws, ...more });
  const answer = () => JSON.parse(fs.readFileSync(path.join(ws, '.dodd', 'cache', 'updates', 'release-check.json'), 'utf8')).repos[0];
  const seen = job();
  check('release-check counts the changes of a log over 1 MB', seen.status === 0 && /3 change\(s\) on stage/.test(seen.stdout) && answer().unreleased?.count === 3, tail(seen));
  if (posix) {
    const unseen = job(wrongGit('log', 'endless'));
    check('release-check says that it couldn\'t read them, and why, never "nothing new"', /stage was fetched, but its changes can't be read: git wrote more than 64 MB/.test(unseen.stdout) && !/nothing new/.test(unseen.stdout) && answer().unreleased === null && /can't be read/.test(answer().unreleasedError ?? ''), tail(unseen));
    const blind = job(wrongGit('for-each-ref', 'fails'));
    check('nor "up to date" when the release tags can\'t be listed', /git could not list its release tags/.test(blind.stdout) && !/up to date/.test(blind.stdout), tail(blind));
  }

  // ---------- the updater reads the upgrade's answer ----------
  put(core, 'ops/scripts/upgrade.mjs', "process.stdout.write(' '.repeat(2 << 20) + JSON.stringify({ core: { current: '1.1.0', target: null }, packs: [], upToDate: true, blockers: [] }));\n");
  const updater = run([path.join(scripts, 'update.mjs'), '--check', '--ws', ws, '--port', port]);
  check('update.mjs reads an answer of upgrade.mjs over 1 MB', said(() => JSON.parse(updater.stdout).plan.core.current) === '1.1.0', tail(updater));
  put(core, 'ops/scripts/upgrade.mjs', `console.log(JSON.stringify({ core: { current: '1.1.0', target: null }, packs: [{ name: 'p', dir: ${JSON.stringify(pack)}, target: null, fetchError: 'made-up reason' }], upToDate: true, blockers: [] }));\n`);
  const nothingNew = run([path.join(scripts, 'update.mjs'), '--ws', ws, '--port', port]);
  check('nor does update.mjs say so', nothingNew.status === 0 && /is not known for pack p \(made-up reason\)/.test(nothingNew.stdout) && !/Up to date/.test(nothingNew.stdout), tail(nothingNew));
} finally {
  for (const link of outward) { try { fs.unlinkSync(link); } catch { /* not made */ } }
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`git-answers selftest: ${passed}/${passed + failed} passed (${process.platform}/${process.arch})`);
process.exit(failed ? 1 : 0);
