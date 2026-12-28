// A failed `git status` is not a clean checkout: every caller that reads "no changes" asks this first.
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';

/** Null when `git status` works in `dir`, else git's first line about why not. Writes nothing, the index neither. */
export function gitStatusFailure(dir) {
  try {
    execFileSync('git', ['--no-optional-locks', '-C', dir, 'status', '--porcelain'], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', windowsHide: true });
    return null;
  } catch (e) {
    return String(e.stderr || e.message).trim().split(/\r?\n/)[0];
  }
}
