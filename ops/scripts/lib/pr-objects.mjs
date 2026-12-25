// The commits of a branch as plain data, read with git plumbing: every file version, message and name they add. Nothing is checked out, so
// no hook, filter, submodule or attribute of the branch runs and no symlink is followed, and git reads no system or user configuration.
// Whatever cannot be read completely throws NotChecked with a code; git's own words are dropped, because they can quote a file name.
// council-scan.mjs reads a pull request with it, fetched as objects into an empty bare repository; leak-scan.mjs --push the checkout's own
// branch. No dependencies: the leak scan runs before anything is installed.
import { spawnSync } from 'node:child_process';
import { BINARY } from './leak-rules.mjs';

/** Over any of these nothing is known about the commits. `batchBytes` is no limit: it is how much content is in memory at a time. */
export const READ_LIMITS = { files: 20_000, commits: 5000, fileBytes: 10 << 20, totalBytes: 300 << 20, batchBytes: 32 << 20, runMs: 120_000 };

/** Something could not be read completely, so nothing is known: `code` says what (REASONS in council-scan.mjs, UNREAD in leak-scan.mjs), and there is no other text. */
export class NotChecked extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const NO_CONFIG = '/dev/null'; // git for Windows knows this name; it refuses os.devNull

/** A function that gives the ms left of <ms> from now, and throws when there are none. */
export function timeLeft(ms) {
  const end = Date.now() + ms;
  return () => {
    const left = end - Date.now();
    if (left <= 0) throw new NotChecked('time');
    return left;
  };
}

/** stdout (a Buffer) of git in the repository `at.dir`; at: { dir, env, remaining } where remaining() is the time left in ms. */
function git(at, args, { input, maxBuffer = 1 << 26, code = 'git' } = {}) {
  const env = { ...at.env };
  // Nothing from the caller's git setup: no GIT_DIR, no injected or user config, no credentials, no prompt.
  for (const k of Object.keys(env)) if (/^(GIT_|SSH_ASKPASS$|GH_TOKEN$|GITHUB_TOKEN$)/i.test(k)) delete env[k];
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: NO_CONFIG, GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ALLOW_PROTOCOL: 'https:file', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', LC_ALL: 'C' });
  const settings = ['fetch.fsckObjects=true', 'gc.auto=0', `core.hooksPath=${NO_CONFIG}`, `core.attributesFile=${NO_CONFIG}`].flatMap((s) => ['-c', s]);
  const r = spawnSync('git', ['--git-dir', at.dir, ...settings, ...args], { env, input, timeout: at.remaining(), maxBuffer, windowsHide: true });
  if (r.error) throw new NotChecked({ ETIMEDOUT: 'time', ENOBUFS: 'limit' }[r.error.code] ?? code);
  if (r.status !== 0) throw new NotChecked(code);
  return r.stdout;
}

/** The newest commits that <base> and <head> have in common: one, or more after merges in both directions. */
export const mergeBases = (at, base, head) => git(at, ['merge-base', '--all', base, head], { code: 'history' }).toString('latin1').split('\n').filter(Boolean);

/** Fetch <base> and <head> (full SHAs) from <url> into the new bare repository `at.dir`; returns their mergeBases. */
export function fetchPull(at, { url, base, head }) {
  git(at, ['init', '--quiet', '--bare', '--template=']);
  git(at, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', url, `+${base}:refs/scan/base`, `+${head}:refs/scan/head`], { code: 'fetch' });
  return mergeBases(at, base, head);
}

/**
 * The entries of `git diff-tree -r -z --raw --no-abbrev --no-renames`: [{ mode, oid, path }], a deleted file with mode 000000. With the
 * <commits> that were given on stdin (--stdin --always), each has its `commit` too and its place `n` in that commit's list, from 1;
 * a commit that is missing in the listing makes it incomplete. An entry of a merge commit (-c) has one mode, object and letter per parent.
 */
export function parseEntries(text, commits = []) {
  const parts = text.split('\0');
  if (parts.pop() !== '') throw new NotChecked('listing');
  const out = [];
  let seen = 0;
  let n = 0;
  for (let i = 0; i < parts.length; i++) {
    if (seen < commits.length && parts[i] === commits[seen]) {
      seen++;
      n = 0;
      continue;
    }
    const m = /^(:+)((?:\d{6} )+)((?:[0-9a-f]{40} )+)([AMDT]+)$/.exec(parts[i]);
    const file = parts[++i];
    if (!m || !file || (commits.length && !seen)) throw new NotChecked('listing');
    const [modes, oids] = [m[2].trim().split(' '), m[3].trim().split(' ')];
    if (modes.length !== m[1].length + 1 || oids.length !== modes.length || m[4].length !== m[1].length) throw new NotChecked('listing');
    out.push({ mode: modes.at(-1), oid: oids.at(-1), path: file, ...(commits.length ? { commit: commits[seen - 1], n: ++n } : {}) });
  }
  if (seen !== commits.length) throw new NotChecked('listing');
  return out;
}

/** Every path that is at <head> as in none of the commits <bases>: parseEntries, with its place `n` in the list for the first of them, from 1. */
export function changedEntries(at, bases, head) {
  const [first, ...others] = bases.map((from) => parseEntries(git(at, ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', '--ignore-submodules=none', from, head]).toString('utf8')));
  const paths = others.map((list) => new Set(list.map((e) => e.path)));
  return first.map((e, i) => ({ ...e, n: i + 1 })).filter((e) => paths.every((p) => p.has(e.path)));
}

/** The commits of <head> that <base> does not have, newest first. */
export const commitsOf = (at, base, head) => git(at, ['rev-list', head, `^${base}`]).toString('latin1').split('\n').filter(Boolean);

/** The commit <rev> names, as a full SHA. */
export const commitAt = (at, rev, code) => git(at, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { code }).toString('latin1').trim();

/** The name of the branch that is checked out. */
export const branchName = (at) => git(at, ['symbolic-ref', '--quiet', 'HEAD'], { code: 'branch' }).toString('utf8').trim().replace(/^refs\/heads\//, '');

/**
 * The entries that each of <commits> changes (parseEntries). Of a merge commit only what differs from all of its parents, so what somebody
 * changed while merging and not the files of the other side: those are in the base already, or in other commits of the list.
 * `git diff-tree -c --root -r --no-commit-id --name-only --no-renames <commit>` prints the paths of one commit in the same order.
 */
function commitEntries(at, commits) {
  if (!commits.length) return [];
  const args = ['diff-tree', '--stdin', '--always', '--root', '-r', '-c', '-z', '--raw', '--no-abbrev', '--no-renames', '--ignore-submodules=none'];
  return parseEntries(git(at, args, { input: `${commits.join('\n')}\n` }).toString('utf8'), commits);
}

/**
 * What a branch adds: { files, objects }. files: every content that one of its <commits> gives a path, the same content of a path once,
 * under the newest commit that has it; then what only <changed> has (changedEntries of its head), such as an old version that a merge kept: those have no
 * `commit`. Deleted files have no content and are left out; files with the same content stand together. objects: the contents of these files,
 * then of the commits, to be read in this order (readObjects). Read a file with textOf and a commit with commitText.
 */
export function readCommits(at, { commits, changed }, limits) {
  if (commits.length > limits.commits) throw new NotChecked('limit');
  const seen = new Set();
  const versions = [...commitEntries(at, commits), ...changed].filter((e) => {
    const key = `${e.oid} ${e.path}`;
    return !seen.has(key) && seen.add(key);
  });
  if (versions.length > limits.files) throw new NotChecked('limit');
  const files = [...Map.groupBy(versions.filter((e) => e.mode !== '000000'), (e) => e.oid).values()].flat();
  // A submodule has only a commit id. The content of a symlink is the path it names.
  const blobs = files.filter((e) => e.mode !== '160000');
  try { return { files, objects: readObjects(at, [...blobs.map((e) => e.oid), ...commits], limits) }; }
  catch (e) { throw Object.assign(e, { file: blobs.find((b) => b.oid === e.object)?.path }); }
}

/** The bytes as text: UTF-16 when a byte order mark says so, else UTF-8 without NUL bytes (UTF-16 that has no mark). */
function decode(bytes) {
  const mark = bytes.length >= 2 ? bytes.readUInt16BE(0) : 0;
  return mark === 0xfffe || mark === 0xfeff ? new TextDecoder(mark === 0xfffe ? 'utf-16le' : 'utf-16be').decode(bytes) : bytes.toString('utf8').replaceAll('\0', '');
}

/** The text in <bytes>, the content of <file>; null for a binary file. */
export const textOf = (file, bytes) => (BINARY.test(file) && bytes.includes(0) ? null : decode(bytes));

/** The texts in a commit object: { people, message }. people: the author in line 1, the committer in line 2. */
export function commitText(bytes) {
  const text = decode(bytes);
  const cut = text.indexOf('\n\n');
  const people = text.slice(0, Math.max(cut, 0)).match(/^(?:author|committer) .*(?= \d+ [+-]\d+$)/gm);
  if (people?.length !== 2) throw new NotChecked('listing');
  return { people: people.map((l) => l.slice(l.indexOf(' ') + 1)).join('\n'), message: text.slice(cut + 2) };
}

/** The tree entry of <file> at <commit>: { mode, oid }, or null when there is none. */
export function entryAt(at, commit, file) {
  const text = git(at, ['ls-tree', '-z', commit, '--', file]).toString('utf8');
  if (!text) return null;
  const m = /^(\d{6}) \w+ ([0-9a-f]{40})\t[^\0]*\0$/.exec(text);
  if (!m) throw new NotChecked('listing');
  return { mode: m[1], oid: m[2] };
}

/** The contents of one batch of readObjects, [{ id, head, size }]: a Map of oid to Buffer, complete or not at all. */
function readBatch(at, batch) {
  const out = git(at, ['cat-file', '--batch'], { input: `${batch.map((o) => o.id).join('\n')}\n`, maxBuffer: batch.reduce((sum, o) => sum + o.size + 128, 1024) });
  const found = new Map();
  let pos = 0;
  for (const { id, head, size } of batch) {
    const start = out.indexOf(10, pos) + 1;
    const end = start + size;
    if (start === 0 || out.toString('latin1', pos, start - 1) !== head || out[end] !== 10) throw new NotChecked('listing');
    found.set(id, out.subarray(start, end));
    pos = end + 1;
  }
  if (pos !== out.length) throw new NotChecked('listing');
  return found;
}

/**
 * The contents of <oids>: get(oid) returns a Buffer. An object over `fileBytes`, or more than `totalBytes` together, is over the limit, and that
 * is known before any content is read. Only one batch of about `batchBytes` is in memory, so ask in the order of <oids> (one again right after
 * itself is fine); an oid that is not in this batch or a later one is no content but an incomplete listing.
 */
export function readObjects(at, oids, { fileBytes, totalBytes, batchBytes }) {
  const ids = [...new Set(oids)];
  const heads = ids.length ? git(at, ['cat-file', '--batch-check'], { input: `${ids.join('\n')}\n` }).toString('latin1').split('\n') : [];
  const batches = [];
  let total = 0;
  let room = 0;
  ids.forEach((id, i) => {
    const m = /^([0-9a-f]{40}) (?:blob|commit) (\d+)$/.exec(heads[i] ?? '');
    if (!m || m[1] !== id) throw Object.assign(new NotChecked('listing'), { object: id });
    const size = Number(m[2]);
    total += size;
    if (size > fileBytes || total > totalBytes) throw new NotChecked('limit');
    if (!batches.length || size > room) {
      batches.push([]);
      room = batchBytes;
    }
    batches.at(-1).push({ id, head: heads[i], size });
    room -= size;
  });
  let found = new Map();
  return {
    get(oid) {
      while (!found.has(oid)) {
        if (!batches.length) throw new NotChecked('listing');
        found.clear(); // the last batch can go before the next one is read
        found = readBatch(at, batches.shift());
      }
      return found.get(oid);
    },
  };
}
