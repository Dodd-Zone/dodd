#!/usr/bin/env node
// leak-scan.mjs — fail when tracked files carry things a shareable repo must not.
//
// Two rule sources, on purpose:
//   - Generic rules (below): emails, token shapes, absolute user paths, Slack
//     ID shapes. They name no organisation, so they can live in a public repo.
//   - A private denylist of org terms (company names, internal hosts, project
//     keys, people). It is never committed here. It comes from the
//     LEAK_SCAN_DENYLIST env var (CI secret) and/or the file named by
//     LEAK_SCAN_DENYLIST_FILE, and/or <pack>/leak-denylist.txt when a pack
//     checkout is in ../packages/. When this checkout is a linked git worktree
//     (somewhere else, such as .wt/<repo>/<slug>), the same place beside its main
//     checkout is searched too. One term per line; a
//     line written as /regex/flags is a regular expression; blank lines and #
//     comments are ignored. Without any denylist the scan still runs the generic
//     rules and prints a warning (stderr) naming where it looked.
//
// Exceptions live in .leak-scan-allow.json: [{ "path": "<glob>", "rule":
// "<rule id or *>", "reason": "<why>" }]. Each one needs a reason; an entry
// that no longer matches anything is reported, so the list cannot rot.
//
// Usage:
//   node ops/scripts/leak-scan.mjs                 # scan every tracked file
//   node ops/scripts/leak-scan.mjs --only a/,b.md  # scan only these prefixes
//   node ops/scripts/leak-scan.mjs --root <dir>    # scan another checkout
//   node ops/scripts/leak-scan.mjs --require-denylist  # fail if no denylist (CI)
//   node ops/scripts/leak-scan.mjs --untracked     # also new files git does not ignore
//   node ops/scripts/leak-scan.mjs --history       # every version in every commit (before a first push)
//   node ops/scripts/leak-scan.mjs --text <file|->  # one text about to leave (an issue, a message);
//                                                  # adds any absolute path (C:\x, \\host\share; relative
//                                                  # and <placeholder>/{placeholder} paths pass) and
//                                                  # this machine's home, account and host name
//                                                  # (not in CI; LEAK_SCAN_IDENTITY=0 turns it off)
// Exit: 0 clean, 1 findings (or a stale/invalid allowlist), 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRules, scanText, textRulesFor } from './lib/leak-rules.mjs';

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(arg('--root') ?? path.join(SCRIPT_DIR, '..', '..'));
const ONLY = (arg('--only') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// ---------- rules: generic (no org names) plus the private denylist (lib/leak-rules.mjs) ----------
const { rules: RULES, deny: DENY, sources, looked } = loadRules(ROOT);
const denylistLabel = () =>
  sources.length ? `[leak-scan] denylist: ${DENY.length} term(s) from ${sources.map(([s]) => (s.includes(path.sep) || s.includes('/') ? path.basename(s) : s)).join(', ')}` : '[leak-scan] denylist: none found (generic rules only)';
// No denylist at all: say so loudly, with where it looked, so a "clean" result is
// not mistaken for a full scan (a worktree away from the org folder, a fresh clone).
// On stderr: callers of --text parse stdout. Places only, never terms.
const whereLooked = () => `[leak-scan]   looked in: ${looked.join('; ')}`;
if (!sources.length) {
  console.error('[leak-scan] WARNING: no org denylist found, so only the generic rules run and a clean result does not cover org terms.');
  console.error(whereLooked());
  console.error('[leak-scan]   set LEAK_SCAN_DENYLIST_FILE=<path to a pack\'s leak-denylist.txt> (or LEAK_SCAN_DENYLIST) to use one.');
}
// CI on the owner's own pushes passes --require-denylist, so a missing or
// empty secret fails the gate instead of quietly running the generic rules only.
if (argv.includes('--require-denylist') && DENY.length === 0) {
  console.error('[leak-scan] --require-denylist: no denylist terms found (set LEAK_SCAN_DENYLIST or LEAK_SCAN_DENYLIST_FILE)');
  process.exit(1);
}

// ---------- --text <file>: one piece of text about to leave this install ----------
// An issue body, a message, a draft: no git, no allowlist. "-" reads stdin.
if (arg('--text')) {
  const src = arg('--text');
  let text;
  try {
    text = src === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(src, 'utf8');
  } catch (e) {
    console.error(`[leak-scan] cannot read ${src}: ${e.message}`);
    process.exit(2);
  }
  // Text leaves this machine: any absolute path (abs-path; relative and
  // placeholder-led paths are fine), and its home folder, account name and host name
  // (off in CI and with LEAK_SCAN_IDENTITY=0; lib/leak-rules.mjs, textRulesFor).
  const hits = scanText(text, [...RULES, ...textRulesFor(process.env)]);
  console.log(`[leak-scan] text: ${src === '-' ? 'stdin' : src}`);
  console.log(denylistLabel());
  for (const h of hits) console.log(`  line ${h.line}  ${h.rule}  ${h.shown}`);
  console.log(hits.length ? `[leak-scan] FAILED: ${hits.length} finding(s)` : '[leak-scan] clean');
  process.exit(hits.length ? 1 : 0);
}

// ---------- allowlist ----------
const ALLOW_FILE = path.join(ROOT, '.leak-scan-allow.json');
let allow = [];
if (fs.existsSync(ALLOW_FILE)) {
  try {
    allow = JSON.parse(fs.readFileSync(ALLOW_FILE, 'utf8'));
  } catch (e) {
    console.error(`[leak-scan] ${ALLOW_FILE} is not valid JSON: ${e.message}`);
    process.exit(1);
  }
}
const badAllow = allow.filter((a) => !a || typeof a.path !== 'string' || typeof a.rule !== 'string' || !String(a.reason ?? '').trim());
if (badAllow.length) {
  console.error(`[leak-scan] every allowlist entry needs path, rule and reason: ${JSON.stringify(badAllow)}`);
  process.exit(1);
}
const globRe = (g) => new RegExp('^' + g.split('**').map((p) => p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$');
const allowRes = allow.map((a) => ({ ...a, re: globRe(a.path), used: 0 }));
const allowed = (file, rule) => {
  const hit = allowRes.find((a) => a.re.test(file) && (a.rule === '*' || a.rule === rule));
  if (hit) hit.used++;
  return Boolean(hit);
};

// ---------- what to scan ----------
// Default: the tracked files. --untracked adds new files git does not ignore
// (a leak in a file not yet added would otherwise pass). --history scans every
// version of every file in every commit instead, once per distinct content: run
// it before the first push of a repo, since history is published too.
const git = (args, input) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 29, input });
const HISTORY = argv.includes('--history');
const keep = (f) => !ONLY.length || ONLY.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p || f.startsWith(p + '/')));
let files;
let entries; // [{ name, path, read() }]
try {
  if (HISTORY) {
    // Each blob once, under the first path it appears at.
    const seen = new Map();
    for (const line of git(['rev-list', '--objects', '--all']).split('\n')) {
      const sp = line.indexOf(' ');
      if (sp < 0) continue;
      const sha = line.slice(0, sp);
      const p = line.slice(sp + 1);
      if (p && !seen.has(sha) && keep(p)) seen.set(sha, p);
    }
    const types = git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], [...seen.keys()].join('\n') + '\n');
    const blobs = new Set(types.split('\n').filter((l) => l.endsWith(' blob')).map((l) => l.split(' ')[0]));
    entries = [...seen].filter(([sha]) => blobs.has(sha)).map(([sha, p]) => ({
      name: `${p}@${sha.slice(0, 7)}`,
      path: p,
      read: () => git(['cat-file', 'blob', sha]),
    }));
    files = [...new Set(entries.map((e) => e.path))];
  } else {
    files = git(['ls-files', '-z']).split('\0').filter(Boolean);
    if (argv.includes('--untracked')) files.push(...git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean));
    files = files.filter(keep);
    entries = files.map((f) => ({ name: f, path: f, read: () => fs.readFileSync(path.join(ROOT, f), 'utf8') }));
  }
} catch (e) {
  console.error(`[leak-scan] not a git checkout: ${ROOT}`);
  process.exit(2);
}
// The scanner's own allowlist names rules, not terms; skip binaries.
const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|pdf|zip|gz|db|sqlite|wasm)$/i;

const findings = [];
for (const { name, path: file, read } of entries) {
  if (BINARY.test(file)) continue;
  let text;
  try {
    text = read();
  } catch {
    continue;
  }
  if (text.includes('\0')) continue;
  for (const h of scanText(text, RULES, { skip: (rule) => allowed(file, rule) })) findings.push(`${name}:${h.line}  ${h.rule}  ${h.shown}`);
}

// History holds old paths an allowlist entry may no longer match: no staleness check there.
const stale = HISTORY ? [] : allowRes.filter((a) => a.used === 0 && files.some((f) => a.re.test(f)) === false);
console.log(HISTORY
  ? `[leak-scan] history: ${entries.length} distinct file version(s) at ${files.length} path(s) in ${ROOT}${ONLY.length ? ` (only ${ONLY.join(', ')})` : ''}`
  : `[leak-scan] ${files.length} ${argv.includes('--untracked') ? 'tracked and untracked' : 'tracked'} file(s) under ${ROOT}${ONLY.length ? ` (only ${ONLY.join(', ')})` : ''}`);
console.log(denylistLabel());
for (const f of findings) console.log(`  ${f}`);
for (const a of stale) console.log(`  allowlist entry matches no tracked file: ${a.path} (${a.rule})`);
if (findings.length || stale.length) {
  console.log(`[leak-scan] FAILED: ${findings.length} finding(s)${stale.length ? `, ${stale.length} stale allowlist entr${stale.length === 1 ? 'y' : 'ies'}` : ''}`);
  process.exit(1);
}
console.log('[leak-scan] clean');
