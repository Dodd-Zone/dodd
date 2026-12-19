// FROZEN COPY of ops/scripts/review-tier.mjs at 497359b (before the place tiers moved into .github/path-map.json).
// The oracle of review-tier.selftest.mjs: the new classifier must give the same tier and class on every
// tracked file. Do not edit it to follow the map; a deliberate change of a place tier updates the
// expectation in the selftest and is argued for in its own pull request.
// review-tier.mjs: the review tier of a diff, from its changed paths (and, for CSS and SVG, the
// whole file) only. Deterministic and read-only; no model, no network beyond `gh api` GETs.
//
//   node ops/scripts/review-tier.mjs --base <ref> --head <ref> [--cwd <repo>]
//   node ops/scripts/review-tier.mjs --pr <n> --repo <owner/name>
//   options: --floor T1|T2|T3   never report a tier below this (also DODD_REVIEW_TIER_FLOOR)
//
// Prints one JSON object: { tier, reasons[], files: [{ path, class, tier, rule }], source, floor }.
// `source` carries the exact commits that were classified (base, head, merge base).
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
//        or pin dependencies (manifests, lockfiles). See T1_FIRST, T1_RULES and T1_TOKENS.
//   T2 for everything else, including any path no rule names (unknown is T2, never T3),
//        and for the instructions agents execute (CLAUDE.md, SKILL.md, prompts, templates),
//        wherever they sit, fixtures and docs included.
// A rename counts as the higher of its old and new class: a pure rename into a T3 path can
// never hide code. File modes are compared on both sides: a symlink or submodule on either side,
// a type change or an execute-bit change is T1, and an executable "document" is T1.
//
// DEFAULT_FLOOR is the rollback: set it to 'T2' and no diff is ever T3 again.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghEnvFor } from '../../../packages/core-lib/src/gh-accounts.mjs';

export const DEFAULT_FLOOR = 'T3';
const SEVERITY = { T3: 0, T2: 1, T1: 2 };
const TIERS = ['T1', 'T2', 'T3'];
const higher = (a, b) => (SEVERITY[a] >= SEVERITY[b] ? a : b);

/** Raised for any read problem; the CLI turns it into exit 2. */
export class TierError extends Error {}

// --- T1: paths that are critical whatever they contain (checked before everything else, so a
// file named like a test inside them still counts: migrations/ loads every .mjs it holds).
const T1_FIRST = [
  { id: 'ci-workflow', re: /^\.github\/(?:workflows|actions)\//, why: 'CI workflow or action' },
  { id: 'repo-policy', re: /^\.github\/(?:dependabot\.ya?ml|CODEOWNERS)$|^\.gitmodules$|^\.(?:husky|githooks)\//, why: 'repository policy or git hook' },
  { id: 'manifest-lock', re: /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-workspace\.yaml|\.npmrc|\.yarnrc(?:\.yml)?|turbo\.json)$/, why: 'package manifest, lockfile or install config' },
  { id: 'migration', re: /^migrations\//, why: 'migration (loaded and run on upgrade)' },
  { id: 'plugin-hook', re: /(?:^|\/)\.claude-plugin\/|(?:^|\/)hooks\.json$/, why: 'plugin manifest or hook registry' },
  { id: 'leak-policy', re: /^\.leak-scan-allow\.json$/, why: 'leak-scan allowlist (secrets policy)' },
  { id: 'agent-config', re: /^\.(?:claude|codex|agents)\/(?:[^/]*(?:settings|config|hooks)[^/]*\.(?:json|toml|ya?ml)$|(?:.*\/)?hooks?\/)/, why: 'agent permission or hook configuration' },
  { id: 'env-file', re: /(?:^|\/)\.env(?:\.(?!example$)[\w.-]+)?$/, why: 'environment file (secrets)' },
];

// --- instructions agents execute (T2, never docs and never a test): checked before the test and
// docs rules, so fixtures/skills/SKILL.md or docs/CLAUDE.md is still an instruction.
const INSTRUCTION = /(?:^|\/)(?:CLAUDE|AGENTS|GEMINI|SKILL|prompt)\.md$|(?:^|\/)(?:CLAUDE|Codex)\.core\.md$|^\.(?:claude|agents|codex)\/|^templates\/|(?:^|\/)agents\/[^/]+\.md$|^\.github\/pull_request_template\.md$/;

// --- test-only (T3): verified by name, never by folder alone. A runner, helper or config inside
// a tests folder (e2e/run.mjs, e2e/lib/*, fixtures/*.mjs, e2e/known-bugs.json) can be loaded by
// CI or by code, so it is code and stays T2. Fixture DATA (json, text, images) is T3.
const TEST_NAME = /\.(?:selftest|test|spec)\.(?:[cm]?[jt]sx?)$|(?:^|\/)selftest\.[cm]?[jt]sx?$/;
const FIXTURE_DATA = /(?:^|\/)(?:fixtures|__fixtures__)\/.+\.(?:json|txt|csv|md|png|jpe?g|gif|webp)$/i;

// --- docs and changelog (T3). Mirrors the docs rule of .github/path-map.json (read by
// ops/scripts/lib/path-map.mjs), where docs/**, changelog/**, CHANGELOG.md and README.md are the
// paths "no self-test reads". Any other .md is T2: a
// self-test may read it, and agents execute instruction files.
const DOCS_ROOT = /^(?:README\.md|CHANGELOG\.md)$/;
const DOCS_DIR = /^(?:docs|changelog)\//;
const DOCS_EXT = /\.(?:md|png|jpe?g|gif|webp)$/i; // not .svg: it can carry script (see svgProblem)

// --- T1 by place (code, after the rules above have been tried).
const T1_RULES = [
  { id: 'service', re: /^services\//, why: 'long-running service (scheduler or MCP server: owns processes, writes state)' },
  { id: 'activation-package', re: /^packages\/activation\//, why: 'activation and approval of managed changes' },
  { id: 'plugin-hooks', re: /^plugins\/[^/]+\/(?:hooks\/|run-hook\.mjs$)/, why: 'hook (runs on every tool call and prompt)' },
  { id: 'data-layer', re: /^packages\/(?:tasks|lessons)\/src\/|^packages\/(?:roadmaps|run-state)\/src\/store\.ts$|^packages\/project-context\/src\/(?:actions|project-actions)\.ts$|^packages\/core-lib\/src\/(?:actions\.ts|outcomes\.m?js|inbound-state\.m?js)$/, why: 'store that writes tasks, inbox, decisions, lessons or state' },
  { id: 'dashboard-api', re: /^apps\/control-plane\/app\/api\//, why: 'dashboard HTTP API (the write and permission surface)' },
  { id: 'dashboard-trust', re: /^apps\/control-plane\/(?:middleware\.ts|lib\/(?:csp|dashboard-request|project-access|safe-href|safe-slug|marked-safe)\.ts)$/, why: 'dashboard request, origin or content-safety boundary' },
  { id: 'dashboard-process', re: /^apps\/control-plane\/(?:stop-running\.|start\.|open\.|instrumentation\.ts)/, why: 'dashboard process start, stop or ownership' },
];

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

/** Normalise a git path: slashes forward, no leading ./ . Rejects anything that is not a clean relative path. */
export function normalizePath(p) {
  const s = String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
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

/** The class of one path, without rename or mode handling: { class, tier, rule, why }. */
export function classifyPath(rawPath, entry = {}) {
  const p = normalizePath(rawPath);
  const hit = (cls, tier, rule, why) => ({ class: cls, tier, rule, why });
  for (const r of T1_FIRST) if (r.re.test(p)) return hit('critical', 'T1', r.id, r.why);
  if (INSTRUCTION.test(p)) return hit('instruction', 'T2', 'instruction', 'instructions agents execute');
  if (TEST_NAME.test(p)) return hit('test', 'T3', 'test-only', 'self-test, spec or test file');
  if (FIXTURE_DATA.test(p)) return hit('test', 'T3', 'fixture-data', 'fixture data (json, text or image)');
  if (DOCS_ROOT.test(p) || (DOCS_DIR.test(p) && DOCS_EXT.test(p))) {
    return hit(/^changelog\/|^CHANGELOG\.md$/.test(p) ? 'changelog' : 'docs', 'T3', 'docs', 'documentation or changelog');
  }
  if (/^docs\/.+\.svg$/i.test(p)) {
    const c = pictureOk(entry, svgProblem, 'a plain picture');
    return c.ok ? hit('docs', 'T3', 'docs-svg', 'a plain SVG picture under docs/') : hit('code', 'T2', 'svg-unproven', `SVG that is not shown to be a plain picture: ${c.why}`);
  }
  if (/\.css$/i.test(p)) {
    const c = pictureOk(entry, cssProblem, 'pure visual CSS');
    return c.ok ? hit('css', 'T3', 'css', 'pure visual CSS') : hit('code', 'T2', 'css-unproven', `CSS that is not shown to be visual only: ${c.why}`);
  }
  for (const r of T1_RULES) if (r.re.test(p)) return hit('critical', 'T1', r.id, r.why);
  const concerns = new Set(tokensOf(p).map((t) => TOKEN_CONCERN.get(t) ?? (!DASHBOARD_UI.test(p) && WEAK_TOKENS.includes(t) ? 'data writes' : null)).filter(Boolean));
  if (concerns.size && (CODE_EXT.test(p) || !/\.[a-z0-9]+$/i.test(p))) return hit('critical', 'T1', 'concern', [...concerns].join(', '));
  return hit('code', 'T2', 'default', CODE_EXT.test(p) ? 'code or configuration' : 'unknown path (unknown is T2)');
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
  if ((was || is) && ['docs', 'changelog', 'css'].includes(base.class)) return 'executable file at a documentation or CSS path';
  return null;
}

/** One changed file { path, status, oldPath?, oldMode?, mode?, content? } to { path, class, tier, rule, why }. */
export function classifyEntry(entry) {
  if (entry.status !== undefined && !STATUSES.has(entry.status)) throw new TierError(`${entry.path}: unknown change status ${JSON.stringify(entry.status)}`);
  const base = classifyPath(entry.path, entry);
  let result = { ...base };
  const mode = modeProblem(entry, base);
  if (mode) result = { class: 'critical', tier: 'T1', rule: 'mode', why: mode };
  if (entry.oldPath) {
    const old = classifyPath(entry.oldPath, { ...entry, path: entry.oldPath, content: undefined });
    if (SEVERITY[old.tier] > SEVERITY[result.tier]) result = { ...old, rule: `rename-from:${old.rule}`, why: `renamed from ${old.why}` };
  }
  return { path: normalizePath(entry.path), ...(entry.oldPath ? { from: normalizePath(entry.oldPath) } : {}), ...result };
}

/** Classify a whole diff. `floor` lifts a lower result (the rollback switch). */
export function classifyDiff(entries, { floor = DEFAULT_FLOOR } = {}) {
  if (!TIERS.includes(floor)) throw new TierError(`unknown floor ${JSON.stringify(floor)}`);
  const files = entries.map(classifyEntry);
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
  const r = spawnSync(fake ? process.execPath : 'gh', fake ? [fake, ...args] : args, { encoding: 'utf8', env, timeout: 120000, maxBuffer: 1 << 28, windowsHide: true });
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

/** The files of a pull request from the GitHub API (read-only GETs), with both sides' file modes. */
export function entriesFromPr({ pr, repo }) {
  if (!Number.isInteger(pr) || pr < 1) throw new TierError(`bad pull request number ${JSON.stringify(pr)}`);
  if (!REPO_RE.test(repo ?? '')) throw new TierError(`bad repository ${JSON.stringify(repo)}`);
  const meta = ghObject(['api', `repos/${repo}/pulls/${pr}`], 'pull request');
  const headSha = meta.head?.sha;
  const baseTip = meta.base?.sha;
  if (!SHA_RE.test(headSha ?? '') || !SHA_RE.test(baseTip ?? '') || !Number.isInteger(meta.changed_files)) throw new TierError('the pull request has no head or base sha, or no file count');
  const compare = ghObject(['api', `repos/${repo}/compare/${baseTip}...${headSha}?per_page=1`], 'comparison');
  const mergeBase = compare.merge_base_commit?.sha;
  if (!SHA_RE.test(mergeBase ?? '')) throw new TierError('the comparison has no merge base');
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
  const changed = new Map();
  for (const [p, h] of headTree) {
    const b = baseTree.get(p);
    if (!b) changed.set(p, 'added');
    else if (b.sha !== h.sha || b.mode !== h.mode) changed.set(p, 'modified');
  }
  for (const p of baseTree.keys()) if (!headTree.has(p)) changed.set(p, 'removed');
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
    const entry = { status, path: f.filename, ...(moved ? { oldPath } : {}), oldMode, mode: head ? head.mode : '000000' };
    if (head && VISUAL_FILE.test(f.filename) && head.mode !== '120000' && head.mode !== '160000') {
      entry.content = null;
      if (Number.isInteger(head.size) && head.size <= MAX_VISUAL_BYTES) {
        const blob = ghObject(['api', `repos/${repo}/git/blobs/${head.sha}`], 'blob');
        if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new TierError(`${f.filename}: unreadable blob`);
        // Strict base64 whose decoded size equals both reported sizes; anything else stays unread (T2).
        const b64 = blob.content.replace(/\s/g, '');
        if (/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) {
          const buf = Buffer.from(b64, 'base64');
          if (Number.isInteger(blob.size) && blob.size === buf.length && head.size === buf.length) entry.content = decodeText(buf);
        }
      }
    }
    return entry;
  });
  if (covered.size !== changed.size || [...changed.keys()].some((p) => !covered.has(p))) {
    throw new TierError(`the file list does not match the pinned commits (${covered.size} paths listed, ${changed.size} changed)`);
  }
  return { entries, shas: { base: baseTip, head: headSha, mergeBase } };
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
    else throw new TierError(`unknown argument ${JSON.stringify(a)}`);
  }
  return o;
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
  if (git_) {
    if (!o.base || !o.head) throw new TierError('--base and --head go together');
    loaded = entriesFromGit({ base: o.base, head: o.head, cwd: o.cwd });
    source = { kind: 'git', base: o.base, head: o.head, baseSha: loaded.shas.base, headSha: loaded.shas.head, mergeBase: loaded.shas.mergeBase };
  } else {
    if (!o.prText || !o.repo) throw new TierError('--pr and --repo go together');
    if (!/^\d+$/.test(o.prText)) throw new TierError(`bad pull request number ${JSON.stringify(o.prText)}`);
    loaded = entriesFromPr({ pr: Number(o.prText), repo: o.repo });
    source = { kind: 'pr', repo: o.repo, pr: Number(o.prText), baseSha: loaded.shas.base, headSha: loaded.shas.head, mergeBase: loaded.shas.mergeBase };
  }
  return { source, ...classifyDiff(loaded.entries, { floor }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)), null, 2)}\n`);
  } catch (e) {
    process.stderr.write(`review-tier: ${e instanceof TierError ? e.message : `unexpected ${e?.stack ?? e}`}\n`);
    process.exit(2);
  }
}
