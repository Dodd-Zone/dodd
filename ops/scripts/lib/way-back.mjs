// The way back of a single checkout (upgrade.mjs restoreSingle): what `git reset --hard` would lose, and what a fast-forward left.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import { GIT_MAX_BUFFER } from './git-status.mjs';

const git = (dir, args, more = {}) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, maxBuffer: GIT_MAX_BUFFER, ...more });
const names = (text) => text.split('\0').filter(Boolean);
/** What is at `file`, or undefined. With a file where one of its folders would be, Node throws ENOTDIR: nothing is there either. */
const at = (file) => { try { return fs.lstatSync(file, { throwIfNoEntry: false }); } catch (e) { if (e.code === 'ENOTDIR') return undefined; throw e; } };
/** What stands at `file` or, being no folder, where one of its folders would be: a path in `dir`, or null. */
function standing(dir, file) {
  const parts = file.split('/');
  for (let i = 1; i <= parts.length; i += 1) {
    const part = parts.slice(0, i).join('/');
    const found = at(path.join(dir, part));
    if (!found) return null;
    if (i === parts.length || !found.isDirectory()) return part;
  }
  return null;
}

/** `fn` with the environment for an index of its own that holds `rev`: the checkout's can be of either release, and in it a file can be marked as unchanged. */
function withIndexOf(dir, rev, fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-way-back-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
    git(dir, ['read-tree', rev], { env });
    return fn(env);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
/** The tracked files of `rev` that are not as it has them, missing ones too. */
const unlike = (dir, rev) => withIndexOf(dir, rev, (env) => new Set(names(git(dir, ['-c', 'diff.autoRefreshIndex=true', 'diff', '--name-only', '--no-ext-diff', '--ignore-submodules=all', '-z'], { env }))));
/** A folder without a file in it: git makes one before it writes the first file there. */
const hollow = (p) => at(p)?.isDirectory() === true && fs.readdirSync(p).every((name) => hollow(path.join(p, name)));

/**
 * Copy what a reset of `dir` from `head` to `from` would take and neither release has: changed files, files that were only
 * staged, and files or folders where `from` has a file again. Into a new folder each time: a second way back never
 * writes over the first copy. Only the owner may open it. Returns { files, kept }.
 */
export function keepChanges(dir, head, from, base) {
  const changed = unlike(dir, head);
  const lost = unlike(dir, from);
  const [released, old] = [head, from].map((rev) => new Set(names(git(dir, ['ls-tree', '-r', '--name-only', '-z', rev]))));
  // Not from `diff --cached`: that one is silent about `git add -N`. A folder at such a name (a repository in this one) stays.
  const staged = names(git(dir, ['ls-files', '-z'])).filter((f) => !released.has(f) && standing(dir, f) === f && !at(path.join(dir, f)).isDirectory());
  const again = names(git(dir, ['diff', '--name-only', '--no-renames', '--diff-filter=A', '--no-ext-diff', '-z', head, from]));
  const files = new Set();
  const add = (f) => {
    if (at(path.join(dir, f)).isDirectory()) { for (const name of fs.readdirSync(path.join(dir, f))) add(`${f}/${name}`); return; }
    if (old.has(f) && !lost.has(f)) return; // the reset leaves just this: an earlier one got this far
    if (!released.has(f) || changed.has(f)) files.add(f);
  };
  for (const f of [...changed, ...staged, ...again]) { const own = standing(dir, f); if (own) add(own); }
  return copyAway(dir, files, base);
}

/** Copy `files` of `dir` into a new folder, `base` or `base-2` and so on. Returns { files, kept }. */
function copyAway(dir, files, base) {
  if (!files.size) return { files: [], kept: null };
  let kept = base;
  for (let n = 2; at(kept); n += 1) kept = `${base}-${n}`;
  fs.mkdirSync(kept, { recursive: true, mode: 0o700 });
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(kept, f)), { recursive: true });
    fs.cpSync(path.join(dir, f), path.join(kept, f), { verbatimSymlinks: true });
  }
  return { files: [...files].sort(), kept };
}

/** Commits made in `dir` since the update moved it to `to` leave their branch with the reset: a ref keeps them, a new one
 *  each time, so a second way back never moves the first. Returns its name, or null. */
export function keepCommits(dir, head, to, id) {
  if (head === to) return null;
  const heldBy = (name) => git(dir, ['for-each-ref', '--format=%(objectname)', name]).trim();
  let ref = `refs/dodd/kept/${id}`;
  for (let n = 2; ![head, ''].includes(heldBy(ref)); n += 1) ref = `refs/dodd/kept/${id}-${n}`;
  git(dir, ['update-ref', ref, head]);
  return ref;
}

/** A file that holds only the beginning of what `rev` has there: git was still writing it when the disk was full. */
function cut(dir, rev, file) {
  if (!at(path.join(dir, file))?.isFile()) return false;
  const whole = git(dir, ['cat-file', '--filters', `${rev}:${file}`], { encoding: 'buffer' });
  const here = fs.readFileSync(path.join(dir, file));
  return here.length < whole.length && whole.subarray(0, here.length).equals(here);
}

/**
 * A fast-forward that stops halfway (a file that can't be written, a full disk) leaves files of the new release under the
 * old HEAD. Those go back to `from`; a file that is like neither release is somebody's own and stays. One that was refused
 * wrote nothing: while no file of `from` is gone or replaced, a new file is somebody's own, whatever it holds.
 * One that could not move the branch (a lock file left over, a log that can't be written) has the new release in the index too.
 * A file that holds only the beginning of the new one can also be somebody's, shortened since: it is copied to `base` first.
 * Returns { files, kept } of these, or undefined without any.
 */
export function undoHalfway(dir, from, to, base) {
  const listed = names(git(dir, ['diff-tree', '-r', '--no-renames', '--name-status', '-z', from, to]));
  const notNew = new Set(names(git(dir, ['diff-index', '--cached', '--name-only', '--no-renames', '-z', to, '--'])));
  // Each file by itself: somebody can have staged one since. And with paths: a reset without them wants to move the branch as well.
  const inNew = listed.filter((f, i) => i % 2 && !notNew.has(f));
  if (inNew.length) git(dir, ['--literal-pathspecs', 'reset', '--quiet', from, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: inNew.join('\0') + '\0' });
  const [old, next] = [unlike(dir, from), unlike(dir, to)];
  // A sparse checkout leaves these out: not lost, and git won't write them.
  const skipped = new Set(names(git(dir, ['ls-files', '-t', '-z'])).filter((l) => l.startsWith('S ')).map((l) => l.slice(2)));
  const rows = [];
  for (let i = 0; i < listed.length; i += 2) rows.push({ how: listed[i], file: listed[i + 1] });
  const own = (file) => next.has(file) && !cut(dir, to, file);
  const gone = (file) => !standing(dir, file) || hollow(path.join(dir, file));
  const lost = () => rows.filter(({ how, file }) => how !== 'A' && old.has(file) && !skipped.has(file) && (gone(file) || (how !== 'D' && !own(file)))).map((r) => r.file);
  if (!lost().length) return undefined;
  const torn = [...lost(), ...rows.filter((r) => r.how === 'A').map((r) => r.file)].filter((f) => standing(dir, f) === f && next.has(f) && cut(dir, to, f) && at(path.join(dir, f)).size > 0);
  const saved = torn.length ? copyAway(dir, new Set(torn), base) : undefined;
  // The new files first: one can stand where an old file was a folder, or the other way round.
  for (const { how, file } of rows) {
    if (how !== 'A' || standing(dir, file) !== file || own(file)) continue;
    fs.rmSync(path.join(dir, file));
    // The folders that it leaves empty: the old release may have a file there.
    for (let up = path.dirname(file); up !== '.'; up = path.dirname(up)) { try { fs.rmdirSync(path.join(dir, up)); } catch { break; } }
  }
  withIndexOf(dir, from, (env) => git(dir, ['checkout-index', '--force', '-z', '--stdin'], { env, input: lost().join('\0') + '\0' }));
  return saved;
}
