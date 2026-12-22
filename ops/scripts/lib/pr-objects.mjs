// The commits of a pull request as plain data: fetched as objects into an empty bare repository and read with git plumbing. Nothing is
// checked out, so no hook, filter, submodule or attribute of the pull request runs and no symlink is followed, and git reads no system,
// user or repository-provided configuration. Whatever cannot be read completely throws NotChecked with a code; git's own words are
// dropped, because they can quote a file name. council-scan.mjs uses it.
import { spawnSync } from 'node:child_process';

/** Something could not be read completely, so nothing is known: `code` says what (REASONS in council-scan.mjs), and there is no other text. */
export class NotChecked extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const NO_CONFIG = '/dev/null'; // git for Windows knows this name; it refuses os.devNull

/** stdout (a Buffer) of git in the bare repository `at.dir`; at: { dir, env, remaining() } where remaining() is the time left in ms. */
function git(at, args, { input, maxBuffer = 1 << 26, code = 'git' } = {}) {
  const env = { ...at.env };
  // Nothing from the caller's git setup: no GIT_DIR, no injected or user config, no credentials, no prompt.
  for (const k of Object.keys(env)) if (/^(GIT_|SSH_ASKPASS$|GH_TOKEN$|GITHUB_TOKEN$)/i.test(k)) delete env[k];
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: NO_CONFIG, GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ALLOW_PROTOCOL: 'https:file', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' });
  const settings = ['fetch.fsckObjects=true', 'gc.auto=0', `core.hooksPath=${NO_CONFIG}`, `core.attributesFile=${NO_CONFIG}`].flatMap((s) => ['-c', s]);
  const r = spawnSync('git', ['--git-dir', at.dir, ...settings, ...args], { env, input, timeout: at.remaining(), maxBuffer, windowsHide: true });
  if (r.error) throw new NotChecked({ ETIMEDOUT: 'time', ENOBUFS: 'limit' }[r.error.code] ?? code);
  if (r.status !== 0) throw new NotChecked(code);
  return r.stdout;
}

/** Fetch <base> and <head> (full SHAs) from <url> into the new bare repository `at.dir`; returns their merge base. */
export function fetchPull(at, { url, base, head }) {
  git(at, ['init', '--quiet', '--bare', '--template=']);
  git(at, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', url, `+${base}:refs/scan/base`, `+${head}:refs/scan/head`], { code: 'fetch' });
  return git(at, ['merge-base', base, head], { code: 'history' }).toString('latin1').trim();
}

/** The entries of `git diff-tree -r -z --raw --no-abbrev --no-renames`: [{ mode, oid, path }], a deleted file with mode 000000. */
export function parseEntries(text) {
  const parts = text.split('\0');
  if (parts.pop() !== '' || parts.length % 2) throw new NotChecked('listing');
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const m = /^:\d{6} (\d{6}) [0-9a-f]{40} ([0-9a-f]{40}) [AMDT]$/.exec(parts[i]);
    if (!m || !parts[i + 1]) throw new NotChecked('listing');
    out.push({ mode: m[1], oid: m[2], path: parts[i + 1] });
  }
  return out;
}

/** Every path that differs between the two commits, in git's order. */
export const changedEntries = (at, from, to) => parseEntries(git(at, ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', from, to]).toString('utf8'));

/** The commits of <head> that <base> does not have, newest first. */
export const commitsOf = (at, base, head) => git(at, ['rev-list', head, `^${base}`]).toString('latin1').split('\n').filter(Boolean);

/** The tree entry of <file> at <commit>: { mode, oid }, or null when there is none. */
export function entryAt(at, commit, file) {
  const text = git(at, ['ls-tree', '-z', commit, '--', file]).toString('utf8');
  if (!text) return null;
  const m = /^(\d{6}) \w+ ([0-9a-f]{40})\t[^\0]*\0$/.exec(text);
  if (!m) throw new NotChecked('listing');
  return { mode: m[1], oid: m[2] };
}

/** The contents of <oids>: a Map of oid to Buffer. An object over `fileBytes`, or more than `totalBytes` together, is over the limit. */
export function readObjects(at, oids, { fileBytes, totalBytes }) {
  const ids = [...new Set(oids)];
  const found = new Map();
  if (!ids.length) return found;
  const input = `${ids.join('\n')}\n`;
  const heads = git(at, ['cat-file', '--batch-check'], { input }).toString('latin1').split('\n');
  let total = 0;
  const sizes = ids.map((id, i) => {
    const m = /^([0-9a-f]{40}) (?:blob|commit) (\d+)$/.exec(heads[i] ?? '');
    if (!m || m[1] !== id) throw new NotChecked('listing');
    total += Number(m[2]);
    if (Number(m[2]) > fileBytes || total > totalBytes) throw new NotChecked('limit');
    return Number(m[2]);
  });
  const out = git(at, ['cat-file', '--batch'], { input, maxBuffer: total + ids.length * 128 + 1024 });
  let pos = 0;
  ids.forEach((id, i) => {
    const start = out.indexOf(10, pos) + 1;
    const end = start + sizes[i];
    if (start === 0 || out.toString('latin1', pos, start - 1) !== heads[i] || out[end] !== 10) throw new NotChecked('listing');
    found.set(id, out.subarray(start, end));
    pos = end + 1;
  });
  if (pos !== out.length) throw new NotChecked('listing');
  return found;
}
