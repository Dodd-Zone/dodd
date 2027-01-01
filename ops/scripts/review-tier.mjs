#!/usr/bin/env node
// review-tier.mjs: the review tier of a diff, from its changed paths (and, for CSS and SVG, the
// whole file) only. Deterministic and read-only; no model, no network beyond `gh api` GETs.
//
//   node ops/scripts/review-tier.mjs --base <ref> --head <ref> [--cwd <repo>]
//   node ops/scripts/review-tier.mjs --pr <n> --repo <owner/name>
//   options: --floor T1|T2|T3   never report a tier below this (also DODD_REVIEW_TIER_FLOOR)
//            --level-only       leave `review` out and don't read what only it needs (the merge queue asks this way)
//
// Prints one JSON object: { tier, reasons[], files: [{ path, class, tier, rule }], source, floor, review: { needed, reasons[] }, ci: { groups, all } } (ci: the CI groups the
// same map selects for the diff; `all` when every group is selected).
// `source` carries the exact commits that were classified (base, head, merge base).
// `review.needed` is the review the change needs: none, one or full (lib/review-gate.mjs, with the limits of the base commit). A local diff
// does not say who wrote it, so there it is "full" for T1 and null (no answer) for the rest.
// Exit 0: classified. Exit 2: usage error or any read error (unknown ref, gh failure, a
// truncated or malformed file list, an unreadable tree or blob, an unknown status or mode);
// there is no output tier then, so a gate that needs "T3" never gets it by accident.
//
// The tier of a diff is the highest of its files (T1 critical > T2 standard > T3 light).
//   T3 only for: documentation (docs/**, README.md, CHANGELOG.md, changelog/**), verified test
//        files (*.selftest.*, *.test.*, *.spec.*, selftest.*) and fixture data (json, text, images
//        under fixtures/), and pure visual CSS or a plain docs SVG whose whole text loads and
//        runs nothing. Runners, helpers and config inside test folders are code, so T2. Code
//        can never be T3.
//   T1 for paths that write data, decide permissions, hold secrets, own or kill processes,
//        upgrade, migrate, roll back or release, activate or approve, run as hooks, define CI,
//        or pin dependencies (manifests, lockfiles; a private package's manifest that only gets new `exports` is T2, exportsOnly). The T1 places are the `tiers` of .github/path-map.json; T1_TOKENS stays here.
//   T2 for everything else, including any path no rule names (unknown is T2, never T3),
//        and for the instructions agents execute (CLAUDE.md, SKILL.md, prompts, templates),
//        wherever they sit, fixtures and docs included.
// A rename counts as the higher of its old and new class: a pure rename into a T3 path can
// never hide code. File modes are compared on both sides: a symlink or submodule on either side,
// a type change or an execute-bit change is T1, and an executable "document" is T1.
//
// The place rules (which path is T1, T2 or T3) are data: the `tiers` list of .github/path-map.json, read
// through ops/scripts/lib/path-map.mjs, first match wins, a path no rule names is T2. What stays in
// this file are the invariants, and they can only RAISE a tier, whatever the map says: code is never
// T3 (a T3 place needs a doc, picture or verified-test kind of file), an instruction file is at least
// T2, CSS and SVG are read as whole files, the T1 path tokens apply, a path in SELF_PROTECTED (the map, its
// loader, this classifier, the selector, .github/**, the council scripts) is T1, and a mode, symlink or
// submodule change is T1. An invariant that lifts a map's tier still lets the others run. A map that cannot
// be read or is not valid is an error (exit 2), never a lower tier. In git mode the map is this checkout's own
// (core's) and a repository (--cwd, else the current folder) that has a map of its own is refused; in --pr mode the
// map is the one committed at the PR's base commit (read through the API), classified by this checkout's code.
//
// DEFAULT_FLOOR is the rollback: set it to 'T2' and no diff is ever T3 again.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghEnvFor } from '../../packages/core-lib/src/gh-accounts.mjs';
import { ghStart } from '../../packages/core-lib/src/program-paths.mjs';
import { MAP_FILE, contentsText, duplicateKey, foldedT1, groupsFor, isSelfProtected, loadPathMap, mapFromContents, tierFor } from './lib/path-map.mjs';
import { FIXTURE_DATA, RULE_FILE, SMALL_CHANGE, TEST_NAME, notSmall, parseReviewRule } from './lib/review-gate.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const DEFAULT_FLOOR = 'T3';
const SEVERITY = { T3: 0, T2: 1, T1: 2 };
const TIERS = ['T1', 'T2', 'T3'];
const higher = (a, b) => (SEVERITY[a] >= SEVERITY[b] ? a : b);

/** Raised for any read problem; the CLI turns it into exit 2. */
export class TierError extends Error {}

let defaultMap;
/** The compiled path map of this checkout, read once; a map that cannot be read is a TierError. */
function checkoutMap() {
  if (!defaultMap) {
    try {
      defaultMap = loadPathMap();
    } catch (e) {
      throw new TierError(`the path map cannot be used: ${e.message}`);
    }
  }
  return defaultMap;
}

// --- instructions agents execute (T2, never docs and never a test): the map ranks them ahead of the
// test and docs rules, and this pattern keeps them out of T3 even if a map does not, so
// fixtures/skills/SKILL.md or docs/CLAUDE.md is still an instruction.
const INSTRUCTION = /(?:^|\/)(?:CLAUDE|AGENTS|GEMINI|SKILL|prompt)\.md$|(?:^|\/)(?:CLAUDE|Codex)\.core\.md$|^\.(?:claude|agents|codex)\/|^templates\/|(?:^|\/)agents\/[^/]+\.md$|^\.github\/pull_request_template\.md$/;
// ...and its case-folded form, used only to lift a T3 place (never to exempt a file from the path words): docs/claude.md is CLAUDE.md on a case-insensitive checkout.
const INSTRUCTION_ANY_CASE = new RegExp(INSTRUCTION.source, 'i');

// --- test-only (T3): verified by name, never by folder alone (the map names them; these patterns are
// the invariant that a T3 place must be one of them or a document, picture or stylesheet). A runner, helper or config inside
// a tests folder (e2e/run.mjs, e2e/lib/*, fixtures/*.mjs, e2e/known-bugs.json) can be loaded by
// CI or by code, so it is code and stays T2. Fixture DATA (json, text, images) is T3. (TEST_NAME, FIXTURE_DATA: lib/review-gate.mjs)

// A T3 place is honoured only for these kinds of file: a doc, a picture, a stylesheet, a verified test
// or fixture data. Anything else is code, and code is never T3.
const T3_KIND = /\.(?:md|png|jpe?g|gif|webp|svg|css|txt|csv)$/i;

// Whole-word tokens of a path (split on anything that is not a letter or digit), each one
// naming a T1 concern. A token must be a whole word: `updates` (a page) does not match
// `update` (the upgrade path), `tokens.css` is CSS and never reaches this rule.
export const T1_TOKENS = {
  'data writes': ['write', 'writes', 'atomic', 'backup', 'restore'],
  permissions: ['permission', 'permissions', 'grant', 'grants', 'access', 'auth', 'policy', 'guard', 'guards', 'gate'],
  secrets: ['secret', 'secrets', 'credential', 'credentials', 'redact', 'leak', 'password', 'keychain'],
  'process ownership': ['kill', 'stop', 'start', 'startup', 'spawn', 'supervisor', 'supervised', 'supervise', 'ownership', 'launch', 'launcher', 'lease', 'lock', 'locks', 'process', 'windows'],
  'upgrade, migration, rollback or release': ['upgrade', 'update', 'migrate', 'migration', 'migrations', 'rollback', 'release', 'releases', 'publish', 'train', 'staging', 'artifact', 'provenance', 'install', 'installed', 'sync', 'attach', 'setup', 'move', 'commit', 'outward'],
  'activation or approval': ['activation', 'activate', 'approve', 'approval', 'approvals'],
  hooks: ['hook', 'hooks'],
};
// Data nouns that name a write in a library but only a view in the dashboard's components and pages:
// an Inbox page is not an inbox write. They count everywhere except the dashboard UI.
export const WEAK_TOKENS = ['actions', 'inbox', 'triage', 'decisions', 'decision', 'claims', 'private'];
const DASHBOARD_UI = /^apps\/control-plane\/(?:components\/|app\/(?:.*\/)?(?:page|layout|loading|error|not-found)\.tsx$)/;
const TOKEN_CONCERN = new Map();
for (const [concern, words] of Object.entries(T1_TOKENS)) for (const w of words) TOKEN_CONCERN.set(w, concern);

const CODE_EXT = /\.(?:[cm]?[jt]sx?|json|ya?ml|sh|bat|ps1|cmd|py|toml|d\.[cm]?ts)$/i;

// --- file modes: the only ones git writes. Anything else is a malformed record.
const MODES = new Set(['000000', '100644', '100755', '120000', '160000']);
const STATUSES = new Set(['added', 'removed', 'modified', 'renamed', 'copied', 'typechange']);

/**
 * Normalise a git path: slashes forward and no `.` segment (`ops/scripts/./review-tier.mjs` is `ops/scripts/review-tier.mjs`: a path
 * that only differs by a dot segment must never be read as another, lighter file). Rejects anything that is not a clean relative path.
 */
export function normalizePath(p) {
  const s = String(p ?? '').replace(/\\/g, '/').split('/').filter((seg) => seg !== '.').join('/');
  if (!s || s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split('/').some((seg) => seg === '..' || seg === '')) {
    throw new TierError(`unusable path ${JSON.stringify(String(p))}`);
  }
  return s;
}

function tokensOf(p) {
  return p.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

// --- CSS and SVG are "visual" only while their WHOLE text loads nothing and runs nothing. The
// file is read at the head (never judged by its added lines: a url( or @import can be split
// across lines and across diff hunks), decoded as text, and scanned in full. A file that cannot
// be read, is not UTF-8 text, or is too large is not shown to be visual, so it is T2.
export const MAX_VISUAL_BYTES = 1 << 20;

/** Decode file bytes as UTF-8 text, or null when it is binary, not UTF-8, or too large. */
export function decodeText(buf) {
  if (!Buffer.isBuffer(buf) || buf.length > MAX_VISUAL_BYTES || buf.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return null;
  }
}

/** CSS with comments removed and escapes resolved, so `@\69mport` and `u\72l(` read as written. */
function cssUnescape(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([\s\S])/g, (m, hex, ch) => {
    if (ch !== undefined) return ch;
    const n = parseInt(hex, 16);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '�';
  });
}

const SCHEME_OR_NET = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** Why a text loads something from outside the repository, or null: external @import and url(). */
function loadProblem(t) {
  const imports = [...t.matchAll(/@import\b/gi)].length;
  const targets = [...t.matchAll(/@import\b\s*(?:url\(\s*)?["']?\s*([^"')\s;]*)/gi)].map((m) => m[1]);
  if (targets.length !== imports) return 'an @import it cannot read';
  for (const target of targets) {
    if (!target || SCHEME_OR_NET.test(target)) return `@import of ${target || 'nothing'}`;
  }
  for (const m of t.matchAll(/url\(\s*["']?\s*([^"')]*)/gi)) {
    const target = m[1].trim();
    if (SCHEME_OR_NET.test(target) && !/^data:image\//i.test(target)) return `url(${target.slice(0, 40)})`;
  }
  return null;
}

/** Why a CSS text is not pure visual CSS, or null. */
export function cssProblem(text) {
  const t = cssUnescape(text);
  if (/expression\s*\(|behavior\s*:|-moz-binding|(?:java|vb)script\s*:/i.test(t)) return 'a script hook';
  if (/["']\s*(?:[a-z][a-z0-9+.-]*:|\/\/)(?!image\/)/i.test(t)) return 'a string that names an outside address';
  return loadProblem(t);
}

const NAMED_ENTITIES = { colon: ':', Tab: '', NewLine: '', lpar: '(', rpar: ')', sol: '/', quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };

/** Why an SVG text is not a plain picture, or null. */
export function svgProblem(text) {
  const t = text
    .replace(/&#x([0-9a-f]+);?|&#(\d+);?/gi, (m, hex, dec) => {
      const n = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '�';
    })
    .replace(/&([A-Za-z]+);/g, (m, name) => (Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : m));
  if (/<[\w.:-]*(?:script|foreignobject|iframe|embed|object|use|image|animate|set|handler|listener)\b/i.test(t)) return 'a script, foreign or external element';
  if (/<!ENTITY|<!DOCTYPE|<\?xml-stylesheet/i.test(t)) return 'a DOCTYPE, entity or stylesheet instruction';
  if (/\bon[a-z]+\s*=/i.test(t)) return 'an event handler';
  if (/(?:java|vb)script\s*:|data:text\/html/i.test(t)) return 'a script URL';
  if (/\b(?:href|src|action|formaction)\s*=\s*["']?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(t)) return 'an external reference';
  return loadProblem(cssUnescape(t));
}

function pictureOk(entry, problemOf, what) {
  if (entry.status === 'removed') return { ok: true };
  if (typeof entry.content !== 'string') return { ok: false, why: `its content could not be read as text, so it is not shown to be ${what}` };
  const bad = problemOf(entry.content);
  return bad ? { ok: false, why: `has ${bad}` } : { ok: true };
}

/**
 * The class of one path, without rename or mode handling: { class, tier, rule, why }. The tier is the
 * map's place tier (`map` defaults to this checkout's), then the invariants, which only raise it.
 */
export function classifyPath(rawPath, entry = {}, map = checkoutMap()) {
  const p = normalizePath(rawPath);
  const hit = (cls, tier, rule, why) => ({ class: cls, tier, rule, why });
  // The map, its loader, the classifier and the CI policy are T1 whatever the map says: a map cannot lighten itself.
  if (isSelfProtected(p)) return hit('critical', 'T1', 'self-protected', 'path map, classifier, selector or CI policy (SELF_PROTECTED)');
  const place = tierFor(map, p);
  const instruction = INSTRUCTION.test(p);
  const testish = TEST_NAME.test(p) || FIXTURE_DATA.test(p);
  let r = hit(place.class, place.tier, place.id, place.why);
  if (place.tier === 'T3') {
    // Each invariant lifts the tier and lets the next one run (a lifted code file still meets the path tokens).
    if (instruction || INSTRUCTION_ANY_CASE.test(p)) r = hit('instruction', 'T2', 'instruction', 'instructions agents execute');
    else if (!testish && !T3_KIND.test(p)) r = hit('code', 'T2', 'never-t3', `code is never T3 (the map says ${place.id})`);
    else if (/\.svg$/i.test(p)) {
      const c = pictureOk(entry, svgProblem, 'a plain picture');
      if (!c.ok) r = hit('code', 'T2', 'svg-unproven', `SVG that is not shown to be a plain picture: ${c.why}`);
    } else if (/\.css$/i.test(p)) {
      const c = pictureOk(entry, cssProblem, 'pure visual CSS');
      if (!c.ok) r = hit('code', 'T2', 'css-unproven', `CSS that is not shown to be visual only: ${c.why}`);
    }
  }
  // A case variant of a T1 place is T1 (the map's globs are case-sensitive, a checkout on Windows or macOS is not).
  if (r.tier !== 'T1') {
    const folded = foldedT1(map, p);
    if (folded) r = hit('critical', 'T1', `${folded.id}:case-folded`, `${folded.why || 'T1 place'} (matched after case folding)`);
  }
  if (r.tier === 'T1') return r;
  const codeLike = CODE_EXT.test(p) || !/\.[a-z0-9]+$/i.test(p);
  if (r.tier === 'T2' && codeLike && !instruction && !testish) {
    const concerns = new Set(tokensOf(p).map((t) => TOKEN_CONCERN.get(t) ?? (!DASHBOARD_UI.test(p) && WEAK_TOKENS.includes(t) ? 'data writes' : null)).filter(Boolean));
    if (concerns.size) return hit('critical', 'T1', 'concern', [...concerns].join(', '));
  }
  return place.mapped || r.rule !== place.id ? r : hit('code', r.tier, 'default', CODE_EXT.test(p) ? 'code or configuration' : 'unknown path (unknown is T2)');
}

// --- a package manifest that only gets new `exports` (T2). Everything that is not certain keeps it T1.
const MANIFEST_RULE = 'manifest-lock';
const MANIFEST = /^((?:[^/]+\/)+)package\.json$/; // not the root manifest: that one is the workspace

/** Every file an `exports` value names. Throws on anything but a path or conditions with paths. */
function exportTargets(value) {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not a path');
  return Object.values(value).flatMap(exportTargets);
}

/**
 * True when <entry> does nothing but add exports to a package that is private before and after: every export of the base is still there,
 * unchanged and in the same order, and each new one names files of that package and takes nothing over from an old pattern.
 * `entry.manifest` = { before, after (the two texts, or null), hasFile(path) at the head, hadFile(path) at the merge base }.
 */
export function exportsOnly({ status, path: p, oldMode, mode, manifest }) {
  const dir = MANIFEST.exec(p)?.[1];
  if (!dir || status !== 'modified' || oldMode !== '100644' || mode !== '100644' || !manifest) return false;
  try {
    const [before, after] = [manifest.before, manifest.after].map((text) => {
      const json = JSON.parse(text);
      if (duplicateKey(text) !== null || json.private !== true || !json.exports || typeof json.exports !== 'object' || Array.isArray(json.exports)) throw new Error('not a private package with an exports list');
      return json;
    });
    const rest = (json) => JSON.stringify({ ...json, exports: null });
    const old = Object.entries(before.exports);
    const isNew = ([key]) => !Object.hasOwn(before.exports, key);
    const now = Object.entries(after.exports);
    if (rest(before) !== rest(after) || JSON.stringify(now.filter((e) => !isNew(e))) !== JSON.stringify(old)) return false;
    // Did an old pattern give a file for this name? Then the new export would take its place.
    const wasThere = (key) => old.some(([pattern, value]) => {
      const [start, end] = pattern.split('*');
      if (end === undefined || !key.startsWith(start) || !key.endsWith(end) || key.length < start.length + end.length) return false;
      const name = key.slice(start.length, key.length - end.length);
      return exportTargets(value).some((t) => manifest.hadFile(dir + t.replaceAll('*', name).slice(2)));
    });
    const isOwnFile = (target) => {
      const parts = target.split('/');
      if (!/^\.\/[\w@.+/-]+$/.test(target) || parts.slice(1).some((x) => ['', '.', '..', 'node_modules'].includes(x))) return false;
      // a folder with a manifest of its own is another package
      const inner = parts.slice(1, -1).some((_, i) => manifest.hasFile(`${dir}${parts.slice(1, i + 2).join('/')}/package.json`));
      return !inner && manifest.hasFile(dir + target.slice(2));
    };
    return old.every(([key]) => key.startsWith('.')) && now.filter(isNew).every(([key, value]) => /^\.(?:\/[\w@.+-]+)*$/.test(key) && !wasThere(key) && exportTargets(value).every(isOwnFile));
  } catch {
    return false;
  }
}

const EXEC = '100755';
const LINKS = new Set(['120000', '160000']);

/** Why the modes of a change make it critical, or null. Unset modes (a bare path) say nothing. */
function modeProblem(entry, base) {
  const { oldMode, mode } = entry;
  for (const m of [oldMode, mode]) {
    if (m !== undefined && !MODES.has(m)) throw new TierError(`${entry.path}: invalid file mode ${JSON.stringify(m)}`);
  }
  if (entry.status === 'typechange') return 'type change';
  if (LINKS.has(oldMode) || LINKS.has(mode)) return `symlink or submodule (${LINKS.has(mode) ? 'new' : 'old'} side)`;
  const was = oldMode === EXEC;
  const is = mode === EXEC;
  if (oldMode !== undefined && mode !== undefined && oldMode !== '000000' && mode !== '000000' && was !== is) return 'execute bit changed';
  if ((was || is) && base.tier === 'T3' && !TEST_NAME.test(normalizePath(entry.path)) && !FIXTURE_DATA.test(normalizePath(entry.path))) return 'executable file at a documentation or CSS path';
  return null;
}

/** One changed file { path, status, oldPath?, oldMode?, mode?, content? } to { path, class, tier, rule, why }. */
export function classifyEntry(entry, map = checkoutMap()) {
  if (entry.status !== undefined && !STATUSES.has(entry.status)) throw new TierError(`${entry.path}: unknown change status ${JSON.stringify(entry.status)}`);
  const base = classifyPath(entry.path, entry, map);
  let result = { ...base };
  if (base.rule === MANIFEST_RULE && exportsOnly(entry)) {
    // What the other rules say about the place still counts: a package in a T1 place, or with a T1 word in its path, stays T1.
    const place = classifyPath(entry.path, entry, { ...map, tierEntries: map.tierEntries.filter((e) => e.id !== MANIFEST_RULE) });
    if (place.tier !== 'T1') result = { class: 'code', tier: 'T2', rule: 'exports-only', why: 'only the exports of a private package changed' };
  }
  const mode = modeProblem(entry, base);
  if (mode) result = { class: 'critical', tier: 'T1', rule: 'mode', why: mode };
  if (entry.oldPath) {
    const old = classifyPath(entry.oldPath, { ...entry, path: entry.oldPath, content: undefined }, map);
    if (SEVERITY[old.tier] > SEVERITY[result.tier]) result = { ...old, rule: `rename-from:${old.rule}`, why: `renamed from ${old.why}` };
  }
  return { path: normalizePath(entry.path), ...(entry.oldPath ? { from: normalizePath(entry.oldPath) } : {}), ...result };
}

/** Classify a whole diff. `floor` lifts a lower result (the rollback switch). */
export function classifyDiff(entries, { floor = DEFAULT_FLOOR, map = checkoutMap() } = {}) {
  if (!TIERS.includes(floor)) throw new TierError(`unknown floor ${JSON.stringify(floor)}`);
  const files = entries.map((e) => classifyEntry(e, map));
  let tier = 'T3';
  const reasons = [];
  if (!files.length) {
    tier = 'T2';
    reasons.push('no changed files: nothing shows the change is light, so T2');
  } else {
    for (const f of files) tier = higher(tier, f.tier);
    const driving = files.filter((f) => f.tier === tier);
    const list = driving.slice(0, 8).map((f) => `${f.path}: ${f.why} (${f.rule})`);
    if (tier === 'T3') reasons.push(`all ${files.length} file(s) are documentation, test-only or pure visual CSS`);
    else reasons.push(...list, ...(driving.length > list.length ? [`+${driving.length - list.length} more at ${tier}`] : []));
  }
  if (SEVERITY[floor] > SEVERITY[tier]) {
    reasons.push(`floor ${floor} applies (was ${tier})`);
    tier = floor;
  }
  return { tier, reasons, files: files.map(({ path: p, from, class: cls, tier: t, rule }) => ({ path: p, ...(from ? { from } : {}), class: cls, tier: t, rule })), floor };
}

// --- sources of changed files

const VISUAL_FILE = /\.(?:css|svg)$/i;
/** Is this a changed package manifest whose two texts are worth reading (exportsOnly)? */
const hasTwoManifests = (e) => e.status === 'modified' && e.oldMode === '100644' && e.mode === '100644' && MANIFEST.test(e.path);

function gitRun(cwd, args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (r.error) throw new TierError(`git could not start: ${r.error.message}`);
  if (r.status !== 0) throw new TierError(`git ${args[0]} failed: ${String(r.stderr || '').trim().split('\n')[0]}`);
  return r.stdout;
}

/** The files changed from the merge base of <base> and <head> to <head>, as a pull request shows them. */
export function entriesFromGit({ base, head, cwd = process.cwd() }) {
  const sha = {};
  for (const [name, ref] of [['base', base], ['head', head]]) {
    if (!ref || /^-/.test(ref)) throw new TierError(`bad ref ${JSON.stringify(ref)}`);
    sha[name] = gitRun(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
  }
  const mergeBase = gitRun(cwd, ['merge-base', sha.base, sha.head]).trim();
  if (!/^[0-9a-f]{40}$/.test(mergeBase)) throw new TierError('no merge base');
  // Options and -c overrides so no user or repository configuration (diff.ignoreSubmodules,
  // submodule.<name>.ignore, an external diff driver, diff.renames) can hide an entry.
  const raw = gitRun(cwd, ['-c', 'diff.ignoreSubmodules=none', '-c', 'diff.external=', '-c', 'diff.renames=true', 'diff', '--raw', '-z', '--no-color', '--ignore-submodules=none', '--find-renames', '--no-ext-diff', '--no-textconv', `${sha.base}...${sha.head}`, '--']);
  const parts = raw.split('\0');
  const entries = [];
  const letters = new Map([['A', 'added'], ['M', 'modified'], ['D', 'removed'], ['T', 'typechange']]);
  for (let i = 0; i < parts.length && parts[i]; ) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])(\d*)$/.exec(parts[i]);
    if (!m) throw new TierError(`unreadable diff line ${JSON.stringify(parts[i])}`);
    const [, oldMode, newMode, letter] = m;
    if (letter === 'R' || letter === 'C') {
      entries.push({ status: letter === 'R' ? 'renamed' : 'copied', oldPath: parts[i + 1], path: parts[i + 2], oldMode, mode: newMode });
      i += 3;
    } else {
      const status = letters.get(letter);
      if (!status) throw new TierError(`unsupported change status ${letter} (unmerged or unknown)`);
      entries.push({ status, path: parts[i + 1], oldMode, mode: newMode });
      i += 2;
    }
  }
  for (const e of entries) {
    if (VISUAL_FILE.test(e.path) && e.status !== 'removed' && e.mode !== '120000' && e.mode !== '160000') {
      // The whole file at the head; null (not text, too big, unreadable) makes it T2.
      const r = spawnSync('git', ['cat-file', 'blob', `${sha.head}:${e.path}`], { cwd, maxBuffer: MAX_VISUAL_BYTES + 1, windowsHide: true });
      e.content = r.status === 0 ? decodeText(r.stdout) : null;
    }
    if (hasTwoManifests(e)) {
      const text = (commit) => {
        const r = spawnSync('git', ['cat-file', 'blob', `${commit}:${e.path}`], { cwd, maxBuffer: MAX_VISUAL_BYTES + 1, windowsHide: true });
        return r.status === 0 ? decodeText(r.stdout) : null;
      };
      const isFile = (commit) => (p) => /^100(?:644|755) blob /.test(gitRun(cwd, ['ls-tree', '--full-tree', commit, '--', p]));
      e.manifest = { before: text(mergeBase), after: text(sha.head), hasFile: isFile(sha.head), hadFile: isFile(mergeBase) };
    }
  }
  return { entries, shas: { base: sha.base, head: sha.head, mergeBase } };
}

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA_RE = /^[0-9a-f]{40}$/;

// Only the fields the classifier reads; no patches (the CSS and SVG text comes from the blob).
const FILE_JQ = '.[] | {filename, status, previous_filename, changes} | tojson';

// gh with the account mapping of DODD_GH_ACCOUNTS; DODD_GH_BIN names a Node script to run instead
// (self-tests use a fake). ops/scripts/lib/gh.mjs does the same but caps output at 1 MB, too small for a
// file list, so this reads with a large buffer.
function ghJson(args, what) {
  const env = ghEnvFor(args, process.env);
  const fake = env.DODD_GH_BIN;
  const options = { encoding: 'utf8', env, timeout: 120000, maxBuffer: 1 << 28, windowsHide: true };
  const gh = ghStart(env);
  const r = fake ? spawnSync(process.execPath, [fake, ...args], options) : spawnSync(gh.command, args, { ...options, cwd: gh.cwd });
  if (r.error) throw new TierError(`gh ${what} failed: ${r.error.message}`);
  if (r.status !== 0) throw new TierError(`gh ${what} failed: ${(r.stderr || 'no output').trim().split('\n')[0]}`);
  return r.stdout;
}

function ghObject(args, what) {
  let value;
  try {
    value = JSON.parse(ghJson(args, what));
  } catch (e) {
    throw e instanceof TierError ? e : new TierError(`unreadable ${what}: ${e.message}`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TierError(`unreadable ${what}: not an object`);
  return value;
}

/** path -> { mode, sha, size } for the files of a commit's tree; throws when it is truncated. */
function treeOf(repo, commitSha, what) {
  const tree = ghObject(['api', `repos/${repo}/git/trees/${commitSha}?recursive=1`], what);
  if (tree.truncated || !Array.isArray(tree.tree)) throw new TierError(`the ${what} is truncated or unreadable`);
  const map = new Map();
  for (const t of tree.tree) {
    if (t && typeof t.path === 'string' && (t.type === 'blob' || t.type === 'commit')) map.set(t.path, { mode: t.mode, sha: t.sha, size: t.size });
  }
  return map;
}

function modeFrom(tree, p, what) {
  const entry = tree.get(p);
  if (!entry) throw new TierError(`${p} is not in the ${what}`);
  if (typeof entry.mode !== 'string' || !MODES.has(entry.mode)) throw new TierError(`${p}: invalid file mode ${JSON.stringify(entry.mode)} in the ${what}`);
  return entry;
}

/** The text of a file of a commit's tree, or null when it is too large, not UTF-8 or not exactly what the tree says. Throws when it cannot be had. */
function blobText(repo, file, name) {
  if (!Number.isInteger(file.size) || file.size > MAX_VISUAL_BYTES) return null;
  const blob = ghObject(['api', `repos/${repo}/git/blobs/${file.sha}`], 'blob');
  if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new TierError(`${name}: unreadable blob`);
  // Strict base64 whose decoded size equals both reported sizes; anything else stays unread.
  const b64 = blob.content.replace(/\s/g, '');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) return null;
  const buf = Buffer.from(b64, 'base64');
  return blob.size === buf.length && file.size === buf.length ? decodeText(buf) : null;
}

/**
 * The path map as committed at the PR's BASE commit, read through the API and compiled by this checkout's
 * code: a PR cannot lighten its own tier by editing the map (the head's map is never read). A base with no
 * map, a map that is not a regular file, or a schema this code does not know is a TierError, never a lower tier.
 */
export function baseMapOf({ repo, baseSha }) {
  if (!REPO_RE.test(repo ?? '') || !SHA_RE.test(baseSha ?? '')) throw new TierError('baseMapOf needs a repository and a full base sha');
  const f = ghObject(['api', `repos/${repo}/contents/${MAP_FILE}?ref=${baseSha}`], 'base path map');
  try {
    return mapFromContents(f, `${MAP_FILE} at ${baseSha.slice(0, 12)}`);
  } catch (e) {
    throw new TierError(`the base path map cannot be used: ${e.message}`);
  }
}

/** The files of a pull request from the GitHub API (read-only GETs), with both sides' file modes. */
export function entriesFromPr({ pr, repo }) {
  if (!Number.isInteger(pr) || pr < 1) throw new TierError(`bad pull request number ${JSON.stringify(pr)}`);
  if (!REPO_RE.test(repo ?? '')) throw new TierError(`bad repository ${JSON.stringify(repo)}`);
  const meta = ghObject(['api', `repos/${repo}/pulls/${pr}`], 'pull request');
  const headSha = meta.head?.sha;
  const baseTip = meta.base?.sha;
  if (!SHA_RE.test(headSha ?? '') || !SHA_RE.test(baseTip ?? '') || !Number.isInteger(meta.changed_files)) throw new TierError('the pull request has no head or base sha, or no file count');
  const mergeBase = mergeBaseOf(repo, baseTip, headSha);
  const lines = ghJson(['api', '--paginate', `repos/${repo}/pulls/${pr}/files?per_page=100`, '--jq', FILE_JQ], 'files').split('\n').filter((l) => l.trim());
  let files;
  try {
    files = lines.map((l) => JSON.parse(l));
  } catch (e) {
    throw new TierError(`unreadable file list: ${e.message}`);
  }
  if (files.length !== meta.changed_files) throw new TierError(`the file list is incomplete (${files.length} of ${meta.changed_files} files)`);
  const headTree = treeOf(repo, headSha, 'head tree');
  const baseTree = treeOf(repo, mergeBase, 'merge-base tree');
  // What changed between the pinned commits, from their trees. The file list of the pulls API can
  // come from another snapshot, so it is only accepted when it names exactly these paths.
  const changed = changedPaths(baseTree, headTree);
  const covered = new Set();
  const cover = (p) => {
    if (covered.has(p)) throw new TierError(`${p} appears twice in the file list`);
    covered.add(p);
  };
  const statusOf = new Map([['added', 'added'], ['removed', 'removed'], ['modified', 'modified'], ['renamed', 'renamed'], ['copied', 'copied'], ['changed', 'modified']]);
  const entries = files.map((f, i) => {
    if (f === null || typeof f !== 'object' || Array.isArray(f)) throw new TierError(`file record ${i} is not an object`);
    if (typeof f.filename !== 'string' || !f.filename) throw new TierError(`file record ${i} has no name`);
    // Map.get, never object indexing: a status named "constructor" or "toString" must not resolve.
    const status = typeof f.status === 'string' ? statusOf.get(f.status) : undefined;
    if (!status) throw new TierError(`${f.filename}: unknown change status ${JSON.stringify(f.status)}`);
    const moved = status === 'renamed' || status === 'copied';
    if (moved && (typeof f.previous_filename !== 'string' || !f.previous_filename)) throw new TierError(`${f.filename}: ${status} without a source path`);
    if (!moved && f.previous_filename != null && f.previous_filename !== '') throw new TierError(`${f.filename}: a source path on a ${status} file`);
    const oldPath = moved ? f.previous_filename : f.filename;
    cover(f.filename);
    if (moved) {
      if (f.previous_filename === f.filename) throw new TierError(`${f.filename}: a ${status} onto itself`);
      if (status === 'renamed') cover(f.previous_filename);
    }
    const derived = changed.get(f.filename);
    const agrees = derived === (moved ? 'added' : status) && (status !== 'renamed' || changed.get(oldPath) === 'removed') && (status !== 'copied' || baseTree.has(oldPath));
    if (!agrees) throw new TierError(`${f.filename}: the file list says ${status} but the pinned commits say ${derived ?? 'unchanged'}`);
    const oldMode = status === 'added' ? '000000' : modeFrom(baseTree, oldPath, 'merge-base tree').mode;
    const head = status === 'removed' ? null : modeFrom(headTree, f.filename, 'head tree');
    const entry = { status, path: f.filename, ...(moved ? { oldPath } : {}), oldMode, mode: head ? head.mode : '000000', changes: f.changes };
    if (head && VISUAL_FILE.test(f.filename) && head.mode !== '120000' && head.mode !== '160000') {
      entry.content = blobText(repo, head, f.filename);
    }
    if (hasTwoManifests(entry)) {
      const isFile = (tree) => (p) => /^100(?:644|755)$/.test(tree.get(p)?.mode ?? '');
      entry.manifest = { before: blobText(repo, baseTree.get(oldPath), oldPath), after: blobText(repo, head, f.filename), hasFile: isFile(headTree), hadFile: isFile(baseTree) };
    }
    return entry;
  });
  if (covered.size !== changed.size || [...changed.keys()].some((p) => !covered.has(p))) {
    throw new TierError(`the file list does not match the pinned commits (${covered.size} paths listed, ${changed.size} changed)`);
  }
  const pull = { author: meta.user?.id, baseRef: meta.base.ref, sameRepo: typeof meta.head.repo?.full_name === 'string' && meta.head.repo.full_name.toLowerCase() === repo.toLowerCase() };
  return { entries, shas: { base: baseTip, head: headSha, mergeBase }, pull };
}

function mergeBaseOf(repo, base, head) {
  const sha = ghObject(['api', `repos/${repo}/compare/${base}...${head}?per_page=1`], 'comparison').merge_base_commit?.sha;
  if (!SHA_RE.test(sha ?? '')) throw new TierError('the comparison has no merge base');
  return sha;
}

/** path -> added | modified | removed between two trees of treeOf. */
function changedPaths(baseTree, headTree) {
  const changed = new Map();
  for (const [p, h] of headTree) {
    const b = baseTree.get(p);
    if (!b) changed.set(p, 'added');
    else if (b.sha !== h.sha || b.mode !== h.mode) changed.set(p, 'modified');
  }
  for (const p of baseTree.keys()) if (!headTree.has(p)) changed.set(p, 'removed');
  return changed;
}

// --- which review the change needs (lib/review-gate.mjs)

const STAGE = 'stage'; // the integration branch, as in lib/council.mjs

/** The review rule committed at <sha>: { rule }, or { problem } when there is none that can be used. Throws when GitHub does not answer. */
function reviewRuleAt(repo, sha) {
  let record;
  try {
    record = ghObject(['api', `repos/${repo}/contents/${RULE_FILE}?ref=${sha}`], 'review rule');
  } catch (e) {
    if (/HTTP 404/.test(e.message)) return { problem: `the base commit has no ${RULE_FILE} (merge ${STAGE} into the branch)` };
    throw e;
  }
  try {
    return { rule: parseReviewRule(contentsText(record)) };
  } catch (e) {
    return { problem: `${RULE_FILE} of the base commit cannot be used (${e.message})` };
  }
}

/** The T1 reason of everything between `stage` and <head>, for a pull request that goes into another branch, or null. */
function stackedT1(repo, head, stage) {
  const [baseTree, headTree] = [treeOf(repo, mergeBaseOf(repo, stage, head), 'merge-base tree'), treeOf(repo, head, 'head tree')];
  const entries = [...changedPaths(baseTree, headTree)].map(([p, status]) => ({ path: p, status, oldMode: baseTree.get(p)?.mode ?? '000000', mode: headTree.get(p)?.mode ?? '000000' }));
  if (!entries.length) return `it changes nothing that is not in ${STAGE}`;
  const whole = classifyDiff(entries, { map: baseMapOf({ repo, baseSha: stage }) });
  return whole.tier === 'T1' ? whole.reasons[0] : null;
}

const HISTORY = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid commits(first:100){totalCount nodes{commit{author{user{databaseId}} status{context(name:"dodd/council"){description}}}}} timelineItems(itemTypes:[BASE_REF_CHANGED_EVENT,AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT,HEAD_REF_FORCE_PUSHED_EVENT],first:1){filteredCount}}}}'; // totalCount would count every event

/** Why the history of a pull request keeps it from being small, or null: it was stacked or its branch was rewritten, a commit already got a verdict, or somebody else worked on it. Without <verdicts>, a verdict does not count (council-report.mjs: nearly every merged change has one). */
export function historyProblem({ repo, pr, head, accounts, verdicts = true }) {
  const [owner, name] = repo.split('/');
  const pull = ghObject(['api', 'graphql', '-f', `query=${HISTORY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${pr}`], 'history').data?.repository?.pullRequest;
  const commits = pull?.commits;
  const moves = pull?.timelineItems?.filteredCount;
  if (!Array.isArray(commits?.nodes) || !Number.isInteger(moves)) throw new TierError('the history of the pull request is unreadable');
  if (pull.headRefOid !== head) throw new TierError('the pull request has another head now');
  if (moves > 0) return 'it was stacked on another pull request before, or its branch was rewritten';
  if (commits.nodes.length !== commits.totalCount) return 'it has too many commits';
  // Any verdict of the council: a PASS can stand on a commit that got a FIX first. Only the text for a small change is none.
  if (verdicts && commits.nodes.some((c) => c?.commit?.status?.context && !String(c.commit.status.context.description).startsWith(`${SMALL_CHANGE} pr=`))) return 'the council already looked at one of its commits';
  return commits.nodes.every((c) => accounts.has(c?.commit?.author?.user?.databaseId)) ? null : 'it holds a commit that is not from our own accounts';
}

/** { needed: none | one | full, reasons } for a pull request that was classified. Throws when something cannot be read: no answer then. */
export function reviewOf({ repo, pr, loaded, result }) {
  const answer = (needed, ...reasons) => ({ needed, reasons });
  if (result.tier === 'T1') return answer('full', ...result.reasons);
  const { pull, shas, entries } = loaded;
  let { base } = shas;
  if (pull.baseRef !== STAGE) {
    base = ghObject(['api', `repos/${repo}/git/ref/heads/${STAGE}`], 'integration branch').object?.sha;
    if (!SHA_RE.test(base ?? '')) throw new TierError(`${STAGE} did not resolve to a commit`);
    const why = stackedT1(repo, shas.head, base);
    if (why) return answer('full', `it goes into ${pull.baseRef} and counts with what is below it: ${why}`);
  }
  const { rule, problem } = reviewRuleAt(repo, base);
  if (problem) return answer('full', problem);
  if (!pull.sameRepo || !rule.accounts.has(pull.author)) return answer('full', 'it does not come from our own accounts');
  if (pull.baseRef !== STAGE) return answer('one', `it goes into ${pull.baseRef}, not into ${STAGE}`);
  if (result.floor !== 'T3') return answer('one', `floor ${result.floor} applies`);
  const files = result.files.map((f, i) => ({ ...f, status: entries[i].status, changes: entries[i].changes }));
  const patches = () => new Map(ghJson(['api', '--paginate', `repos/${repo}/pulls/${pr}/files?per_page=100`, '--jq', '.[] | {filename, patch} | tojson'], 'patches').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)).map((f) => [f.filename, f.patch]));
  const why = notSmall({ files, limits: rule.small, patches }) ?? historyProblem({ repo, pr, head: shas.head, accounts: rule.accounts });
  return why ? answer('one', why) : answer('none', `a small change: at most ${rule.small.maxLines} lines, no T1 file, and only documentation, tests and CSS or a new check in a test`);
}

// --- CLI

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const take = () => {
      if (i + 1 >= argv.length) throw new TierError(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--base') o.base = take();
    else if (a === '--head') o.head = take();
    else if (a === '--cwd') o.cwd = take();
    else if (a === '--pr') o.prText = take();
    else if (a === '--repo') o.repo = take();
    else if (a === '--floor') o.floor = take();
    else if (a === '--level-only') o.levelOnly = true;
    else throw new TierError(`unknown argument ${JSON.stringify(a)}`);
  }
  return o;
}

/** The map is core's own: a --cwd repository with a map of its own would be classified by the wrong one, so refuse it. */
function refuseForeignMap(cwd = process.cwd()) {
  const top = fs.realpathSync.native(gitRun(cwd, ['rev-parse', '--show-toplevel']).trim());
  if (top !== fs.realpathSync.native(REPO_ROOT) && fs.existsSync(path.join(top, MAP_FILE))) {
    // another checkout of core itself (a sibling worktree) has its own classifier and map: the one to run is that checkout's
    if (fs.existsSync(path.join(top, 'ops', 'scripts', 'review-tier.mjs'))) {
      throw new TierError(`--cwd is another checkout of core (${path.basename(top)}) with its own ${MAP_FILE}, not the one this classifier runs from: run review-tier.mjs from that checkout, or classify the pull request with --pr`);
    }
    throw new TierError(`--cwd is another repository with its own ${MAP_FILE}; this classifier uses the map of its own checkout and would tier it by the wrong one`);
  }
}

/**
 * The CI groups the same diff selects under the same map: { groups, all }. `all` (every group, as an unmapped, self-protected,
 * symlink, submodule or mode-changed path selects) is what the council reporter attests the heavy jobs for.
 */
export function ciGroups(entries, map) {
  const paths = entries.flatMap((e) => [e.path, e.oldPath]).filter(Boolean);
  const link = (m) => LINKS.has(m);
  const typeChanged = entries.filter((e) => e.status === 'typechange' || link(e.oldMode) || link(e.mode) || (e.oldMode && e.mode && e.oldMode !== '000000' && e.mode !== '000000' && e.oldMode !== e.mode)).map((e) => e.path);
  const { groups } = groupsFor(map, paths, typeChanged);
  return { groups, all: groups.length === map.groups.length };
}

export function run(argv, env = process.env) {
  const o = parseArgs(argv);
  const git_ = o.base != null || o.head != null;
  const pr_ = o.prText != null || o.repo != null;
  if (git_ === pr_) throw new TierError('give either --base and --head, or --pr and --repo');
  let floor = DEFAULT_FLOOR;
  for (const f of [env.DODD_REVIEW_TIER_FLOOR, o.floor]) {
    if (f == null || f === '') continue;
    if (!TIERS.includes(f)) throw new TierError(`unknown floor ${JSON.stringify(f)}`);
    floor = higher(floor, f);
  }
  let loaded;
  let source;
  let map;
  if (git_) {
    if (!o.base || !o.head) throw new TierError('--base and --head go together');
    refuseForeignMap(o.cwd);
    loaded = entriesFromGit({ base: o.base, head: o.head, cwd: o.cwd });
    source = { kind: 'git', base: o.base, head: o.head, baseSha: loaded.shas.base, headSha: loaded.shas.head, mergeBase: loaded.shas.mergeBase };
  } else {
    if (!o.prText || !o.repo) throw new TierError('--pr and --repo go together');
    if (!/^\d+$/.test(o.prText)) throw new TierError(`bad pull request number ${JSON.stringify(o.prText)}`);
    loaded = entriesFromPr({ pr: Number(o.prText), repo: o.repo });
    // The classifier is this checkout's (the installed core's); the map is the base commit's, never the head's.
    map = baseMapOf({ repo: o.repo, baseSha: loaded.shas.base });
    source = { kind: 'pr', repo: o.repo, pr: Number(o.prText), baseSha: loaded.shas.base, headSha: loaded.shas.head, mergeBase: loaded.shas.mergeBase, map: 'base' };
  }
  const result = classifyDiff(loaded.entries, map ? { floor, map } : { floor });
  const ci = ciGroups(loaded.entries, map ?? checkoutMap());
  if (o.levelOnly) return { source, ...result, ci };
  const review = pr_ ? reviewOf({ repo: o.repo, pr: Number(o.prText), loaded, result }) : { needed: result.tier === 'T1' ? 'full' : null, reasons: result.tier === 'T1' ? result.reasons : ['a local diff does not say who wrote it: ask with --pr'] };
  return { source, ...result, review, ci };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)), null, 2)}\n`);
  } catch (e) {
    process.stderr.write(`review-tier: ${e instanceof TierError ? e.message : `unexpected ${e?.stack ?? e}`}\n`);
    process.exit(2);
  }
}
