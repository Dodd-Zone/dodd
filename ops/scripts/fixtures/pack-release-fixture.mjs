// Test helper: a pack release on a local bare origin, installed as a checkout whose origin URL names a
// GitHub repository. verifyRelease never fetches, so the URL is only text; origin's main is the
// refs/remotes/origin/main the clone made from the local bare repository. No network.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// The owner's global Git settings (signing, autocrlf, hooks) must not change a test.
const GIT_ENV = {
  ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com',
  GIT_TERMINAL_PROMPT: '0',
};
for (const k of Object.keys(GIT_ENV)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE)$/.test(k)) delete GIT_ENV[k];
process.env.GIT_CONFIG_NOSYSTEM = GIT_ENV.GIT_CONFIG_NOSYSTEM;
process.env.GIT_CONFIG_GLOBAL = GIT_ENV.GIT_CONFIG_GLOBAL;

export const git = (dir, ...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'init.defaultBranch=main', ...args], { cwd: dir, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function copyDir(from, to) {
  fs.cpSync(from, to, { recursive: true });
}

/**
 * A source repository from `fixtureDir` committed on main and tagged v<version>, pushed to a bare origin.
 * `edit(srcDir)` may change the files before the commit. Returns { src, bare, commit }.
 */
export function makeOrigin(base, name, fixtureDir, { version = '1.0.0', edit = null } = {}) {
  const src = path.join(base, 'src', name);
  const bare = path.join(base, 'origins', `${name}.git`);
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  git(base, 'init', '--quiet', '--bare', bare);
  copyDir(fixtureDir, src);
  git(src, 'init', '--quiet');
  git(src, 'config', 'core.autocrlf', 'false');
  if (edit) edit(src);
  git(src, 'add', '-A');
  git(src, 'commit', '--quiet', '-m', `release ${version}`);
  git(src, 'tag', `v${version}`);
  git(src, 'remote', 'add', 'origin', bare);
  git(src, 'push', '--quiet', 'origin', 'main', '--tags');
  return { src, bare, commit: git(src, 'rev-parse', 'HEAD') };
}

/** Commit more on the source's main, tag it, push. Returns the new commit. */
export function release(src, version, edit) {
  edit(src);
  git(src, 'add', '-A');
  git(src, 'commit', '--quiet', '-m', `release ${version}`);
  git(src, 'tag', `v${version}`);
  git(src, 'push', '--quiet', 'origin', 'main', '--tags');
  return git(src, 'rev-parse', 'HEAD');
}

/** Clone the bare origin into `dest` at tag v<version> and point origin at `url`. */
export function installRelease(bare, dest, { version = '1.0.0', url, autocrlf = false } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  git(path.dirname(dest), '-c', `core.autocrlf=${autocrlf}`, 'clone', '--quiet', '--config', `core.autocrlf=${autocrlf}`, bare, dest);
  execFileSync('git', ['-c', 'advice.detachedHead=false', 'checkout', '--quiet', `v${version}`], { cwd: dest, env: GIT_ENV, stdio: 'ignore' });
  if (url) git(dest, 'remote', 'set-url', 'origin', url);
  return dest;
}
