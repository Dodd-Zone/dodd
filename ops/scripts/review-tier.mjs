#!/usr/bin/env node
// review-tier.mjs: the review tier of a diff, from its changed paths only.
// Deterministic and read-only; no model, no network beyond `gh api` GETs.
//
//   node ops/scripts/review-tier.mjs --base <ref> --head <ref> [--cwd <repo>]
//   node ops/scripts/review-tier.mjs --pr <n> --repo <owner/name>
//   options: --floor T1|T2|T3   never report a tier below this (also DODD_REVIEW_TIER_FLOOR)
//
// Prints one JSON object: { tier, reasons[], files: [{ path, class, tier, rule }], source, floor }.
// Exit 0: classified. Exit 2: usage error or any read error (unknown ref, gh failure, a
// truncated file list, an unreadable tree); there is no output tier then, so a gate
// that needs "T3" never gets it by accident.
//
// The tier of a diff is the highest of its files (T1 critical > T2 standard > T3 light).
//   T3 only for: documentation (docs/**, README.md, CHANGELOG.md, changelog/**), test-only
//        files (self-tests, specs, fixtures, e2e), and pure visual CSS. Code can never be T3.
//   T1 for paths that write data, decide permissions, hold secrets, own or kill processes,
//        upgrade, migrate, roll back or release, activate or approve, run as hooks, define CI,
//        or pin dependencies (manifests, lockfiles). See T1_RULES and T1_TOKENS below.
//   T2 for everything else, including any path no rule names (unknown is T2, never T3),
//        and for the instructions agents execute (CLAUDE.md, SKILL.md, prompts, templates).
// A rename counts as the higher of its old and new class: a pure rename into a T3 path
// can never hide code, and a rename into a T1 path is T1.
// The same function checks file modes: a symlink, a submodule or a type change is T1.
//
// DEFAULT_FLOOR is the rollback: set it to 'T2' and no diff is ever T3 again.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghEnvFor } from '../../packages/core-lib/src/gh-accounts.mjs';

export const DEFAULT_FLOOR = 'T3';
const SEVERITY = { T3: 0, T2: 1, T1: 2 };
const TIERS = ['T1', 'T2', 'T3'];
const higher = (a, b) => (SEVERITY[a] >= SEVERITY[b] ? a : b);

/** Raised for any read problem; the CLI turns it into exit 2. */
export class TierError extends Error {}

// --- T1: paths that are critical whatever they contain (checked before the test rule, so a
// file named like a test inside them still counts: migrations/ loads every .mjs it holds).
const T1_FIRST = [
  { id: 'ci-workflow', re: /^\.github\/(?:workflows|actions)\//, why: 'CI workflow or action' },
  { id: 'repo-policy', re: /^\.github\/(?:dependabot\.ya?ml|CODEOWNERS)$|^\.gitmodules$|^\.(?:husky|githooks)\//, why: 'repository policy or git hook' },
  { id: 'manifest-lock', re: /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-workspace\.yaml|\.npmrc|\.yarnrc(?:\.yml)?|turbo\.json)$/, why: 'package manifest, lockfile or install config' },
  { id: 'migration', re: /^migrations\//, why: 'migration (loaded and run on upgrade)' },
  { id: 'plugin-hook', re: /(?:^|\/)\.claude-plugin\/|(?:^|\/)hooks\.json$/, why: 'plugin manifest or hook registry' },
  { id: 'leak-policy', re: /^\.leak-scan-allow\.json$/, why: 'leak-scan allowlist (secrets policy)' },
  { id: 'agent-config', re: /^\.(?:claude|codex|agents)\/[^/]*(?:settings|config|hooks)[^/]*\.(?:json|toml|ya?ml)$/, why: 'agent permission or hook configuration' },
  { id: 'env-file', re: /(?:^|\/)\.env(?:\.(?!example$)[\w.-]+)?$/, why: 'environment file (secrets)' },
];

// --- test-only (T3): marked by name or by folder, never by content. Nothing outside these
// markers is a test; ci-select-style "unmapped" is T2 here too.
const TEST_NAME = /\.(?:selftest|test|spec|acceptance)\.(?:[cm]?[jt]sx?)$|(?:^|\/)selftest\.[cm]?[jt]sx?$/;
const TEST_DIR = /(?:^|\/)(?:fixtures|__fixtures__|__tests__|e2e)\//;

// --- docs and changelog (T3). Mirrors ops/scripts/lib/ci-paths.mjs, where docs/**, changelog/**,
// CHANGELOG.md and README.md are the paths "no self-test reads". Any other .md is T2: a
// self-test may read it, and agents execute instruction files.
const DOCS_ROOT = /^(?:README\.md|CHANGELOG\.md)$/;
const DOCS_DIR = /^(?:docs|changelog)\//;
const DOCS_EXT = /\.(?:md|png|jpe?g|gif|webp)$/i; // not .svg: it can carry script

// --- instructions agents execute (T2, never docs): same folders as docs can hold them.
const INSTRUCTION = /(?:^|\/)(?:CLAUDE|AGENTS|GEMINI|SKILL|prompt)\.md$|(?:^|\/)(?:CLAUDE|Codex)\.core\.md$|^\.(?:claude|agents|codex)\/|^templates\/|(?:^|\/)agents\/[^/]+\.md$|^\.github\/pull_request_template\.md$/;

// --- T1 by place (code, after the docs/test/css rules above have been tried).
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

// CSS is visual only while it loads nothing and runs nothing.
const CSS_UNSAFE = /@import|url\(\s*['"]?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)(?!image\/)|expression\s*\(|behavior\s*:|-moz-binding|javascript:/i;

// An SVG under docs/ is a picture while it carries no script, no foreign content and no external reference.
const SVG_UNSAFE = /<script|<foreignObject|<iframe|<embed|<object|<use\b|<image\b|<!ENTITY|<!DOCTYPE|\bon[a-z]+\s*=|javascript:|(?:href|src)\s*=\s*["']\s*(?:[a-z][a-z0-9+.-]*:|\/\/)|@import|url\(\s*['"]?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)(?!image\/)/i;

function pictureOk(entry, unsafe, what) {
  if (entry.status === 'removed') return { ok: true };
  if (entry.patch == null) return { ok: false, why: `no patch to read, so not shown to be ${what}` };
  const added = String(entry.patch).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'));
  const bad = added.find((l) => unsafe.test(l));
  return bad ? { ok: false, why: `adds a load or script hook (${bad.slice(0, 60).trim()})` } : { ok: true };
}

/** The class of one path, without rename or mode handling: { class, tier, rule, why }. */
export function classifyPath(rawPath, entry = {}) {
  const p = normalizePath(rawPath);
  const hit = (cls, tier, rule, why) => ({ class: cls, tier, rule, why });
  for (const r of T1_FIRST) if (r.re.test(p)) return hit('critical', 'T1', r.id, r.why);
  if (TEST_NAME.test(p) || TEST_DIR.test(p)) return hit('test', 'T3', 'test-only', 'self-test, spec, fixture or e2e file');
  if (DOCS_ROOT.test(p) || (DOCS_DIR.test(p) && DOCS_EXT.test(p))) {
    if (INSTRUCTION.test(p)) return hit('instruction', 'T2', 'instruction', 'instructions agents execute');
    return hit(/^changelog\/|^CHANGELOG\.md$/.test(p) ? 'changelog' : 'docs', 'T3', 'docs', 'documentation or changelog');
  }
  if (/^docs\/.+\.svg$/i.test(p)) {
    const c = pictureOk(entry, SVG_UNSAFE, 'a plain picture');
    return c.ok ? hit('docs', 'T3', 'docs-svg', 'a plain SVG picture under docs/') : hit('code', 'T2', 'svg-unproven', `SVG that is not shown to be a plain picture: ${c.why}`);
  }
  if (/\.css$/i.test(p)) {
    const c = pictureOk(entry, CSS_UNSAFE, 'pure visual CSS');
    return c.ok ? hit('css', 'T3', 'css', 'pure visual CSS') : hit('code', 'T2', 'css-unproven', `CSS that is not shown to be visual only: ${c.why}`);
  }
  if (INSTRUCTION.test(p)) return hit('instruction', 'T2', 'instruction', 'instructions agents execute');
  for (const r of T1_RULES) if (r.re.test(p)) return hit('critical', 'T1', r.id, r.why);
  const concerns = new Set(tokensOf(p).map((t) => TOKEN_CONCERN.get(t) ?? (!DASHBOARD_UI.test(p) && WEAK_TOKENS.includes(t) ? 'data writes' : null)).filter(Boolean));
  if (concerns.size && (CODE_EXT.test(p) || !/\.[a-z0-9]+$/i.test(p))) return hit('critical', 'T1', 'concern', [...concerns].join(', '));
  return hit('code', 'T2', 'default', CODE_EXT.test(p) ? 'code or configuration' : 'unknown path (unknown is T2)');
}

/** One changed file { path, status, oldPath?, mode?, patch? } to { path, class, tier, rule, why }. */
export function classifyEntry(entry) {
  const base = classifyPath(entry.path, entry);
  let result = { ...base };
  const mode = String(entry.mode ?? '');
  if (mode === '120000' || mode === '160000' || entry.status === 'typechange') {
    result = { class: 'critical', tier: 'T1', rule: 'mode', why: mode === '160000' ? 'submodule' : 'symlink or type change' };
  }
  if (entry.oldPath) {
    const old = classifyPath(entry.oldPath, { ...entry, path: entry.oldPath });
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

function git(cwd, args, { input } = {}) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, input, windowsHide: true });
  if (r.error) throw new TierError(`git could not start: ${r.error.message}`);
  if (r.status !== 0) throw new TierError(`git ${args[0]} failed: ${(r.stderr || '').trim().split('\n')[0]}`);
  return r.stdout;
}

/** The files changed from the merge base of <base> and <head> to <head>, as a pull request shows them. */
export function entriesFromGit({ base, head, cwd = process.cwd() }) {
  for (const ref of [base, head]) {
    if (!ref || /^-/.test(ref)) throw new TierError(`bad ref ${JSON.stringify(ref)}`);
    git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  }
  const range = `${base}...${head}`;
  const raw = git(cwd, ['diff', '--raw', '-z', '--find-renames', '--no-ext-diff', '--no-textconv', range, '--']);
  const parts = raw.split('\0');
  const entries = [];
  for (let i = 0; i < parts.length && parts[i]; ) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])(\d*)$/.exec(parts[i]);
    if (!m) throw new TierError(`unreadable diff line ${JSON.stringify(parts[i])}`);
    const [, , newMode, letter] = m;
    if (letter === 'R' || letter === 'C') {
      entries.push({ status: letter === 'R' ? 'renamed' : 'copied', oldPath: parts[i + 1], path: parts[i + 2], mode: newMode });
      i += 3;
    } else {
      const status = { A: 'added', M: 'modified', D: 'removed', T: 'typechange' }[letter];
      if (!status) throw new TierError(`unsupported change status ${letter} (unmerged or unknown)`);
      entries.push({ status, path: parts[i + 1], mode: letter === 'D' ? '000000' : newMode });
      i += 2;
    }
  }
  for (const e of entries) {
    if (/\.(?:css|svg)$/i.test(e.path) && e.status !== 'removed') {
      const patch = git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '-U0', '--find-renames', range, '--', ...(e.oldPath ? [e.oldPath, e.path] : [e.path])]);
      e.patch = patch;
    }
  }
  return entries;
}

// Only CSS and SVG need their patch (the visual-only checks); dropping the rest keeps big pull requests small.
const FILE_JQ = '.[] | {filename, status, previous_filename, changes, patch: (if (.filename | test("[.](css|svg)$"; "i")) then .patch else null end)} | tojson';
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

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

/** The files of a pull request from the GitHub API (read-only GETs), with the head tree's modes. */
export function entriesFromPr({ pr, repo }) {
  if (!Number.isInteger(pr) || pr < 1) throw new TierError(`bad pull request number ${JSON.stringify(pr)}`);
  if (!REPO_RE.test(repo ?? '')) throw new TierError(`bad repository ${JSON.stringify(repo)}`);
  let meta;
  try {
    meta = JSON.parse(ghJson(['api', `repos/${repo}/pulls/${pr}`], 'pull request'));
  } catch (e) {
    throw e instanceof TierError ? e : new TierError(`unreadable pull request: ${e.message}`);
  }
  const headSha = meta?.head?.sha;
  if (!/^[0-9a-f]{40}$/.test(headSha ?? '') || !Number.isInteger(meta.changed_files)) throw new TierError('the pull request has no head sha or file count');
  const lines = ghJson(['api', '--paginate', `repos/${repo}/pulls/${pr}/files?per_page=100`, '--jq', FILE_JQ], 'files').split('\n').filter((l) => l.trim());
  let files;
  try {
    files = lines.map((l) => JSON.parse(l));
  } catch (e) {
    throw new TierError(`unreadable file list: ${e.message}`);
  }
  if (files.length !== meta.changed_files) throw new TierError(`the file list is incomplete (${files.length} of ${meta.changed_files} files)`);
  let tree;
  try {
    tree = JSON.parse(ghJson(['api', `repos/${repo}/git/trees/${headSha}?recursive=1`], 'tree'));
  } catch (e) {
    throw e instanceof TierError ? e : new TierError(`unreadable tree: ${e.message}`);
  }
  if (tree.truncated || !Array.isArray(tree.tree)) throw new TierError('the head tree is truncated or unreadable');
  const modes = new Map(tree.tree.map((t) => [t.path, t.mode]));
  return files.map((f) => {
    const status = { added: 'added', removed: 'removed', modified: 'modified', renamed: 'renamed', copied: 'copied', changed: 'modified' }[f.status];
    if (!status) throw new TierError(`unsupported change status ${JSON.stringify(f.status)}`);
    if (typeof f.filename !== 'string') throw new TierError('a file entry has no name');
    const mode = status === 'removed' ? '000000' : modes.get(f.filename);
    if (mode == null) throw new TierError(`${f.filename} is not in the head tree`);
    return {
      status,
      path: f.filename,
      ...(f.previous_filename ? { oldPath: f.previous_filename } : {}),
      mode,
      ...(typeof f.patch === 'string' ? { patch: f.patch } : { patch: null }),
      changes: f.changes ?? 0,
    };
  });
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
  let entries;
  let source;
  if (git_) {
    if (!o.base || !o.head) throw new TierError('--base and --head go together');
    entries = entriesFromGit({ base: o.base, head: o.head, cwd: o.cwd });
    source = { kind: 'git', base: o.base, head: o.head };
  } else {
    if (!o.prText || !o.repo) throw new TierError('--pr and --repo go together');
    if (!/^\d+$/.test(o.prText)) throw new TierError(`bad pull request number ${JSON.stringify(o.prText)}`);
    entries = entriesFromPr({ pr: Number(o.prText), repo: o.repo });
    source = { kind: 'pr', repo: o.repo, pr: Number(o.prText) };
  }
  return { source, ...classifyDiff(entries, { floor }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)), null, 2)}\n`);
  } catch (e) {
    process.stderr.write(`review-tier: ${e instanceof TierError ? e.message : `unexpected ${e?.stack ?? e}`}\n`);
    process.exit(2);
  }
}
