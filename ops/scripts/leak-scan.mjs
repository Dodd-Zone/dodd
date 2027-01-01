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
//   node ops/scripts/leak-scan.mjs --push          # what a push of the current branch would add: the files, file
//                                                  # names, messages and people of every commit that the base does
//                                                  # not have, and the branch name (before every push)
//        [--base <remote>/<branch>]                # the base, a fetched branch of a remote; default origin/stage
//   node ops/scripts/leak-scan.mjs --text <file|->  # one text about to leave (an issue, a message);
//                                                  # adds any absolute path (C:\x, \\host\share; relative
//                                                  # and <placeholder>/{placeholder} paths pass) and
//                                                  # this machine's home, account and host name
//                                                  # (not in CI; LEAK_SCAN_IDENTITY=0 turns it off)
// Exit: 0 clean, 1 findings (or a stale/invalid allowlist), 2 usage error, or --push could not read everything.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from '../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { BINARY, allowEntry, loadRules, parseAllowlist, scanText, textRulesFor } from './lib/leak-rules.mjs';
import { NotChecked, READ_LIMITS, branchName, changedEntries, commitAt, commitText, commitsOf, mergeBases, readCommits, textOf, timeLeft } from './lib/pr-objects.mjs';

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(arg('--root') ?? path.join(SCRIPT_DIR, '..', '..'));
const ONLY = (arg('--only') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const PUSH = argv.includes('--push');
const BASE = argv.includes('--base') ? arg('--base') : 'origin/stage';
// An argument this version does not know could ask for more than it reads, so "clean" would say too much.
for (let i = 0; i < argv.length; i++) {
  if (['--root', '--only', '--base', '--text'].includes(argv[i])) i++;
  else if (!['--push', '--history', '--untracked', '--require-denylist'].includes(argv[i])) {
    console.error('[leak-scan] usage: unknown argument; known are --root <dir>, --only <paths>, --untracked, --history, --push, --base <remote>/<branch>, --text <file|-> and --require-denylist');
    process.exit(2);
  }
}
// Another mode or a part of the files beside --push would say "clean" about something else than the push.
if (PUSH ? ['--only', '--untracked', '--history', '--text'].some((a) => argv.includes(a)) || !BASE || BASE.startsWith('-') : argv.includes('--base')) {
  console.error('[leak-scan] usage: leak-scan.mjs --push [--base <remote>/<branch>] [--root <dir>] [--require-denylist]; --push takes no other mode, and --base needs --push');
  process.exit(2);
}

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
let allowRes = [];
if (fs.existsSync(ALLOW_FILE)) {
  try {
    allowRes = parseAllowlist(fs.readFileSync(ALLOW_FILE, 'utf8'));
  } catch (e) {
    console.error(`[leak-scan] ${ALLOW_FILE}: ${e.message}`);
    process.exit(1);
  }
}
const allowed = (file, rule) => {
  const hit = allowEntry(allowRes, file, rule);
  if (hit) hit.used++;
  return Boolean(hit);
};

// ---------- --push: what a push of the current branch would add ----------
if (PUSH) {
  const UNREAD = {
    branch: 'no branch is checked out, so its name is not known',
    base: 'the base is not a fetched branch of a remote: fetch it, or name another one, such as --base origin/main',
    history: 'the branch and the base have no common commit',
    limit: 'the commits are over a size or count limit',
    time: 'the scan ran out of time',
  };
  const found = [];
  // An address can hold a listed word, so its place is printed and not the address. The folder is not
  // printed either: a worktree often has the name of its branch.
  const rules = RULES.map((r) => (r.id === 'email' ? { ...r, shown: '(an address)' } : r));
  const add = (where, text, skip) => {
    for (const h of scanText(text, rules, { skip })) found.push(`${where(h.line)}  ${h.rule}  ${h.shown}`);
  };
  let read;
  try {
    const at = { dir: path.join(ROOT, '.git'), env: process.env, remaining: timeLeft(READ_LIMITS.runMs) };
    const tip = commitAt(at, 'HEAD');
    const branch = branchName(at);
    // Only what was fetched from a remote is out already; a local branch can hold commits that are not.
    const base = commitAt(at, `refs/remotes/${BASE}`, 'base');
    add(() => 'the name of the branch', branch);
    const commits = commitsOf(at, base, tip);
    const { files: versions, objects } = readCommits(at, { commits, changed: changedEntries(at, mergeBases(at, base, tip), tip) }, READ_LIMITS);
    let binary = 0;
    for (const e of versions) {
      at.remaining();
      const skip = (rule) => allowed(e.path, rule);
      // A file name with a finding is not printed: its commit and its place in that commit are.
      const name = scanText(e.path, RULES).length ? `file ${e.n} of ${e.commit ? `commit ${e.commit.slice(0, 7)}` : 'the difference to the base'}` : `${e.path}@${(e.commit ?? tip).slice(0, 7)}`;
      add(() => `the name of ${name}`, e.path, skip);
      const text = e.mode === '160000' ? '' : textOf(e.path, objects.get(e.oid));
      if (text === null) binary++;
      else add((line) => `${name}:${line}`, text, skip);
    }
    for (const sha of commits) {
      at.remaining();
      const { people, message } = commitText(objects.get(sha));
      // GitHub's own address, on every commit it makes itself (a merge in the browser), is nobody's.
      add((line) => `the ${line === 1 ? 'author' : 'committer'} of commit ${sha.slice(0, 7)}`, people.replace(/<noreply@github\.com>/g, ''));
      add((line) => `the message of commit ${sha.slice(0, 7)}:${line}`, message);
    }
    read = `${commits.length} commit(s) that ${base.slice(0, 7)} does not have, with ${versions.length} file version(s) (${binary} binary, not searched), and the branch name`;
  } catch (e) {
    if (!(e instanceof NotChecked)) throw e;
    // A file name with a finding is not printed here either.
    const which = e.file && !scanText(e.file, RULES).length ? ` (${e.file})` : '';
    console.error(`[leak-scan] NOT CHECKED: ${UNREAD[e.code] ?? 'git could not read the commits completely'}${which}`);
    process.exit(2);
  }
  console.log(`[leak-scan] push: ${read}`);
  console.log(denylistLabel());
  for (const f of found) console.log(`  ${f}`);
  console.log(found.length ? `[leak-scan] FAILED: ${found.length} finding(s)` : '[leak-scan] clean');
  process.exit(found.length ? 1 : 0);
}

// ---------- what to scan ----------
// Default: the tracked files. --untracked adds new files git does not ignore
// (a leak in a file not yet added would otherwise pass). --history scans every
// version of every file in every commit instead, once per distinct content: run
// it before the first push of a repo, since history is published too.
const git = (args, input) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 29, input });
const HISTORY = argv.includes('--history');
const keep = (f) => !ONLY.length || ONLY.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p || f.startsWith(p + '/')));
const unopened = []; // new folders that could not be opened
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
    const kinds = new Map(types.split('\n').filter(Boolean).map((l) => l.split(' ')));
    // What Git does not call a tree, a commit or a tag is read like a file: one it cannot read is then named.
    entries = [...seen].filter(([sha]) => !['tree', 'commit', 'tag'].includes(kinds.get(sha))).map(([sha, p]) => ({
      name: `${p}@${sha.slice(0, 7)}`,
      path: p,
      read: () => git(['cat-file', 'blob', sha]),
    }));
    files = [...new Set(entries.map((e) => e.path))];
  } else {
    files = git(['ls-files', '-z']).split('\0').filter(Boolean);
    if (argv.includes('--untracked')) {
      const r = spawnSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 29, env: { ...process.env, LC_ALL: 'C' } });
      if (r.status !== 0) throw new Error('git ls-files failed');
      files.push(...r.stdout.split('\0').filter(Boolean));
      unopened.push(...[...r.stderr.matchAll(/could not open directory '(.+)'/g)].map((m) => m[1]));
    }
    files = files.filter(keep);
    entries = files.map((f) => ({ name: f, path: f, read: () => readListed(f) }));
  }
} catch (e) {
  console.error(`[leak-scan] not a git checkout: ${ROOT}`);
  process.exit(2);
}
/**
 * The text of a listed file: the target of a link, and Git's index for a file that is gone from the folder (it is
 * still committed, so it goes out with a push). Null for a submodule, and for what is in neither place.
 */
function readListed(file) {
  const full = path.join(ROOT, file);
  try {
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) return fs.readlinkSync(full);
    return stat.isDirectory() ? null : fs.readFileSync(full, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
    const ids = git(['--literal-pathspecs', 'ls-files', '-s', '-z', '--', file]).split('\0').filter((l) => l && !l.startsWith('160000 ')).map((l) => l.split(' ')[1]);
    return ids.length ? ids.map((id) => git(['cat-file', 'blob', id])).join('\n') : null;
  }
}
const findings = unopened.filter(keep).map((dir) => `${dir}  unreadable  the folder could not be opened, so nothing in it was searched`);
for (const { name, path: file, read } of entries) {
  if (BINARY.test(file)) continue; // the scanner's own allowlist names rules, not terms
  let text;
  try {
    text = read();
  } catch (e) {
    findings.push(`${name}  unreadable  could not be read (${e.code ?? 'error'}), so it was not searched`);
    continue;
  }
  if (text === null || text.includes('\0')) continue;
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
