// Reading git's answers whole. A failed or cut answer is not an empty one: "couldn't be read" is never "no changes".
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';

/** The longest answer taken from git. Without a limit of its own Node stops at 1 MB, with an error that reads like any other failure. */
export const GIT_MAX_BUFFER = 64 * 1024 * 1024;

/** Why a git command run with execFileSync gave no answer, in one line. */
export function gitFailure(e) {
  if (e.code === 'ENOBUFS') return `git wrote more than ${GIT_MAX_BUFFER / 1024 / 1024} MB`;
  const said = String(e.stderr || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (e.signal) return `git was stopped (${e.signal})`;
  return said ?? (String(e.message ?? '').split(/\r?\n/)[0].trim() || 'git failed');
}

/**
 * The uncommitted changes in `dir`, one `git status --porcelain` line each: { dirty, unread }.
 * When git can't say, `dirty` is null (never an empty list) and `unread` says why. Writes nothing, the index neither.
 */
export function readStatus(dir) {
  try {
    const out = execFileSync('git', ['--no-optional-locks', '-C', dir, 'status', '--porcelain'], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', windowsHide: true, maxBuffer: GIT_MAX_BUFFER });
    return { dirty: out.trim().split('\n').filter(Boolean), unread: null };
  } catch (e) {
    return { dirty: null, unread: gitFailure(e) };
  }
}

/** The changes for a message: the first 20 and how many more. The updater reads that message, so it stays short. */
export const changeList = (dirty) => [...dirty.slice(0, 20), ...(dirty.length > 20 ? [`and ${dirty.length - 20} more`] : [])].join('\n');
