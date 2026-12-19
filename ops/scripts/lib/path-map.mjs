// The path map: one data file per repository (.github/path-map.json) that says, per
// changed path, which CI self-test groups it needs and (from a later change on) its
// review tier. This module only reads and validates the file and matches paths against
// it; lib/ci-paths.mjs is the CI-group adapter over it.
//
// Semantics, unchanged from the map that lived in ci-paths.mjs:
//   - the first rule whose path pattern matches wins (put a narrower pattern first);
//   - `*` matches within one path segment, `**` across segments, and a match is anchored;
//   - a path no rule matches gets `default`: every group (`"groups": "all"`), enforced here
//     whatever a compiled map says;
//   - a path in SELF_PROTECTED selects every group whatever a rule says: the map cannot narrow
//     the run that judges a change to the map, the selector or the workflow.
// The file is data only. A reader that wants the base's map takes it from
// `git show <base>:.github/path-map.json`; nothing here runs code from it.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Posix on every OS: it is also a Git path (`git show <ref>:.github/path-map.json`).
export const MAP_FILE = '.github/path-map.json';
export const MAP_SCHEMA = 1;
const TIERS = ['T1', 'T2', 'T3'];

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * Paths whose change selects every group, hard-coded here and never read from the map, so a
 * map cannot exempt itself (design note, "The safety rule"). A new entry is a change to this
 * file, which is itself in the list. `ops/scripts/evidence.mjs` is listed ahead of its move
 * into core.
 */
export const SELF_PROTECTED = [
  '.github/**',
  'ops/scripts/ci-select.mjs',
  'ops/scripts/ci-summary.mjs',
  'ops/scripts/ci-local.mjs',
  'ops/scripts/review-tier.mjs',
  'ops/scripts/lib/ci-paths.mjs',
  'ops/scripts/lib/path-map.mjs',
  'ops/scripts/lib/ci-commands.mjs',
  'ops/scripts/lib/path-map-lint.mjs',
  'ops/scripts/lib/workflow-lint.mjs',
  'ops/scripts/path-map.selftest.mjs',
  'ops/scripts/ci-select.selftest.mjs',
  'ops/scripts/fixtures/path-map-history.json',
  'ops/scripts/lib/release-flow.mjs',
  'ops/scripts/lib/gh.mjs',
  'ops/scripts/lib/pnpm.mjs',
  'ops/scripts/council-*.mjs',
  'ops/scripts/lib/council.mjs',
  'ops/scripts/evidence.mjs',
];

/** A glob as an anchored regular expression. */
export function globRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const PROTECTED = SELF_PROTECTED.map(globRegex);
/** True when a change to <file> (a repo-relative Git path) must select every group. */
export const isSelfProtected = (file) => PROTECTED.some((re) => re.test(file));

const bad = (why) => {
  throw new Error(`path map: ${why}`);
};
/** Refuse a key this code does not know: a reader never skips what it cannot interpret. */
const onlyKeys = (obj, allowed, where) => {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) bad(`unknown key "${k}" in ${where}`);
};
const isList = (v, ok) => Array.isArray(v) && v.every((x) => typeof x === 'string' && ok(x));

/**
 * Validate a parsed map and compile it: { schema, groups, always, rules, entries, default }.
 * `entries` is every rule's patterns flattened in rule order ({ id, glob, groups, tier, re }),
 * so the first matching entry is the first matching rule. Throws on anything malformed or on
 * a schema this code does not know: a reader never guesses.
 */
export function compilePathMap(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) bad('not an object');
  if (map.schema !== MAP_SCHEMA) bad(`unknown schema ${JSON.stringify(map.schema)}`);
  onlyKeys(map, ['schema', 'groups', 'always', 'rules', 'default'], 'the map');
  const groups = map.groups;
  if (!isList(groups, (g) => /^[a-z][a-z0-9-]*$/.test(g)) || !groups.length) bad('"groups" must be a non-empty list of names');
  if (new Set(groups).size !== groups.length) bad('duplicate group');
  // ci.yml matches groups by substring (contains(env.CI_GROUPS, 'x')), so none may contain another.
  for (const a of groups) for (const b of groups) if (a !== b && a.includes(b)) bad(`group "${a}" contains "${b}"`);
  if (!isList(map.always ?? [], (j) => j.length > 0)) bad('"always" must be a list of job names');
  const known = new Set(groups);
  const def = map.default;
  if (!def || typeof def !== 'object' || Array.isArray(def)) bad('"default" must be an object');
  onlyKeys(def, ['groups', 'tier'], '"default"');
  if (def.groups !== 'all' || !TIERS.includes(def.tier) || def.tier === 'T3') bad('"default" must select all groups at tier T1 or T2');
  if (!Array.isArray(map.rules)) bad('"rules" must be a list');
  const ids = new Set();
  const entries = [];
  const rules = map.rules.map((r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) bad('a rule is not an object');
    onlyKeys(r, ['id', 'why', 'paths', 'groups', 'tier'], `rule ${JSON.stringify(r.id)}`);
    if (typeof r.id !== 'string' || !r.id || ids.has(r.id)) bad(`rule without a unique id: ${JSON.stringify(r?.id)}`);
    ids.add(r.id);
    if ('why' in r && typeof r.why !== 'string') bad(`rule ${r.id}: "why" must be text`);
    if (!isList(r.paths, (p) => p.length > 0) || !r.paths.length) bad(`rule ${r.id}: "paths" must be a non-empty list of globs`);
    if (!isList(r.groups, (g) => known.has(g))) bad(`rule ${r.id}: "groups" must be a list of known groups`);
    if (!TIERS.includes(r.tier)) bad(`rule ${r.id}: "tier" must be one of ${TIERS.join(', ')}`);
    for (const glob of r.paths) entries.push({ id: r.id, glob, groups: [...r.groups], tier: r.tier, re: globRegex(glob) });
    return { id: r.id, paths: [...r.paths], groups: [...r.groups], tier: r.tier };
  });
  return { schema: map.schema, groups: [...groups], always: [...(map.always ?? [])], rules, entries, default: { groups: [...groups], tier: def.tier } };
}

/**
 * Read and compile the map of the checkout at `root` (default: the checkout this file is in).
 * Every part below the root must be a plain folder or file: a symlink (or junction) at
 * `.github` or at the file could point the map outside the checkout.
 */
export function loadPathMap(root = REPO_ROOT) {
  const parts = MAP_FILE.split('/');
  let file = root;
  parts.forEach((part, i) => {
    file = path.join(file, part);
    let st;
    try {
      st = fs.lstatSync(file);
    } catch (e) {
      bad(`cannot read ${file} (${e.code ?? e.message})`);
    }
    if (!(i < parts.length - 1 ? st.isDirectory() : st.isFile())) bad(`${file} is not a regular ${i < parts.length - 1 ? 'folder' : 'file'}`);
  });
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    bad(`cannot read ${file} (${e.code ?? e.message})`);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    bad(`${file} is not valid JSON (${e.message})`);
  }
  return compilePathMap(json);
}

/**
 * The map as committed at <commit> of the checkout at `dir`, compiled; null when that commit has no
 * map (an older base: the caller then selects every group, as CI does). A map that is not a regular
 * file in the tree (a symlink, a submodule) is refused, like a symlinked file on disk.
 */
export function loadPathMapAt(dir, commit) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
  const entry = git('ls-tree', '-z', commit, '--', MAP_FILE).split('\0')[0];
  if (!entry) return null;
  const mode = entry.split(' ')[0];
  if (mode !== '100644' && mode !== '100755') bad(`${MAP_FILE} at ${commit.slice(0, 12)} is not a regular file (mode ${mode})`);
  let json;
  try {
    json = JSON.parse(git('show', `${commit}:${MAP_FILE}`));
  } catch (e) {
    bad(`${MAP_FILE} at ${commit.slice(0, 12)} is not valid JSON (${e.message})`);
  }
  return compilePathMap(json);
}

/**
 * Resolve a `--base` spec of the checkout at `dir` to { sha, mergeBase, head }. The map is read at
 * `sha` (the base tip) and the changed paths are taken from `mergeBase`, as a pull request's are.
 * A tag or branch that shadows a remote-tracking name must not stand in for it, so a spec that
 * starts with a remote's name resolves only as refs/remotes/<spec>; other specs are a full ref, a
 * branch, a commit id or `HEAD~n`, never a tag. A base equal to HEAD, or one that already contains
 * HEAD, is refused: it would read the head's own (possibly edited) map.
 */
export function resolveBase(dir, spec) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).trim();
  const commit = (rev) => {
    try {
      return git('rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`);
    } catch {
      return null;
    }
  };
  const remotes = git('remote').split('\n').filter(Boolean);
  let sha = null;
  if (/^refs\//.test(spec)) sha = commit(spec);
  else if (remotes.includes(spec.split('/')[0]) && spec.includes('/')) sha = commit(`refs/remotes/${spec}`);
  else if (/^HEAD([~^]\d*)*$/.test(spec) || /^[0-9a-f]{7,40}$/.test(spec)) sha = commit(spec);
  else sha = commit(`refs/heads/${spec}`) ?? commit(`refs/remotes/${spec}`);
  if (!sha) bad(`cannot resolve --base ${spec} to a commit (a remote-tracking ref, a branch, a commit id or HEAD~n; a tag is not accepted)`);
  const head = git('rev-parse', '--verify', 'HEAD^{commit}');
  if (sha === head) bad(`--base ${spec} is HEAD itself: it would read the head's own path map; name the pull request's base`);
  let mergeBase;
  try {
    mergeBase = git('merge-base', sha, head);
  } catch {
    bad(`--base ${spec} shares no history with HEAD`);
  }
  if (mergeBase === head) bad(`--base ${spec} already contains HEAD: nothing is left to check`);
  return { sha, mergeBase, head };
}

/** The first entry of a compiled map matching <file>, or null (then `map.default` applies). */
export function entryFor(map, file) {
  return map.entries.find((e) => e.re.test(file)) ?? null;
}

/**
 * The groups raw, repo-relative Git paths need: { groups, unmapped, protectedPaths }, in the map's
 * group order. An unmapped path or a self-protected one selects every group of the map (the
 * default is enforced here, not read from `map.default`); an empty list selects none.
 */
export function groupsFor(map, files) {
  const picked = new Set();
  const unmapped = [];
  const protectedPaths = [];
  for (const f of files.filter(Boolean)) {
    if (isSelfProtected(f)) protectedPaths.push(f);
    const entry = entryFor(map, f);
    if (!entry) unmapped.push(f);
    else for (const g of entry.groups) picked.add(g);
  }
  const groups = unmapped.length || protectedPaths.length ? [...map.groups] : map.groups.filter((g) => picked.has(g));
  return { groups, unmapped, protectedPaths };
}
