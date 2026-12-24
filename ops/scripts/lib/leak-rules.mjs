// The leak scan's rules and its text scanner, shared by leak-scan.mjs (files in a
// checkout) and anything that must check text before it leaves an install (a
// GitHub issue, a presence note). leak-scan.mjs explains the two rule sources.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import { TOKEN_RULES } from '../../../packages/core-lib/src/token-shapes.mjs';
import { parseVersionDir, rootOf } from './versions.mjs';

// ---------- generic rules (no org names) ----------
// scanText reads a rule by its `find` when it has one, else by its pattern. Every rule keeps a global
// RegExp `re`: a pack builds its own scan from `re.source` and `re.flags`.
export const GENERIC = [
  {
    id: 'email',
    re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    // Placeholders and tooling addresses that are fine anywhere.
    // SSH remote hosts (git@github.com:owner/repo) are not anyone's address.
    ok: (m) => /@(example\.(com|org|net)|users\.noreply\.github\.com)$/i.test(m) || /^(noreply|no-reply)@anthropic\.com$/i.test(m) || /^[^@]+@(\d+\.)+\d+$/.test(m) || /^git@(github\.com|gitlab\.com|bitbucket\.org)$/i.test(m),
  },
  ...TOKEN_RULES.map((r) => ({ ...r, secret: true })), // token-jwt, token-github
  { id: 'token-slack', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, secret: true },
  { id: 'token-aws', re: /\bAKIA[0-9A-Z]{16}\b/g, secret: true },
  { id: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, secret: true },
  {
    id: 'user-path',
    // C:\Users\<n> (either slash, doubled backslashes as in JSON, any case), git-bash
    // /c/Users/<n>, macOS /Users/<n> and Linux /home/<n>. The POSIX forms need a start
    // that is not part of a word or URL (` /home/x`, `` `/Users/x` ``, not
    // github.com/users/x). `~` keeps 8.3 short names (C:\Users\NAME~1) in the match.
    re: /(?:\b[A-Za-z]:[\\/]+[Uu][Ss][Ee][Rr][Ss][\\/]+|(?<![\w.~/:-])\/(?:[A-Za-z]\/)?(?:Users|home)\/)([A-Za-z0-9._~-]+)/g,
    // Generic placeholders are fine: C:\Users\<you>, /home/user, ...
    ok: (m, g) => /^(<[^>]+>|you|user|username|runner|me|name|public|default|[a-z]|name~\d)$/i.test(g[1] ?? ''),
    // The name is the leak: shown as its length, so CI logs and hook reasons do not repeat it.
    mask: (m, g) => `${m.slice(0, m.length - (g[1] ?? '').length)}…(${(g[1] ?? '').length} chars)`,
  },
  { id: 'slack-id', re: /\b[CGDUW]0[A-Z0-9]{8,10}\b/g },
];

// ---------- this machine: home folder, account name in a path, host name ----------
// Only for text about to leave (leak-scan --text, release.mjs, the git guard), never
// for the file scan: a short account name ("dev") would match all over a checkout.
// Off in CI (the runner's identity is not the author's) and with LEAK_SCAN_IDENTITY=0.
const GENERIC_NAMES = /^(user|users|runner|admin|administrator|root|me|you|name|home|public|default|dev|test|localhost)$/i;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The identity of the machine this runs on: { home, user, host } (each may be ''). */
export function localIdentity() {
  let user = '';
  try { user = os.userInfo().username; } catch { /* no passwd entry */ }
  return { home: os.homedir() || '', user, host: os.hostname() || '' };
}

/**
 * Rules for one machine's identity. `home`: the home folder, in either slash form,
 * doubled backslashes or git-bash /c/ form (a home outside C:\Users or /home is not
 * covered by user-path). `user`: the account name as a path segment (D:\work\<user>\,
 * not a login in prose or in a github.com/<login>/ URL). `host`: the machine name as
 * a whole word. Names of 3 characters or fewer and generic names are skipped.
 */
export function localIdentityRules({ home = '', user = '', host = '' } = {}) {
  const rules = [];
  const h = String(home).replace(/[\\/]+$/, '');
  if (h.split(/[\\/]+/).filter(Boolean).length >= 2) {
    const parts = h.split(/[\\/]+/).filter(Boolean).map(escRe);
    const drive = /^[A-Za-z]:$/.test(h.split(/[\\/]+/)[0]) ? h[0] : null;
    const body = parts.slice(drive ? 1 : 0).join('[\\\\/]+');
    const starts = drive ? [`${drive}:[\\\\/]+`, `/${drive}/`] : ['/'];
    rules.push({ id: 'local-home', re: new RegExp(`(?:${starts.join('|')})${body}(?![\\w.-])`, 'gi'), shown: '(this machine\'s home folder)' });
  }
  if (user && user.length > 3 && !GENERIC_NAMES.test(user)) {
    rules.push({ id: 'local-user', re: new RegExp(`(?<!github\\.com\\/)(?<=[\\\\/])${escRe(user)}(?=[\\\\/]|[^\\w.-]|$)`, 'gi'), shown: '(this machine\'s account name in a path)' });
  }
  if (host && host.length > 3 && !GENERIC_NAMES.test(host)) {
    rules.push({ id: 'local-host', re: new RegExp(`(?<![\\w.-])${escRe(host)}(?![\\w-])`, 'gi'), shown: '(this machine\'s name)' });
  }
  return rules;
}

// ---------- text only: any absolute path ----------
// Outward text may name a path relative to a placeholder ({work_instance}/x,
// <workspace>/.dodd/x, ops/scripts/x) but never an absolute one (the maintainer's rule, 2026-11-12).
// A drive-letter path (C:\x, C:/x, C:\\x) or a UNC path (\\host\share) is a finding
// unless a segment is a placeholder (<...>, {...}, …). /Users/<n> and /home/<n> are
// user-path. Not in the file scan: code and docs carry Windows examples on purpose.
export const TEXT_RULES = [
  {
    id: 'abs-path',
    re: /(?:(?<![\w\\/:.-])[A-Za-z]:[\\/]+|(?<![\w\\])\\\\[A-Za-z0-9._-]+\\(?=[A-Za-z0-9.$_-]))[^\s`'"|()[\],;*]*/g,
    ok: (m) => /[<{…]/.test(m) || /^[A-Za-z]:[\\/]*$/.test(m),
    mask: (m) => `${m.slice(0, /^\\\\/.test(m) ? 2 : 3)}…(${m.length} chars)`,
  },
];

/** The rules a text scan adds to the file scan's: TEXT_RULES always, identity rules unless off. */
export function textRulesFor(env = process.env, identity = null) {
  return [...TEXT_RULES, ...identityRulesFor(env, identity)];
}

/** The identity rules unless in CI or LEAK_SCAN_IDENTITY=0; `identity` overrides the machine's (tests). */
export function identityRulesFor(env = process.env, identity = null) {
  if (env.LEAK_SCAN_IDENTITY === '0' || env.CI || env.GITHUB_ACTIONS) return [];
  return localIdentityRules(identity ?? localIdentity());
}

/**
 * Findings in text about to be posted (a PR body, release notes, a commit message):
 * the generic rules, the private denylist found from `root`, and this machine's
 * identity. [{ line, rule, shown }], with every match masked.
 */
export function scanOutward(text, root, { env = process.env, identity = null } = {}) {
  const { rules } = loadRules(root, env);
  return scanText(text, [...rules, ...textRulesFor(env, identity)], { env: { ...env, LEAK_SCAN_SHOW: '0' } });
}

// ---------- private denylist ----------
/** [label, text] for each denylist found: the env var, the env-named file, a pack
 *  beside `root` or in the org folder's packages/ (../packages/<pack>/), and the same
 *  two places beside the main checkout when `root` is a linked git worktree. */
export function denylistSources(root, env = process.env, opts = {}) {
  return denylistLookup(root, env, opts).sources;
}

const runGit = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
const real = (p) => {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
};
const same = (a, b) => (process.platform === 'win32' ? real(a).toLowerCase() === real(b).toLowerCase() : real(a) === real(b));

/**
 * The main checkout of the repository `root` belongs to, when `root` is a linked
 * worktree (`git worktree add`), else null. From `git rev-parse --git-common-dir`:
 * its parent for a normal repo (`<main>/.git`), the folder itself for a bare one.
 * No git, not a repo, or `root` is the main checkout: null. `git` is injectable.
 */
export function mainCheckoutOf(root, { git = runGit } = {}) {
  let common;
  try {
    try {
      common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], root);
    } catch {
      common = git(['rev-parse', '--git-common-dir'], root); // git before 2.31
    }
  } catch {
    return null;
  }
  if (!common) return null;
  common = path.resolve(root, common);
  const main = path.basename(common).toLowerCase() === '.git' ? path.dirname(common) : common;
  return same(main, root) ? null : main;
}

/**
 * { sources, looked }: sources as denylistSources returns them; looked, the places
 * searched (labels and paths, never terms), for the "none found" warning. Order: the
 * env var, the env-named file, then for `root` and, when `root` is a linked
 * worktree, its main checkout: ../packages/<pack>/.
 * A file reached twice (the env file is also a pack's), or a second file with the
 * same text (two checkouts of one pack), is used once.
 */
export function denylistLookup(root, env = process.env, { git = runGit } = {}) {
  const sources = [];
  const looked = [];
  looked.push(`LEAK_SCAN_DENYLIST${env.LEAK_SCAN_DENYLIST ? '' : ' (unset)'}`);
  if (env.LEAK_SCAN_DENYLIST) sources.push(['LEAK_SCAN_DENYLIST', env.LEAK_SCAN_DENYLIST]);
  const files = [];
  if (env.LEAK_SCAN_DENYLIST_FILE) {
    looked.push(`LEAK_SCAN_DENYLIST_FILE=${env.LEAK_SCAN_DENYLIST_FILE}`);
    files.push(env.LEAK_SCAN_DENYLIST_FILE);
  } else looked.push('LEAK_SCAN_DENYLIST_FILE (unset)');
  const main = mainCheckoutOf(root, { git });
  const bases = main ? [root, main] : [root];
  // The versions layout: root is <org>/versions/<name>@<version>, so the org folder
  // (and its packages/) is two levels up, not one.
  const vroot = rootOf(root);
  if (vroot) bases.push(path.join(path.dirname(vroot), parseVersionDir(root)?.name ?? 'dodd-core'));
  for (const base of bases) {
    const packages = path.join(base, '..', 'packages');
    looked.push(path.join(packages, '*', 'leak-denylist.txt'));
    // A pack in packages/ is a junction to its release folder in the versions layout:
    // Dirent.isDirectory() is false for it, so follow the link.
    const isDir = (e) => { try { return fs.statSync(path.join(packages, e.name)).isDirectory(); } catch { return false; } };
    try { files.push(...fs.readdirSync(packages, { withFileTypes: true }).filter(isDir).map((e) => path.join(packages, e.name, 'leak-denylist.txt'))); } catch { /* no packages folder */ }
  }
  const read = [];
  for (const f of files) {
    if (!fs.existsSync(f) || read.some((r) => same(r, f))) continue;
    read.push(f);
    const text = fs.readFileSync(f, 'utf8');
    // A second checkout of the same pack carries the same list: count it once.
    if (!sources.some(([, t]) => t === text)) sources.push([f, text]);
  }
  return { sources, looked };
}

/**
 * Rules from denylist text: one term per line, or several on a line separated by
 * commas. A line that starts with `#` (a comment or a directive such as `#@cat`) is
 * dropped whole before any comma split, so a comma inside a comment makes no term.
 * Throws on a line that is no valid expression, in fixed words: the engine's message quotes the line.
 */
export function parseDenylist(text) {
  const rules = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.trim().startsWith('#')) continue;
    for (const raw of rawLine.split(',')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.match(/^\/(.+)\/([a-z]*)$/);
      let re;
      try {
        re = m ? new RegExp(m[1], m[2].includes('g') ? m[2] : m[2] + 'g') : new RegExp(escRe(line), 'gi');
      } catch {
        throw new Error('a line of the private word list is not a valid regular expression');
      }
      rules.push({ id: 'denylist', re });
    }
  }
  return rules;
}

// ---------- the allowlist (.leak-scan-allow.json) and what is no text ----------
const globRe = (g) => new RegExp('^' + g.split('**').map((p) => p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$');
const badEntry = (a) => !a || typeof a.path !== 'string' || typeof a.rule !== 'string' || !String(a.reason ?? '').trim();

/** The entries of an allowlist text, each with `re` (its path) and `used: 0`. Throws on text that is not a JSON list of { path, rule, reason }. */
export function parseAllowlist(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch (e) {
    throw new Error(`is not valid JSON: ${e.message}`);
  }
  if (!Array.isArray(list)) throw new Error('is not a JSON list');
  const bad = list.filter(badEntry);
  if (bad.length) throw new Error(`every allowlist entry needs path, rule and reason: ${JSON.stringify(bad)}`);
  return list.map((a) => ({ ...a, re: globRe(a.path), used: 0 }));
}

/** The entry that allows <rule> in <file>, or undefined. */
export const allowEntry = (entries, file, rule) => entries.find((a) => a.re.test(file) && (a.rule === '*' || a.rule === rule));

/** File names that hold no text to scan. */
export const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|pdf|zip|gz|db|sqlite|wasm)$/i;

/** Every rule for a scan rooted at `root`: { rules, deny, sources, looked } (looked:
 *  where denylistLookup searched, for the "none found" warning). */
export function loadRules(root, env = process.env, opts = {}) {
  const { sources, looked } = denylistLookup(root, env, opts);
  const deny = sources.flatMap(([, text]) => parseDenylist(text));
  return { rules: [...GENERIC, ...deny], deny, sources, looked };
}

/**
 * Findings in one text: [{ line, rule, shown }]. `skip(ruleId)` drops a rule (the
 * allowlist). Denylisted terms are masked unless LEAK_SCAN_SHOW=1 (local runs only:
 * CI logs must not print the private terms); secrets always are.
 */
export function scanText(text, rules, { skip = () => false, env = process.env } = {}) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (const rule of rules) {
    if (skip(rule.id)) continue;
    const report = (m, i) => {
      if (rule.ok && rule.ok(m[0], m)) return;
      const shown = rule.secret
        ? `${m[0].slice(0, 4)}…(${m[0].length} chars)`
        : rule.id === 'denylist' && env.LEAK_SCAN_SHOW !== '1'
          ? '(denylisted term)'
          : rule.shown ?? (rule.mask ? rule.mask(m[0], m) : m[0].slice(0, 80));
      out.push({ line: i + 1, rule: rule.id, shown });
    };
    lines.forEach((line, i) => {
      if (rule.find) {
        for (const { start, end } of rule.find(line)) report([line.slice(start, end)], i);
        return;
      }
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(line))) {
        if (m[0].length === 0) rule.re.lastIndex++;
        report(m, i);
      }
    });
  }
  return out;
}
