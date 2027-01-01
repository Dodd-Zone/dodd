// The path map: one data file per repository (.github/path-map.json) that says, per
// changed path, which CI self-test groups it needs (`rules`) and its place tier (`tiers`).
// This module only reads and validates the file and matches paths against it;
// lib/ci-paths.mjs is the CI-group adapter over it and review-tier.mjs reads the tiers.
//
// Semantics, unchanged from the map that lived in ci-paths.mjs:
//   - the first rule whose path pattern matches wins (put a narrower pattern first);
//   - `*` matches within one path segment, `**` across segments, `{a,b}` is an alternative
//     (not nested; `{,**/}x` is x at any depth), and a match is anchored;
//   - a path no rule matches gets `default`: every group (`"groups": "all"`), enforced here
//     whatever a compiled map says;
//   - `tiers` are the place rules of the review tier, in their own first-match list (a CI group
//     rule and a place rule need different granularity): a path no tier rule matches is T2 (or
//     T1 if the map says so), never T3. The classifier's invariants only ever raise a tier.
//   - a path in SELF_PROTECTED selects every group whatever a rule says: the map cannot narrow
//     the run that judges a change to the map, the selector or the workflow.
// The file is data only. A reader that wants the base's map takes it from
// `git show <base>:.github/path-map.json`; nothing here runs code from it.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onlyFromPath } from '../../../packages/core-lib/src/program-paths.mjs';

onlyFromPath(); // git and the like come from PATH, never from the folder this runs in

// Posix on every OS: it is also a Git path (`git show <ref>:.github/path-map.json`).
export const MAP_FILE = '.github/path-map.json';
export const MAP_SCHEMA = 1;
const TIERS = ['T1', 'T2', 'T3'];
// What a place rule says its path is (reported by review-tier); the classifier derives nothing else from it.
const CLASSES = ['critical', 'instruction', 'test', 'docs', 'changelog', 'css', 'code'];

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * Paths whose change selects every group, hard-coded here and never read from the map, so a
 * map cannot exempt itself (design note, "The safety rule"). A new entry is a change to this
 * file, which is itself in the list.
 */
export const SELF_PROTECTED = [
  '.github/**',
  'ops/scripts/ci-select.mjs',
  'ops/scripts/ci-summary.mjs',
  'ops/scripts/ci-local.mjs',
  'ops/scripts/review-tier.mjs',
  'ops/scripts/lib/ci-paths.mjs',
  'ops/scripts/lib/path-map.mjs',
  'ops/scripts/lib/affected.mjs',
  'ops/scripts/lib/ci-tests.mjs',
  'ops/scripts/lib/ci-skip.mjs',
  'apps/control-plane/scripts/run-by-name.mjs',
  'apps/control-plane/e2e/part.mjs',
  'apps/control-plane/e2e/lib/chosen.mjs',
  'apps/control-plane/e2e/lib/shard.mjs',
  'apps/control-plane/e2e/lib/pieces.mjs',
  'ops/scripts/lib/ci-commands.mjs',
  'ops/scripts/lib/path-map-lint.mjs',
  'ops/scripts/lib/workflow-lint.mjs',
  'ops/scripts/path-map.selftest.mjs',
  'ops/scripts/ci-select.selftest.mjs',
  'ops/scripts/lib/release-flow.mjs',
  'ops/scripts/lib/gh.mjs',
  'ops/scripts/lib/pnpm.mjs',
  'ops/scripts/council-*.mjs',
  'ops/scripts/lib/council.mjs',
  'ops/scripts/lib/council-pass.mjs',
  'ops/scripts/lib/council-scan.mjs',
  'ops/scripts/lib/review-gate.mjs',
  'ops/scripts/lib/pr-objects.mjs',
  'ops/scripts/lib/leak-rules.mjs',
  'ops/scripts/lib/ci-attest.mjs',
  'ops/scripts/evidence.mjs',
];

/** The regular expression source of a glob, without anchors. */
function globSource(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '{') {
      const close = glob.indexOf('}', i);
      if (close < 0 || glob.slice(i + 1, close).includes('{')) throw new Error(`unclosed or nested "{" in glob ${JSON.stringify(glob)}`);
      re += `(?:${glob.slice(i + 1, close).split(',').map(globSource).join('|')})`;
      i = close;
    } else if (c === '}') throw new Error(`unmatched "}" in glob ${JSON.stringify(glob)}`);
    else if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return re;
}

/** A glob as an anchored regular expression. Throws on an unclosed, nested or unmatched brace. */
export function globRegex(glob) {
  return new RegExp(`^${globSource(glob)}$`);
}

/**
 * A path as a case-insensitive, Windows-tolerant file system would read it, for the places a mismatch must never LIGHTEN a result:
 * lower case, no `.` segment, no alternate-data-stream suffix (`name:stream`) and no trailing dots or spaces on a segment (Windows
 * drops them). `OPS/scripts/./Review-Tier.mjs.` folds to `ops/scripts/review-tier.mjs`. 8.3 short names (`REVIEW~1.MJS`) cannot be
 * resolved by reading a string and are not folded. Git paths themselves stay case-sensitive; this only widens what counts as protected.
 */
export const foldPath = (file) => String(file).split('/').filter((s) => s !== '.').map((s) => s.split(':')[0].replace(/[. ]+$/, '').toLowerCase()).join('/');

const PROTECTED = SELF_PROTECTED.map(globRegex);
const PROTECTED_FOLDED = SELF_PROTECTED.map((g) => globRegex(g.toLowerCase()));
/**
 * True when a change to <file> (a repo-relative Git path) must select every group. Case-folded (see foldPath): `OPS/scripts/review-tier.mjs`
 * and `.GitHub/workflows/ci.yml` are protected too, because a checkout on a case-insensitive file system writes the same file.
 */
export const isSelfProtected = (file) => PROTECTED.some((re) => re.test(file)) || PROTECTED_FOLDED.some((re) => re.test(foldPath(file)));

const bad = (why) => {
  throw new Error(`path map: ${why}`);
};
/** Refuse a key this code does not know: a reader never skips what it cannot interpret. */
const onlyKeys = (obj, allowed, where) => {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) bad(`unknown key "${k}" in ${where}`);
};
const isList = (v, ok) => Array.isArray(v) && v.every((x) => typeof x === 'string' && ok(x));

/**
 * Validate a parsed map and compile it: { schema, groups, always, rules, entries, tiers, tierEntries, default }.
 * `entries` is every rule's patterns flattened in rule order ({ id, glob, groups, re }), so the
 * first matching entry is the first matching rule; `tierEntries` does the same for the place
 * tiers ({ id, glob, tier, class, why, re }). Throws on anything malformed or on
 * a schema this code does not know: a reader never guesses.
 */
export function compilePathMap(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) bad('not an object');
  if (map.schema !== MAP_SCHEMA) bad(`unknown schema ${JSON.stringify(map.schema)}`);
  onlyKeys(map, ['schema', 'groups', 'always', 'rules', 'tiers', 'default'], 'the map');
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
  // An empty list would drop every T1 place to T2, so it is refused like a missing one.
  if (!Array.isArray(map.tiers) || !map.tiers.length) bad('"tiers" must be a non-empty list');
  const globOf = (glob, id) => {
    try {
      return globRegex(glob);
    } catch (e) {
      return bad(`rule ${id}: ${e.message}`);
    }
  };
  const ids = new Set();
  const entries = [];
  const rules = map.rules.map((r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) bad('a rule is not an object');
    onlyKeys(r, ['id', 'why', 'paths', 'groups'], `rule ${JSON.stringify(r.id)}`);
    if (typeof r.id !== 'string' || !r.id || ids.has(r.id)) bad(`rule without a unique id: ${JSON.stringify(r?.id)}`);
    ids.add(r.id);
    if ('why' in r && typeof r.why !== 'string') bad(`rule ${r.id}: "why" must be text`);
    if (!isList(r.paths, (p) => p.length > 0) || !r.paths.length) bad(`rule ${r.id}: "paths" must be a non-empty list of globs`);
    if (!isList(r.groups, (g) => known.has(g))) bad(`rule ${r.id}: "groups" must be a list of known groups`);
    for (const glob of r.paths) entries.push({ id: r.id, glob, groups: [...r.groups], re: globOf(glob, r.id) });
    return { id: r.id, paths: [...r.paths], groups: [...r.groups] };
  });
  const tierIds = new Set();
  const tierEntries = [];
  const tiers = map.tiers.map((r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) bad('a tier rule is not an object');
    onlyKeys(r, ['id', 'why', 'class', 'paths', 'except', 'tier'], `tier rule ${JSON.stringify(r.id)}`);
    if (typeof r.id !== 'string' || !r.id || tierIds.has(r.id)) bad(`tier rule without a unique id: ${JSON.stringify(r?.id)}`);
    tierIds.add(r.id);
    if ('why' in r && typeof r.why !== 'string') bad(`tier rule ${r.id}: "why" must be text`);
    if ('class' in r && !CLASSES.includes(r.class)) bad(`tier rule ${r.id}: "class" must be one of ${CLASSES.join(', ')}`);
    if (!isList(r.paths, (p) => p.length > 0) || !r.paths.length) bad(`tier rule ${r.id}: "paths" must be a non-empty list of globs`);
    if (!isList(r.except ?? [], (p) => p.length > 0)) bad(`tier rule ${r.id}: "except" must be a list of globs`);
    if (!TIERS.includes(r.tier)) bad(`tier rule ${r.id}: "tier" must be one of ${TIERS.join(', ')}`);
    const except = (r.except ?? []).map((g) => globOf(g, r.id));
    const exceptFolded = (r.except ?? []).map((g) => globOf(g.toLowerCase(), r.id));
    for (const glob of r.paths) tierEntries.push({ id: r.id, glob, tier: r.tier, class: r.class ?? 'code', why: r.why ?? '', re: globOf(glob, r.id), except, reFolded: globOf(glob.toLowerCase(), r.id), exceptFolded });
    return { id: r.id, paths: [...r.paths], tier: r.tier };
  });
  return { schema: map.schema, groups: [...groups], always: [...(map.always ?? [])], rules, entries, tiers, tierEntries, default: { groups: [...groups], tier: def.tier } };
}

/**
 * The first key that appears twice in one object of a JSON text, or null. JSON.parse keeps the last of
 * two equal keys, so a second "tiers" would silently replace the first. The text must already parse.
 */
export function duplicateKey(text) {
  const stack = []; // one entry per open container: { keys: Set, expectKey } for an object, null for an array
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{') stack.push({ keys: new Set(), expectKey: true });
    else if (c === '[') stack.push(null);
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',' && stack.at(-1)) stack.at(-1).expectKey = true;
    else if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const top = stack.at(-1);
      if (top?.expectKey) {
        const key = JSON.parse(text.slice(i, j + 1));
        if (top.keys.has(key)) return key;
        top.keys.add(key);
        top.expectKey = false;
      }
      i = j;
    }
  }
  return null;
}

/** Parse and compile map text (a file, or `git show <base>:.github/path-map.json`); a duplicate key is refused. */
export function parsePathMap(text, where = MAP_FILE) {
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    bad(`${where} is not valid JSON (${e.message})`);
  }
  const dup = duplicateKey(text);
  if (dup !== null) bad(`${where} has the key ${JSON.stringify(dup)} twice in one object`);
  return compilePathMap(json);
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
  return parsePathMap(text, file);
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
  return parsePathMap(git('show', `${commit}:${MAP_FILE}`), `${MAP_FILE} at ${commit.slice(0, 12)}`);
}

/**
 * The compiled map from a GitHub contents-API record of .github/path-map.json at some commit (`gh api repos/<r>/contents/<path>?ref=<sha>`).
 * A record that is not a regular file (a symlink, a folder, a submodule) or not strict base64, and a map that does not parse, are refused.
 */
export function mapFromContents(record, where = MAP_FILE) {
  const text = contentsText(record);
  if (text === null) bad(`${where} is not a readable regular file`);
  return parsePathMap(text, where);
}

/** The text of a contents-API record of a regular file (strict base64), or null for anything else (a symlink, a folder, a submodule). */
export function contentsText(record) {
  const b64 = typeof record?.content === 'string' ? record.content.replace(/\s/g, '') : '';
  if (record?.type !== 'file' || record.encoding !== 'base64' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) return null;
  return Buffer.from(b64, 'base64').toString('utf8');
}

/**
 * Resolve a `--base` spec of the checkout at `dir` to { sha, mergeBase, head }. The map is read at
 * `sha` (the base tip) and the changed paths, uncommitted and untracked ones included, are taken
 * from `mergeBase` as a pull request's are. Only two forms name a base: `origin/<name>` or
 * `refs/remotes/origin/<name>`, resolved as exactly that remote-tracking ref (so a tag or a branch
 * of the same name cannot stand in), and a full 40-hex commit id. A literal `HEAD`, `HEAD~n`, tags
 * (`refs/tags/*`, or a name that looks like a short id), local branches, short ids and the refs of
 * other remotes are refused. A base equal to HEAD, or one that contains HEAD (a branch with
 * nothing committed yet, or one behind a fetched base), is fine: the map is read as committed at
 * the base, and a change to the map itself is a self-protected path.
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
  let sha = null;
  if (/^(refs\/remotes\/)?origin\/./.test(spec)) {
    // the ref itself, by its full name: `rev-parse refs/remotes/origin/x` would also read a TAG or a branch named "refs/remotes/origin/x"
    // when the remote-tracking ref is missing (git tries refs/tags/<name> and refs/heads/<name> next), so ask show-ref for exactly this ref
    const ref = `refs/remotes/${spec.replace(/^refs\/remotes\//, '')}`;
    try {
      git('show-ref', '--verify', '--quiet', ref);
      sha = commit(ref);
    } catch {
      sha = null;
    }
  }
  else if (/^[0-9a-f]{40}$/.test(spec)) sha = commit(spec);
  if (!sha) bad(`cannot resolve --base ${spec} to a commit (accepted: origin/<name> or refs/remotes/origin/<name>, or a full 40-hex commit id; HEAD, tags, branches, short ids and other remotes are not)`);
  const head = git('rev-parse', '--verify', 'HEAD^{commit}');
  let mergeBase;
  try {
    mergeBase = git('merge-base', sha, head);
  } catch {
    bad(`--base ${spec} shares no history with HEAD`);
  }
  return { sha, mergeBase, head };
}

/** True when an entry's pattern matches <file> and none of its `except` patterns does. */
export const matches = (entry, file) => entry.re.test(file) && !entry.except?.some((re) => re.test(file));

/** The first entry of a compiled map matching <file>, or null (then `map.default` applies). */
export function entryFor(map, file) {
  return map.entries.find((e) => e.re.test(file)) ?? null;
}

/**
 * The T1 place rule that is the FIRST match for <file> once it is folded (foldPath): a case variant of a T1 place (`MIGRATIONS/0001-x.mjs`,
 * `.ENV`, `Package.json`) is T1 whatever the map's case-sensitive globs say. A T2 or T3 rule is not widened this way: its case variants
 * stay T2. Null when none matches.
 */
export function foldedT1(map, file) {
  const folded = foldPath(file);
  // first match wins, as in tierFor: a T3 rule listed ahead of a T1 one (a test file under services/) still carves its exception
  const first = map.tierEntries.find((e) => e.reFolded.test(folded) && !e.exceptFolded.some((re) => re.test(folded)));
  return first?.tier === 'T1' ? first : null;
}

/**
 * The place tier of a raw, repo-relative Git path: the first tier rule that matches, else the map's
 * default, which is never below T2 whatever a hand-built map says. { id, tier, class, why, mapped }.
 */
export function tierFor(map, file) {
  const e = map.tierEntries.find((x) => matches(x, file));
  if (e && TIERS.includes(e.tier)) return { id: e.id, tier: e.tier, class: e.class, why: e.why, mapped: true };
  return { id: 'default', tier: map.default?.tier === 'T1' ? 'T1' : 'T2', class: 'code', why: '', mapped: false };
}

/**
 * Parse `git diff --raw --no-renames -z` output into { files, typeChanged }: every changed path, and
 * those whose change is of a kind a path map cannot judge, which select every group (design note,
 * "One map format"): a symlink (120000) or a submodule (160000) added, removed or changed, and a
 * mode change of a file that exists on both sides (a type change such as file to symlink, or
 * 100644 to 100755).
 */
export function parseRawDiff(text) {
  const parts = String(text).split('\0');
  if (parts.at(-1) === '') parts.pop();
  if (parts.length % 2) bad('a raw diff is not meta and path pairs (was --no-renames -z used?)');
  const files = [];
  const typeChanged = [];
  for (let i = 0; i < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) \S+ \S+ [A-Z]\d*$/.exec(parts[i]);
    if (!m) bad(`cannot read the raw diff entry ${JSON.stringify(parts[i])}`);
    const [, from, to] = m;
    files.push(parts[i + 1]);
    const link = (mode) => mode === '120000' || mode === '160000';
    if (link(from) || link(to) || (from !== '000000' && to !== '000000' && from !== to)) typeChanged.push(parts[i + 1]);
  }
  return { files, typeChanged };
}

/**
 * The tracked entries that are a symlink (120000) or a submodule (160000), from `git ls-files -s -z`
 * output. The repository has none, and the selector cannot judge them: a symlink from code into
 * docs/ lets an edit of docs/ change code, and a submodule's content is not in the diff. The path
 * map selftest fails while any exists, so adding one is a deliberate change to that lint.
 */
export function parseLinkEntries(text) {
  const out = [];
  for (const rec of String(text).split('\0')) {
    if (!rec) continue;
    const m = /^(\d{6}) \S+ \d\t([\s\S]+)$/.exec(rec);
    if (!m) bad(`cannot read the ls-files entry ${JSON.stringify(rec)}`);
    if (m[1] === '120000' || m[1] === '160000') out.push(m[2]);
  }
  return out;
}

export function trackedLinkEntries(dir = REPO_ROOT) {
  return parseLinkEntries(execFileSync('git', ['ls-files', '-s', '-z'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }));
}

/**
 * The groups raw, repo-relative Git paths need: { groups, unmapped, protectedPaths, typeChanged }, in
 * the map's group order. An unmapped path, a self-protected one, or a path in `typeChanged` (see
 * parseRawDiff) selects every group of the map (the default is enforced here, not read from
 * `map.default`); an empty list selects none.
 */
export function groupsFor(map, files, typeChanged = []) {
  const picked = new Set();
  const unmapped = [];
  const protectedPaths = [];
  for (const f of files.filter(Boolean)) {
    if (isSelfProtected(f)) protectedPaths.push(f);
    const entry = entryFor(map, f);
    if (!entry) unmapped.push(f);
    else for (const g of entry.groups) picked.add(g);
  }
  const groups = unmapped.length || protectedPaths.length || typeChanged.length ? [...map.groups] : map.groups.filter((g) => picked.has(g));
  return { groups, unmapped, protectedPaths, typeChanged: [...typeChanged] };
}
