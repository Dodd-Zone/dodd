// The way back of a single checkout (upgrade.mjs restoreSingle): what `git reset --hard` would lose, and what a fast-forward left.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GIT_MAX_BUFFER } from './git-status.mjs';

const git = (dir, args, more = {}) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, maxBuffer: GIT_MAX_BUFFER, ...more });
const names = (text) => text.split('\0').filter(Boolean);
const there = (file) => Boolean(fs.lstatSync(file, { throwIfNoEntry: false }));

/** The tracked files of `rev` that are not as it has them, missing ones too. Read with an index of its own: in the checkout's, a file can be marked as unchanged. */
function unlike(dir, rev) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-way-back-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
    git(dir, ['read-tree', rev], { env });
    return new Set(names(git(dir, ['diff', '--name-only', '--no-ext-diff', '--ignore-submodules=all', '-z'], { env })));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Copy the files of `dir` that differ from `rev` to `kept`, before a reset takes them. Returns their names. */
export function keepChanges(dir, rev, kept) {
  const files = [...unlike(dir, rev)].filter((f) => there(path.join(dir, f)));
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(kept, f)), { recursive: true });
    fs.cpSync(path.join(dir, f), path.join(kept, f), { recursive: true, verbatimSymlinks: true });
  }
  return files;
}

/**
 * A fast-forward that stops halfway (a file that can't be written, a full disk) leaves files of the new release under the
 * old HEAD. Those, and only those, go back to `from`; a file that is like neither release is somebody's own and stays.
 */
export function undoHalfway(dir, from, to) {
  const listed = names(git(dir, ['diff-tree', '-r', '--no-renames', '--name-status', '-z', from, to]));
  const [old, next] = [unlike(dir, from), unlike(dir, to)];
  const back = [];
  for (let i = 0; i < listed.length; i += 2) {
    const [how, file] = [listed[i], listed[i + 1]];
    const at = path.join(dir, file);
    if (how === 'A') { if (there(at) && !next.has(file)) fs.rmSync(at); } else if (old.has(file) && (how === 'D' ? !there(at) : !next.has(file))) back.push(file);
  }
  if (back.length) git(dir, ['checkout-index', '--force', '-z', '--stdin'], { input: back.join('\0') + '\0' });
}
