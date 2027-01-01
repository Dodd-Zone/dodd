#!/usr/bin/env node
// commit-content.mjs: the one serialized committer for workspace content.
//
// Sessions, the dashboard, the MCP server and jobs all write into the workspace, and
// nothing committed what they wrote. This script commits named paths only, one run
// at a time, with optional publication:
//
//   node ops/scripts/commit-content.mjs --paths <p> [<p> ...] [options]
//   node ops/scripts/commit-content.mjs --machine [options]
//
//   --paths <p...>    files or folders, relative to the workspace (DODD_HOME)
//   --machine         workspace content and profiles; the content-commit job runs this
//   --message <text>  the commit subject (default: "Content: <n> file(s) ...")
//   --task T-NNNN     adds a "Task:" trailer
//   --session <id>    adds a "Session:" trailer (default: CLAUDE_CODE_SESSION_ID)
//   --dry-run         previews local changes and, with --push, outgoing history
//   --push            requests publication after the local commit
//   --no-push         explicitly selects local-only mode (the default)
//   --quiet-minutes N leave --machine files modified in the last N minutes for the next run
//                     (default 10; env COMMIT_CONTENT_QUIET_MINUTES; 0 turns it off)
//
// Rules:
// - The workspace is DODD_HOME. It must be the top of a git checkout on `main`.
// - --machine never commits new scratch: untracked files under content/ in a `_parts/`
//   or `_tools/` folder, or named `*.tmp` (a tracked file there is content and commits
//   as usual), and (see --quiet-minutes) files still being written.
//   Skipped files stay in the worktree for a later run. Deletions are always eligible.
//   Files named with --paths are exempt: naming a file is the request to commit it.
// - Never `git add -A`: only the given paths that git reports as modified, deleted
//   or untracked are staged in a private index, so files another session
//   staged stay out of the commit.
// - Serialized: an exclusive lock file at <state>/locks/commit-content.lock (pid and
//   time inside; stale after 10 minutes or when its pid is gone). A second run waits
//   for it. A git `index.lock` held by someone else is waited out too (up to 30 s).
// - Secret scan of exactly what is staged, with the secret rules of the core's leak
//   scanner (lib/leak-rules.mjs: tokens and private keys). The workspace is private,
//   so emails, Slack ids, user paths and the org denylist are expected there and not
//   checked. On a finding nothing is committed, this run's staging is undone, and
//   only file names and rule names are printed. --machine leaves out just the files with a
//   finding and commits the rest, so one file cannot hold up all others. It still fails
//   and pushes nothing.
// - A symbolic link or junction is never followed. --paths refuses it; --machine leaves out
//   the link and all below it, commits the rest and fails in the same way.
// - Record pending commits durably before pushing. Scheduled runs may adopt
//   existing commits after checking their paths and scanning their blobs.
// - A divergent remote is rebased once only with a clean index and worktree,
//   and only when all pending commits were originally recorded by this script.
// - The ledger contains pending and completion events (time, sha, paths, task,
//   session, pushed). The latest event for a sha is its publication status.
// - A --push that is stopped on purpose is noted in <state>/cache/content-push-stop.json, for
//   the notice on Overview: why, and the files, never what was found in them. The next good
//   push removes it, and so does --machine --no-push, the job with its push switched off.
// - A --push that fails is noted there too: at once when the sign-in or the right to write is
//   missing. No network, or a reason that isn't known, can pass by itself, so its first failure
//   only notes the time, without a `why`; one 3 hours later or more, with no good push between, gives the reason.
//
// Exit: 0 local success (including nothing to commit or a deferred push),
// 1 secret findings, 2 local refusal or usage, or a link, 3 Git/ledger failure, a moved HEAD, a
// commit whose index update failed, or a blocked publication preview, 4 lock not acquired in time.
// With --machine, 1 and 2 can come after a commit of all the rest: the output says so.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from '../../packages/core-lib/src/child-process.mjs';
import { stateDirOf } from './lib/legacy-names.mjs';
import { GENERIC, scanText } from './lib/leak-rules.mjs';
import { FAILURES, PASSING, failureNote, whyFailed } from './lib/push-failure.mjs';
import { quoteCommandArg } from '../../packages/core-lib/src/command-quote.mjs';
import { removeRetrying, writeFileAtomic } from '../../packages/core-lib/src/fs-atomic.mjs';
import { retrying } from '../../packages/core-lib/src/locks.mjs';

/** Workspace trees maintained by the content-commit job. Git ignore rules apply to untracked files. */
export const MACHINE_PATHS = ['content/**', 'profiles/**'];

const LOCK_STALE_MS = 10 * 60 * 1000;
const LOCK_WAIT_MS = Number(process.env.COMMIT_CONTENT_LOCK_WAIT_MS) || 5 * 60 * 1000;
const INDEX_LOCK_WAIT_MS = Number(process.env.COMMIT_CONTENT_INDEX_WAIT_MS) || 30 * 1000;
const GIT_TIMEOUT_MS = 60 * 1000;
// Test hook: hold the lock this long before working, so a selftest can make two runs overlap.
const HOLD_MS = Number(process.env.COMMIT_CONTENT_TEST_HOLD_MS) || 0;
const QUIET_DEFAULT_MIN = 10;
const FUTURE_SLACK_MS = 60 * 1000;
const PASSING_MS = 3 * 60 * 60 * 1000; // a time, not a number of tries: how often the push runs is a setting of the job
const SECRET_RULES = GENERIC.filter((r) => r.secret);
const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|pdf|zip|gz|db|sqlite|wasm)$/i;

// ---------- arguments ----------
const argv = process.argv.slice(2);
const KNOWN = new Set(['--paths', '--machine', '--quiet-minutes', '--message', '--task', '--session', '--dry-run', '--push', '--no-push', '--help', '-h']);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (n) => argv.includes(n);
const out = (s) => console.log(`[commit-content] ${s}`);
const refuse = (s, code = 2) => {
  console.error(`[commit-content] ${s}`);
  process.exit(code);
};

if (flag('--help') || flag('-h')) {
  const lines = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n');
  const end = lines.findIndex((l) => l.startsWith('// Rules:')); // the usage block ends where the rules start
  console.log(lines.slice(1, end > 1 ? end : 20).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}
for (const a of argv) if (a.startsWith('--') && !KNOWN.has(a)) refuse(`unknown option ${a}`);

const explicit = [];
{
  const i = argv.indexOf('--paths');
  if (i >= 0) for (let j = i + 1; j < argv.length && !argv[j].startsWith('--'); j++) explicit.push(argv[j]);
  if (i >= 0 && !explicit.length) refuse('--paths needs at least one path');
}
const MACHINE = flag('--machine');
if (!explicit.length && !MACHINE) refuse('give --paths <p...> or --machine');
const TASK = opt('--task');
if (flag('--task') && !/^T-\d{4,}$/.test(TASK ?? '')) refuse(`--task must look like T-0001, got ${TASK ?? '(nothing)'}`);
// A job run (DODD_JOB_NAME is set by the scheduler) is no session's work, even when
// the dashboard was started from a Claude session and inherited its id.
const SESSION = (opt('--session') ?? (process.env.DODD_JOB_NAME ? '' : process.env.CLAUDE_CODE_SESSION_ID) ?? '').trim();
const MESSAGE = opt('--message');
if (flag('--message') && !MESSAGE?.trim()) refuse('--message needs text');
if (flag('--quiet-minutes') && (opt('--quiet-minutes') === undefined || opt('--quiet-minutes').startsWith('--'))) refuse('--quiet-minutes needs a number of minutes');
// An empty variable (a blank line in a job's environment) means the default, not a refusal of every run.
const QUIET_RAW = opt('--quiet-minutes') ?? (String(process.env.COMMIT_CONTENT_QUIET_MINUTES ?? '').trim() || String(QUIET_DEFAULT_MIN));
const QUIET_MIN = /^\d+(\.\d+)?$/.test(String(QUIET_RAW).trim()) ? Number(QUIET_RAW) : NaN;
if (!Number.isFinite(QUIET_MIN)) refuse(`--quiet-minutes must be a number of minutes (0 or more), got ${QUIET_RAW}`);
const DRY = flag('--dry-run');
const PUSH = flag('--push');
if (PUSH && flag('--no-push')) refuse('--push and --no-push are mutually exclusive');

// ---------- workspace ----------
const WS_RAW = (process.env.DODD_HOME ?? '').trim();
if (!WS_RAW) refuse('DODD_HOME is not set: run from a Dodd session, or set DODD_HOME=<workspace>');
const WS = path.resolve(WS_RAW);
if (!fs.existsSync(WS)) refuse(`DODD_HOME does not exist: ${WS}`);

// Unattended: a credential prompt must fail the push, not hang while holding the lock.
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
if (DRY) GIT_ENV.GIT_OPTIONAL_LOCKS = '0'; // status must not refresh the index on disk
const git = (args, { input, allowFail = false, env = GIT_ENV } = {}) => {
  const r = spawnSync('git', args, { cwd: WS, encoding: 'utf8', input, maxBuffer: 1 << 28, env, timeout: GIT_TIMEOUT_MS, windowsHide: true });
  if (r.error) {
    if (allowFail) return { ...r, status: r.status ?? 1, stderr: r.stderr || r.error.message };
    refuse(`git did not run: ${r.error.message}`, 3);
  }
  if (r.status !== 0 && !allowFail) {
    console.error(`[commit-content] git ${args[0]} failed:\n${(r.stderr || r.stdout).trim()}`);
    process.exit(3);
  }
  return r;
};

const top = git(['rev-parse', '--show-toplevel'], { allowFail: true });
if (top.status !== 0) refuse(`DODD_HOME is not a git checkout: ${WS}`);
const same = (a, b) => {
  const n = (p) => {
    let r = path.resolve(p);
    try { r = fs.realpathSync.native(r); } catch { /* keep resolved */ }
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return n(a) === n(b);
};
if (!same(top.stdout.trim(), WS)) refuse(`DODD_HOME is inside a checkout, not its top (${top.stdout.trim()}); paths are workspace-relative`);

// ---------- a push that was stopped on purpose ----------
// Not in the ledger: every version of this script refuses to publish over a row that it does not know.
const STOP = path.join(stateDirOf(WS), 'cache', 'content-push-stop.json');
const STOP_NAMES = 20;
/** A name can hold a key too. Such a one is only counted. */
const plain = (name) => name.length <= 300 && !/\p{C}/u.test(name) && !scanText(name, SECRET_RULES).length;
/** `why` is a word that apps/control-plane/lib/content-push.ts has a sentence for. `selection`: what this run was asked to push. */
function stopped(why, files = [], selection = roots) {
  if (!PUSH || DRY) return;
  const all = [...new Set(files)], names = all.filter(plain).slice(0, STOP_NAMES);
  const record = { at: new Date().toISOString(), seen: topOfPushLog(), why, files: names, more: all.length - names.length, selection: selection.every(plain) ? selection : ['content', 'profiles'] };
  try { writeFileAtomic(STOP, JSON.stringify(record) + '\n'); } catch { /* the notice is lost, not the refusal */ }
}
/** `sent`: something was pushed, or pushes are switched off. With nothing left to send, the stop is over only if this run looked at all that was stopped. */
function stopOver(sent) {
  try {
    if (!sent) {
      if (!lookedAt(JSON.parse(fs.readFileSync(STOP, 'utf8')))) return;
    }
    removeRetrying(STOP);
  } catch { /* none, or a damaged one: the next push that sends something removes it */ }
}
function lookedAt({ files, more, selection }) {
  const later = [...skipped.scratch, ...skipped.recent];
  return selection.every((p) => under(roots, p)) && !later.some((f) => more || files.includes(f));
}
/** A push that failed. `why` is one of FAILURES, never a word of Git. `checked`: all that waits was looked at, so only the remote was in the way. */
function failed(why, checked = false) {
  const now = Date.now(), at = new Date(now).toISOString(), passing = PASSING.includes(why);
  try {
    let old = null;
    try { old = JSON.parse(fs.readFileSync(STOP, 'utf8')); } catch { /* none, or a damaged one */ }
    if (!old || Number.isNaN(Date.parse(old.at)) || pushedByHand(old)) old = null;
    // One notice: a stop on purpose stays before a failure, and what somebody has to do before what can pass.
    if (typeof old?.why === 'string') {
      if (!FAILURES.includes(old.why) ? passing || !checked || !lookedAt(old) : passing && !PASSING.includes(old.why)) return;
    }
    const since = Date.parse(old?.since) <= now ? old.since : at;
    const shown = !passing || now - Date.parse(since) >= PASSING_MS;
    writeFileAtomic(STOP, JSON.stringify({ at, seen: topOfPushLog(), since, ...(shown ? { why } : {}), files: [], more: 0, selection: [] }) + '\n');
  } catch { /* the notice is lost, not the run */ }
}
/** Git's log of origin/main, the newest line first. It notes each push from this folder. null: it couldn't be read.
 *  Without `--no-show-signature` a user's `log.showSignature` puts lines about the signature between them, the same for many commits. */
function pushLog(most) {
  const log = git(['reflog', 'show', '--no-show-signature', '--date=unix', '--format=%H %gd %gs', '-n', String(most), 'refs/remotes/origin/main'], { allowFail: true });
  return log.status === 0 ? log.stdout.split('\n').filter(Boolean) : null;
}
/** The record keeps this line: what is above it later came after the record. */
function topOfPushLog() {
  const log = pushLog(1);
  return log ? log[0] ?? '' : undefined;
}
/** Was something pushed from this folder since the record was written? The log has whole seconds only and the clock can be set back,
 *  so the line in the record decides. The times do for a record without one, or when the log has it no more. The dashboard asks the
 *  same (lib/data/overview.ts). */
function pushedByHand({ at, seen }) {
  const log = pushLog(1000) ?? [];
  const push = log.findIndex((l) => l.endsWith(' update by push'));
  if (push < 0) return false;
  const known = seen === '' ? log.length : log.indexOf(seen);
  return known >= 0 ? push < known : Number(/@\{(\d+)\}/.exec(log[push])?.[1]) * 1000 > Date.parse(at);
}

// The job runs with --no-push once its push is switched off: then no push is coming that could end the notice.
if (MACHINE && flag('--no-push') && !DRY) stopOver(true);

const branch = git(['branch', '--show-current']).stdout.trim();
if (branch !== 'main') {
  stopped('branch', [], []);
  // `checkout -b` also works before the first commit, and it keeps the branch that was there.
  const has = git(['show-ref', '--verify', '--quiet', 'refs/heads/main'], { allowFail: true }).status === 0;
  refuse(`the workspace is on "${branch || '(detached)'}", not main; commit-content only commits to main. ${has ? "Switch to it (the folder then has main's files)" : 'Make main from here'}: git -C ${quoteCommandArg(WS, { quotes: 'double' })} checkout ${has ? '' : '-b '}main`);
}

// Where the disk doesn't tell upper from lower case, a file or folder can be renamed only in case.
let spellings = null; // in lower case -> the committed spellings of files and folders, with true for a file
/** The spelling of a path in HEAD (`committed`) if that is the same thing on this disk, and the one to commit it under (`name`). */
function spelling(file) {
  if (!spellings) {
    spellings = new Map();
    for (const f of git(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], { allowFail: true }).stdout?.split('\0') ?? []) {
      for (let p = f; p && p !== '.'; p = path.posix.dirname(p)) {
        const low = p.toLowerCase();
        if (!spellings.has(low)) spellings.set(low, new Map());
        else if (spellings.get(low).has(p)) break;
        spellings.get(low).set(p, p === f);
      }
    }
    spellings.folds = git(['config', '--type=bool', '--get', 'core.ignorecase'], { allowFail: true }).stdout?.trim() === 'true';
  }
  const ascii = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  // Found under this spelling too, but its folder doesn't list it: another spelling of the same thing.
  const alias = (p) => fs.lstatSync(path.join(WS, p), { throwIfNoEntry: false }) && !fs.readdirSync(path.join(WS, path.dirname(p))).includes(path.basename(p));
  let committed = '', name = '';
  for (const part of file.split('/')) {
    const want = committed + part, all = spellings.get(want.toLowerCase());
    const found = !all || all.has(want) ? want : [...all.keys()].find((p) => p.startsWith(committed) && alias(p)) ?? want;
    const other = found.slice(committed.length);
    name += (spellings.folds && ascii(other) === ascii(part) ? other : part) + '/';
    committed = found + '/';
  }
  return { committed: committed.slice(0, -1), name: name.slice(0, -1) };
}
/** The path as the disk spells it, or '' where nothing is. */
function onDiskAs(file) {
  try { return path.relative(fs.realpathSync.native(WS), fs.realpathSync.native(path.join(WS, file))).split(path.sep).join('/'); } catch { return ''; }
}

// Explicit paths stay inside the workspace; they become literal pathspecs.
const pathspecs = [];
const roots = [];
for (const p of explicit) {
  const abs = path.resolve(WS, p);
  const rel = path.relative(WS, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) refuse(`path is outside the workspace (or is the workspace itself): ${p}`);
  const posix = rel.split(path.sep).join('/');
  if (posix === '.git' || posix.startsWith('.git/')) refuse(`path is inside .git: ${p}`);
  // Git lists what it has under the committed spelling, and new files under the one on the disk.
  const disk = onDiskAs(posix), given = disk.toLowerCase() === posix.toLowerCase() ? [posix, disk] : [posix];
  for (const name of new Set(given.flatMap((p) => [p, spelling(p).committed, spelling(p).name]))) {
    pathspecs.push(`:(literal)${name}`);
    roots.push(name.split('/').join(path.sep));
  }
}
const named = roots.length;
if (MACHINE) {
  pathspecs.push(...MACHINE_PATHS.map((g) => `:(glob)${g}`));
  roots.push(...MACHINE_PATHS.map(g => g.slice(0, -3)));
}

// A job for the whole workspace works around what it can't commit; named paths are committed all or not at all.
const LEAVES_OUT = MACHINE && !explicit.length;
/** Links that this run leaves out. Filled before Git lists anything: one that appears later is still refused. */
let links = [];
const linkName = (abs) => {
  const name = path.relative(WS, abs).split(path.sep).join('/');
  return plain(name) ? name : '(a name that is not shown)';
};
const linked = (abs, more = '') => {
  stopped('link');
  refuse(`refusing a symbolic link or junction in the selection: ${linkName(abs)}${more}`);
};
// Git for Windows can descend into a junction during status itself. Walk
// components first, then directories, without opening any linked target.
function checkSelection(rel, collect = false) {
  let dir = WS;
  // Git reports '/' on every platform; a lone path.sep split would skip the folders in between.
  for (const part of rel.split(path.sep === '\\' ? /[\\/]/ : '/')) {
    dir = path.join(dir, part);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return; // Git still needs to see deletions.
    if (stat.isSymbolicLink()) linked(dir);
    if (!stat.isDirectory()) return stat;
  }
  const pending = [dir];
  while (pending.length) {
    const parent = pending.pop();
    for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
      if (parent === WS && entry.name === '.git') continue;
      const abs = path.join(parent, entry.name);
      if (entry.isSymbolicLink()) {
        if (collect) links.push(abs);
        else if (!links.includes(abs)) linked(abs);
      } else if (entry.isDirectory()) pending.push(abs);
    }
  }
}

// Every listed file except a deletion must exist as a regular file: a name Git
// listed through a link that is gone again must not be printed or committed.
function validate(files, gone = new Set()) {
  for (const root of roots) checkSelection(root);
  for (const file of files) {
    if (file.includes('\n') || !roots.some(root => {
      const rel = path.relative(path.resolve(WS, root), path.resolve(WS, file));
      return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
    })) refuse('Git reported a path outside the selection or with a newline');
    if (!checkSelection(file)?.isFile() && !gone.has(file)) refuse('a listed file is missing or is not a regular file');
  }
}
const isDeletion = (c) => c.x === 'D' || c.y === 'D';

// ---------- what changed under those paths ----------
/** New scratch, never content: untracked files in _parts/ and _tools/ folders and *.tmp files under content/.
 *  A tracked file there was committed on purpose (evidence tooling, say), so its edits commit as usual. */
const isScratch = (c) => c.x === '?' && c.file.startsWith('content/') && (/(^|\/)(_parts|_tools)\//.test(c.file) || /\.tmp$/i.test(c.file));
const under = (list, file) => list.some((root) => {
  const rel = path.relative(path.resolve(WS, root), path.resolve(WS, file));
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
});
const underExplicit = (file) => under(roots.slice(0, named), file);
/** Why a --machine file waits: 'scratch', 'recent', or null. A file named with --paths and a deletion never wait. */
function waitReason(c, now) {
  if (isDeletion(c) || underExplicit(c.file)) return null;
  if (isScratch(c)) return 'scratch';
  if (QUIET_MIN > 0) {
    const stat = fs.lstatSync(path.join(WS, c.file), { throwIfNoEntry: false });
    // A file up to a minute in the future (a skewed clock) still counts as just written; one further
    // in the future (a bad archive date, another device's clock) is not "recent", or it would never commit.
    const age = stat ? now - stat.mtimeMs : Infinity;
    if (age > -FUTURE_SLACK_MS && age < QUIET_MIN * 60 * 1000) return 'recent';
  }
  return null;
}
let skipped = { scratch: [], recent: [] };
/** [{ x, y, file }] from `git status --porcelain -z` (untracked files listed one by one). */
function changed() {
  links = [];
  for (const root of roots) checkSelection(root, LEAVES_OUT);
  const without = links.map((abs) => `:(exclude,literal)${path.relative(WS, abs).split(path.sep).join('/')}`);
  // Git must not walk behind a link: it could lead back here, or to very many files. Windows takes 32,767 characters in one command.
  if (without.join(' ').length > 24000) linked(links[0], ` and ${links.length - 1} more, too many to leave out`);
  // Without the optional lock: a status that is ended early would leave it behind, and every later run would stop at it.
  const raw = git(['status', '--porcelain=v1', '--no-renames', '-z', '--untracked-files=all', '--', ...pathspecs, ...without], { env: { ...GIT_ENV, GIT_OPTIONAL_LOCKS: '0' } }).stdout;
  const parts = raw.split('\0');
  const list = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    const x = e[0];
    const y = e[1];
    const file = e.slice(3);
    // Also what Git calls deleted because a link stands where its folder was.
    if (under(links, file)) continue;
    list.push({ x, y, file });
  }
  // Held files skip validate() (a vanished one is fine), so refuse a newline in any name here, as before.
  if (list.some((c) => c.file.includes('\n'))) refuse('Git reported a path outside the selection or with a newline');
  const now = Date.now();
  skipped = { scratch: [], recent: [] };
  const keep = [];
  for (const c of list) {
    const why = waitReason(c, now);
    if (why) skipped[why].push(c.file);
    else keep.push(c);
  }
  // Never print names from a swapped directory. A skipped file that vanished meanwhile is no error.
  validate(keep.map(c => c.file), new Set(keep.filter(isDeletion).map(c => c.file)));
  return keep;
}
function reportSkipped(verbose) {
  const n = skipped.scratch.length + skipped.recent.length;
  if (!n) return;
  out(`left ${n} file(s) for a later run: ${skipped.scratch.length} scratch (_parts/, _tools/, *.tmp), ${skipped.recent.length} modified in the last ${QUIET_MIN} min`);
  if (verbose) {
    for (const f of [...skipped.scratch, ...skipped.recent].slice(0, 20)) {
      checkSelection(f); // refuses a link in the path; a vanished file is fine
      console.log(`  waits  ${f}`);
    }
  }
}

/** Says which links were left out. The caller ends the run with an error. */
function reportLinks() {
  if (!links.length) return;
  stopped('link');
  console.error(`[commit-content] left out ${links.length} symbolic link(s) or junction(s), with all below:`);
  for (const abs of links.slice(0, 20)) console.error(`  ${linkName(abs)}`);
  if (links.length > 20) console.error(`  ... and ${links.length - 20} more`);
  console.error('[commit-content] put the files themselves there or remove the link, then run again.');
}

// ---------- sleeping without a busy loop ----------
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => Atomics.wait(sleeper, 0, 0, ms);

// ---------- the lock ----------
const LOCK_DIR = path.join(stateDirOf(WS), 'locks');
const LOCK = path.join(LOCK_DIR, 'commit-content.lock');
let haveLock = false;

const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

function acquireLock() {
  fs.mkdirSync(LOCK_DIR, { recursive: true });
  const until = Date.now() + LOCK_WAIT_MS;
  let said = false;
  for (;;) {
    try {
      fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, time: new Date().toISOString(), host: os.hostname() }) + '\n', { flag: 'wx' });
      haveLock = true;
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') refuse(`cannot create the lock ${LOCK}: ${e.message}`, 4);
    }
    let holder = null;
    try { holder = JSON.parse(fs.readFileSync(LOCK, 'utf8')); } catch { /* being written, or garbage */ }
    let mtime = Date.now();
    try { mtime = fs.statSync(LOCK).mtimeMs; } catch { continue; /* just removed: try again */ }
    const age = Date.now() - (Date.parse(holder?.time) || mtime);
    const sameHost = !holder?.host || holder.host === os.hostname();
    if ((holder && sameHost && !alive(holder.pid)) || ((!holder || !sameHost) && age > LOCK_STALE_MS)) {
      out(`removing a stale lock (pid ${holder?.pid ?? '?'}, ${Math.round(age / 1000)} s old)`);
      try { fs.unlinkSync(LOCK); } catch { /* someone else removed it */ }
      continue;
    }
    if (Date.now() > until) refuse(`another commit-content run holds ${LOCK} (pid ${holder?.pid ?? '?'}); gave up after ${Math.round(LOCK_WAIT_MS / 1000)} s`, 4);
    if (!said) out(`waiting for another commit-content run (pid ${holder?.pid ?? '?'})`);
    said = true;
    sleep(250 + Math.floor(Math.random() * 250));
  }
}

function releaseLock() {
  if (!haveLock) return;
  haveLock = false;
  try {
    const holder = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
    if (holder.pid === process.pid) fs.unlinkSync(LOCK);
  } catch { /* already gone */ }
}
process.on('exit', releaseLock);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    releaseLock();
    process.exit(130);
  });
}

function waitForIndexLock() {
  const idx = path.resolve(WS, git(['rev-parse', '--git-path', 'index.lock']).stdout.trim());
  const until = Date.now() + INDEX_LOCK_WAIT_MS;
  let said = false;
  while (fs.existsSync(idx)) {
    if (Date.now() > until) refuse(`${idx} has existed for ${Math.round(INDEX_LOCK_WAIT_MS / 1000)} s: another git process is running (or crashed and left it)`, 3);
    if (!said) out('waiting for another git process (index.lock)');
    said = true;
    sleep(500);
  }
}

// ---------- secret scan of the staged blobs ----------
function scanStaged(files, ref = '', env = GIT_ENV) {
  if (!files.length) return [];
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd: WS, env, input: files.map((f) => `${ref}:${f}`).join('\n') + '\n', maxBuffer: 1 << 30, timeout: GIT_TIMEOUT_MS, windowsHide: true });
  if (r.status !== 0) refuse(`git cat-file failed: ${r.stderr}`, 3);
  const buf = r.stdout;
  const findings = [];
  let pos = 0;
  for (const file of files) {
    const nl = buf.indexOf(10, pos);
    const header = buf.subarray(pos, nl).toString('utf8');
    pos = nl + 1;
    const m = header.match(/^\S+ (\S+) (\d+)$/);
    // "<name> missing": a deletion in a commit. What is about to be committed has no such name, and none is passed over unread.
    if (!m && !ref) refuse('a staged file could not be read for the secret scan; nothing committed', 3);
    if (!m) continue;
    const size = Number(m[2]);
    const body = buf.subarray(pos, pos + size);
    pos += size + 1;
    if (m[1] !== 'blob' || BINARY.test(file) || body.includes(0)) continue;
    const rules = new Set(scanText(body.toString('utf8'), SECRET_RULES).map((h) => h.rule));
    for (const rule of rules) findings.push({ file, rule });
  }
  return findings;
}

// Publication is separate from committing: the process may exit after a local
// commit, after a rejected push, or even after the server accepted the push.
const ledger = path.join(stateDirOf(WS), 'commit-content.jsonl');
function records() {
  try {
    return fs.readFileSync(ledger, 'utf8').split('\n').filter((l) => l.trim()).map((l) => {
      const r = JSON.parse(l);
      if (!/^[a-f0-9]{40,64}$/.test(r.sha) || !Array.isArray(r.paths) ||
          r.paths.some((p) => typeof p !== 'string' || !p.length) || typeof r.pushed !== 'boolean') {
        throw new Error('invalid record');
      }
      return r;
    });
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    refuse('commit ledger is unreadable or invalid; inspect it before retrying (nothing published)', 3);
  }
}
function record(r, pushed = false) {
  fs.mkdirSync(path.dirname(ledger), { recursive: true });
  const fd = fs.openSync(ledger, 'a');
  try {
    fs.writeFileSync(fd, JSON.stringify({ ...r, time: new Date().toISOString(), pushed }) + '\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}
const latestRecords = () => {
  const latest = new Map();
  for (const r of records()) {
    if (r.rebasedFrom) latest.delete(r.rebasedFrom);
    latest.set(r.sha, r);
  }
  return [...latest.values()];
};
const lines = (s) => s.trim().split('\n').filter(Boolean);
const names = (s) => s.split('\0').filter(Boolean).sort();
function unpublished(base, head) {
  return lines(git(['rev-list', '--reverse', `${base}..${head}`]).stdout);
}
function publicationCheck(sha, record) {
  const parents = lines(git(['rev-list', '--parents', '-n', '1', sha]).stdout)[0].split(' ');
  const args = ['diff-tree', '--root', '--no-commit-id', '--name-only', '--no-renames', '-r', '-z', sha];
  const all = names(git(args).stdout);
  const pathCount = all.length;
  if (record && JSON.stringify(all) !== JSON.stringify([...record.paths].sort())) {
    return { pathCount, reason: 'changed paths differ from the ledger', ledgerMismatch: true };
  }
  if (parents.length !== 2 || !pathCount) return { pathCount, reason: 'expected a non-empty single-parent commit' };
  const selected = names(git([...args, '--', ...pathspecs]).stdout);
  if (selected.length !== pathCount) return { pathCount, reason: `${pathCount - selected.length} file(s) outside the selected paths` };
  if (!record && (!MACHINE || explicit.length)) return { pathCount, reason: 'no ledger record' };
  // Scan immutable commit blobs again. Hooks and other editors can change a
  // file after the original staged scan.
  const findings = scanStaged(all, sha);
  if (findings.length) return { pathCount, reason: 'secret scan of unpublished history failed', findings };
  return { pathCount, row: record ?? { sha, paths: all, task: null, session: null, adopted: true } };
}

function checkPublication(commits) {
  const known = new Map(records().map((r) => [r.sha, r]));
  const rows = [];
  for (const sha of commits) {
    const check = publicationCheck(sha, known.get(sha));
    if (check.findings) {
      for (const f of check.findings) console.error(`  ${f.file}  ${f.rule}`);
      stopped('key-in-commit', check.findings.map((f) => f.file));
      refuse(`${check.reason}; nothing published`, 1);
    }
    // A push of named paths also stops at commits that a push of all content takes along.
    if (check.reason) stopped(MACHINE && !explicit.length ? 'commits' : 'waiting');
    if (check.ledgerMismatch) refuse(`refusing to publish local commit ${sha.slice(0, 8)}: ${check.reason}`, 3);
    if (check.reason) return { blocked: `local commit ${sha.slice(0, 8)}: ${check.reason}` };
    rows.push(check.row);
  }
  return { rows };
}

function divergenceBlocker(rows) {
  if (rows.some((r) => r.adopted)) return 'origin/main diverged; reconcile commits made outside commit-content before retrying';
  checkSelection('.'); // The clean-worktree check below covers the whole checkout.
  if (git(['status', '--porcelain', '--untracked-files=all']).stdout.trim()) {
    return 'origin/main diverged; pending commits kept locally because the index/worktree is dirty; reconcile or clean it before retrying';
  }
  return null;
}

function previewPublication() {
  const remote = git(['ls-remote', '--exit-code', 'origin', 'refs/heads/main'], { allowFail: true });
  const base = remote.stdout?.trim().split('\t')[0];
  if (remote.status !== 0 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)) {
    refuse('preview unavailable: could not read origin/main', 3);
  }
  if (git(['cat-file', '-e', `${base}^{commit}`], { allowFail: true }).status !== 0) {
    // Import objects for the observed tip without updating refs or FETCH_HEAD.
    const fetched = git(['fetch', '--no-tags', '--no-prune', '--no-recurse-submodules',
      '--no-write-fetch-head', '--no-auto-maintenance', '--refmap=', 'origin', base], { allowFail: true });
    if (fetched.status !== 0) refuse('preview unavailable: could not fetch the observed origin/main commit', 3);
  }
  const head = git(['rev-parse', 'HEAD']).stdout.trim();
  const pending = unpublished(base, head);
  out(`pending publication: ${pending.length} outgoing commit(s), origin/main ${base}, local HEAD ${head}`);
  const known = new Map(records().map((r) => [r.sha, r]));
  const rows = [];
  let status = 0;
  for (const sha of pending) {
    const check = publicationCheck(sha, known.get(sha));
    const label = `${sha} (${check.pathCount} path(s))`;
    if (check.reason) {
      out(`  ${label} blocked: ${check.reason}`);
      status ||= check.findings ? 1 : 3;
    } else {
      rows.push(check.row);
      const disposition = known.has(sha) ? 'matches ledger' : 'eligible for adoption';
      out(`  ${label} eligible: ${disposition}`);
    }
  }
  if (pending.length && !status && git(['merge-base', '--is-ancestor', base, head], { allowFail: true }).status !== 0) {
    const blocker = divergenceBlocker(rows);
    if (blocker) {
      out(`publication blocked for current history: ${blocker}`);
      status = 3;
    } else {
      out('origin/main diverged; publication would attempt one rebase and recheck the resulting commits');
    }
  }
  return status;
}
function publish() {
  // A private fetched ref supplies a current remote boundary without rewriting
  // another session's origin/main tracking ref. Never force or infer an empty
  // remote: an existing main is required before unattended publication.
  const remoteRef = 'refs/dodd/content-commit/origin-main';
  const env = { ...GIT_ENV, LC_ALL: 'C' }; // the reason of a failure is found by Git's own words
  const fetch = git(['fetch', '--no-tags', 'origin', `+refs/heads/main:${remoteRef}`], { allowFail: true, env });
  const pendingNotice = (reason) => console.warn(`[commit-content] publication pending: ${reason}`);
  if (fetch.status !== 0) {
    // With nothing to send, nothing is missing at the remote.
    if (git(['rev-list', '--count', 'refs/remotes/origin/main..HEAD'], { allowFail: true }).stdout?.trim() !== '0') failed(whyFailed('fetch', fetch));
    return pendingNotice(`could not read origin/main; nothing published (${failureNote('fetch', fetch)})`);
  }
  let head = git(['rev-parse', 'HEAD']).stdout.trim();
  let pending = unpublished(remoteRef, head);
  const checked = checkPublication(pending);
  if (checked.blocked) return pendingNotice(checked.blocked);
  let rows = checked.rows;
  if (!pending.length) {
    // Recover completion when a previous push succeeded but its receipt did not.
    for (const r of latestRecords().filter((r) => !r.pushed)) {
      if (git(['merge-base', '--is-ancestor', r.sha, remoteRef], { allowFail: true }).status === 0) record(r, true);
    }
    stopOver(false);
    out('nothing pending to push');
    return;
  }
  if (git(['merge-base', '--is-ancestor', remoteRef, head], { allowFail: true }).status !== 0) {
    const blocker = divergenceBlocker(rows);
    if (blocker) {
      stopped('diverged');
      return pendingNotice(blocker);
    }
    out('rebasing pending commits on origin/main once (clean index/worktree)');
    const beforeBase = git(['merge-base', remoteRef, head]).stdout.trim();
    if (git(['-c', 'rebase.autoStash=false', '-c', 'rebase.updateRefs=false', 'rebase', '--onto', remoteRef, beforeBase], { allowFail: true }).status !== 0) {
      stopped('diverged');
      const begun = ['rebase-merge', 'rebase-apply'].some((d) => fs.existsSync(path.resolve(WS, git(['rev-parse', '--git-path', d]).stdout.trim())));
      if (begun && git(['rebase', '--abort'], { allowFail: true }).status !== 0) refuse('rebase failed and could not be aborted; inspect repository state manually', 3);
      refuse('rebase failed; aborted and kept pending commits locally', 3);
    }
    head = git(['rev-parse', 'HEAD']).stdout.trim();
    const rewritten = unpublished(remoteRef, head);
    if (rewritten.length !== rows.length) refuse('rebase changed the pending commit set; inspect local history before retrying', 3);
    rows = rows.map((r, i) => ({ ...r, sha: rewritten[i], rebasedFrom: r.sha }));
    for (const r of rows) record(r);
    pending = rewritten;
    const rechecked = checkPublication(pending);
    if (rechecked.blocked) refuse(`publication stopped after rebase: ${rechecked.blocked}`, 3);
  }
  // Record newly adopted commits before any push so a retry can recover a lost receipt.
  const recorded = new Set(records().map((r) => r.sha));
  for (const r of rows) {
    if (!recorded.has(r.sha)) record(r);
  }
  // Push the exact checked object, not the moving branch name: an independent
  // writer cannot sneak an additional commit into this publication.
  const pushed = git(['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no', 'origin', `${head}:refs/heads/main`], { allowFail: true, env });
  if (pushed.status !== 0) {
    if (/^!.*\[remote rejected\].*declined/m.test(pushed.stdout)) stopped('server');
    // Git answers a refusal of the pre-push hook with no line about the ref and no fatal error.
    else if (!pushed.error && !/^!/m.test(pushed.stdout) && !/^fatal:/m.test(pushed.stderr) && fs.existsSync(path.resolve(WS, git(['rev-parse', '--git-path', 'hooks/pre-push']).stdout.trim()))) stopped('hook');
    else {
      const why = whyFailed('push', pushed);
      failed(why === 'newer' ? 'other' : why, true); // newer again and again: nothing takes it in
      return pendingNotice(`push failed; retry with --push to confirm publication (${failureNote('push', pushed, why)})`);
    }
    return pendingNotice('push failed; retry with --push to confirm publication');
  }
  stopOver(true);
  for (const r of rows) record(r, true);
  out(`pushed ${head.slice(0, 8)} to origin main (${pending.length} pending commit(s))`);
}

// ---------- run ----------
if (DRY) {
  const list = changed();
  reportSkipped(true);
  reportLinks();
  if (!list.length) {
    out('nothing to commit under the given paths');
  } else {
    out(`dry run: would commit ${list.length} file(s) to main:`);
    for (const c of list) console.log(`  ${c.x === '?' ? 'new' : c.y === 'D' || c.x === 'D' ? 'deleted' : 'changed'}  ${c.file}`);
  }
  if (links.length) process.exit(2);
  process.exit(PUSH ? previewPublication() : 0);
}

// `git hook run` needs Git 2.36. Older Git runs the hooks directly, which needs a POSIX shell.
const gitVersion = /(\d+)\.(\d+)/.exec(git(['--version']).stdout) ?? [];
const hookRun = !(gitVersion[1] < 2 || (gitVersion[1] == 2 && gitVersion[2] < 36));
if (!hookRun && process.platform === 'win32') refuse(`commit-content needs git 2.36 or newer on Windows to run commit hooks (found ${gitVersion[0]})`);
acquireLock();
if (HOLD_MS) sleep(HOLD_MS);
waitForIndexLock();
records(); // Fail closed before changing files/index if existing history is damaged.

const list = changed();
reportSkipped(false);
reportLinks();
if (!list.length) {
  out('nothing to commit under the given paths');
  if (links.length) process.exit(2);
  if (PUSH) publish();
  process.exit(0);
}
const files = list.map((c) => c.file);
// Do not turn another writer's partial staging into a full-file commit (or
// destroy its staged version when a scan/commit fails). Unrelated staged paths
// remain supported because the private index starts from HEAD.
const staged = list.filter((c) => c.x !== ' ' && c.x !== '?').map((c) => c.file);
if (staged.length) {
  stopped('staged', staged);
  refuse('selected paths already have staged changes; preserve/reconcile that staging before retrying');
}

const deleted = new Set(list.filter(isDeletion).map((c) => c.file));
/** One item for each file of the commit. Where Git takes both spellings for one, a new file goes under the committed one, or one folder
 *  would become two. Where it doesn't (a letter like \u00dc, or core.ignorecase off), it lists all files of a renamed folder as new, but not the
 *  old names as deleted: those go in the same commit, as with any rename. */
function itemsOf(list) {
  const items = list.map((c) => ({ file: c.file, name: c.file, gone: isDeletion(c) }));
  if (!list.some((c) => c.x === '?')) return items;
  const old = [];
  for (const [i, c] of list.entries()) {
    if (c.x !== '?') continue;
    const { name } = spelling(c.file);
    items[i].name = name;
    const real = onDiskAs(c.file);
    // Every committed spelling of this very file, also when its folder was committed under the new one before.
    for (const [p, isFile] of spellings.get(c.file.toLowerCase()) ?? []) {
      if (isFile && p !== name && real && onDiskAs(p) === real) old.push({ file: p, name: p, gone: true, renamedTo: name });
    }
  }
  const names = new Set(old.map((o) => o.name));
  return [...items.filter((i) => !names.has(i.name)), ...old];
}
/** `file` is the name that Git's status gave, `name` the one in the commit. The scan, the commit and the ledger go by `name`. */
let items = itemsOf(list);
const index = path.resolve(WS, git(['rev-parse', '--git-path', 'index']).stdout.trim());
const lock = index + '.lock';
const scratch = fs.mkdtempSync(path.join(path.dirname(index), 'content-snapshot-'));
const snapshot = path.join(scratch, 'tree');
const isolated = { ...GIT_ENV, GIT_INDEX_FILE: path.join(scratch, 'index'), GIT_LITERAL_PATHSPECS: '1' };
let locked = false;
function cleanup() {
  if (locked) fs.rmSync(lock, { force: true });
  fs.rmSync(scratch, { recursive: true, force: true });
}
process.once('exit', cleanup);
fs.mkdirSync(snapshot);
// Read each file through one descriptor. A replacement before or during
// the read must still match the checked file identity and directory chain.
const written = new Map();
for (const { file, name } of items.filter((i) => !i.gone)) {
  const before = checkSelection(file);
  if (!before?.isFile()) refuse('selected file disappeared or changed type');
  const fd = fs.openSync(path.join(WS, file), 'r');
  try {
    const matches = s => s?.isFile() && s.dev === before.dev && s.ino === before.ino &&
      s.size === before.size && s.ctimeMs === before.ctimeMs;
    if (!matches(fs.fstatSync(fd))) refuse('selected file replaced while opening');
    const bytes = fs.readFileSync(fd);
    if (!matches(fs.fstatSync(fd)) || !matches(checkSelection(file))) refuse('selected file changed during snapshot');
    const dest = path.join(snapshot, name);
    const low = name.toLowerCase(), version = [before.dev, before.ino, before.size, before.ctimeMs].join();
    if (written.get(low) === version && fs.existsSync(dest)) continue; // Git listed one file under two spellings
    written.set(low, version);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, bytes, { flag: 'wx', mode: before.mode & 0o777 });
  } finally { fs.closeSync(fd); }
}

// Hold Git's real index lock until the selected entries can be published.
// The private commit index starts from HEAD, excluding unrelated staging.
// The commit is parented on this HEAD and moves the branch only if it is still here.
const parent = git(['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true }).stdout?.trim() ?? '';
try {
  if (fs.existsSync(index)) fs.copyFileSync(index, lock, fs.constants.COPYFILE_EXCL);
  else fs.closeSync(fs.openSync(lock, 'wx'));
  locked = true;
} catch { refuse('could not reserve the workspace index', 3); }
if (git(['diff', '--cached', '--quiet', '--', ...pathspecs], { allowFail: true }).status !== 0) refuse('selection staging changed');
git(['read-tree', parent || '--empty'], { env: isolated });
const reserved = { ...isolated, GIT_INDEX_FILE: lock };
if (!fs.statSync(lock).size) git(['read-tree', '--empty'], { env: reserved });
const fileArgs = ['--pathspec-from-file=-', '--pathspec-file-nul'];
const nul = (list) => list.map((s) => s + '\0').join('');
validate(files, deleted);
const base = parent || git(['mktree'], { input: '' }).stdout.trim();
/** Stages `items` name by name (`git add` looks for patterns in folders, and misses a file whose folder is spelled another way),
 *  then asks the index itself what would be committed: [{ mode, oid, name }], mode 000000 for a deletion. */
function stage() {
  const names = new Set(items.map((i) => i.name)), there = new Set(items.filter((i) => !i.gone).map((i) => i.name));
  // A deletion is named as one. A file that is missing in the snapshot is a fault, not a deletion.
  git(['update-index', '-z', '--index-info'], { input: nul([...names].filter((n) => !there.has(n)).map((n) => `0 ${'0'.repeat(base.length)}\t${n}`)), env: isolated });
  git(['update-index', '--add', '--replace', '-z', '--stdin'], { input: nul([...there]), env: { ...isolated, GIT_WORK_TREE: snapshot } });
  const raw = git(['diff-index', '--cached', '--raw', '--no-abbrev', '--no-renames', '-z', base], { env: isolated }).stdout.split('\0');
  const entries = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode, , oid] = raw[i].split(' ');
    entries.push({ mode, oid, name: raw[i + 1] });
  }
  // A file and a folder can't have the same name, so one that was not selected goes when the other one comes.
  const replaced = (e) => isGone(e) && [...names].some((n) => n.startsWith(e.name + '/') || e.name.startsWith(n + '/'));
  if (entries.some((e) => !names.has(e.name) && !replaced(e))) refuse('Git staged a file that was not selected; nothing committed', 3);
  // A file that is not in the commit must at least be known to the index, as one that matches HEAD after all.
  const seen = new Set(entries.map((e) => e.name));
  const rest = items.filter((i) => !i.gone && !seen.has(i.name));
  if (rest.length) {
    const known = new Set(git(['ls-files', '-z'], { env: isolated }).stdout.split('\0'));
    if (rest.some((i) => !known.has(i.name))) refuse('Git did not stage a selected file; nothing committed', 3);
  }
  return entries;
}
const isGone = (e) => e.mode === '000000';
const scanEntries = (entries) => scanStaged(entries.filter((e) => !isGone(e)).map((e) => e.name), '', isolated);
/** The name on the disk, for a person who looks for the file. */
const onDisk = (name) => items.findLast((i) => i.name === name)?.file ?? name;
let entries = stage();
const findings = scanEntries(entries).map((f) => ({ name: f.file, file: onDisk(f.file), rule: f.rule }));
if (findings.length) {
  const found = new Set(findings.map((f) => f.name));
  const rest = items.filter((i) => !found.has(i.name) && !found.has(i.renamedTo)); // a file that waits keeps its old name in the commit
  const goesOn = LEAVES_OUT && rest.length > 0;
  console.error(`[commit-content] secret scan: ${findings.length} finding(s); ${goesOn ? `${found.size} file(s) left out of this commit` : "nothing committed, this run's staging undone"}:`);
  for (const f of findings) console.error(`  ${f.file}  ${f.rule}`);
  stopped('key', findings.map((f) => f.file));
  console.error('[commit-content] remove the secret from the file (or move the file out of the paths) and run again.');
  if (!goesOn) process.exit(1);
  // Start the private index again from HEAD: what was left out keeps its committed version there and in the workspace index.
  items = rest;
  git(['read-tree', parent || '--empty'], { env: isolated });
  entries = stage();
  if (scanEntries(entries).length) refuse('the rest could not be told apart from what was left out; nothing committed', 1);
}
if (!entries.length) {
  // Only line ends that Git converts, or another spelling of a name: for the job that is no fault, or it would fail at each run.
  if (!LEAVES_OUT) refuse('nothing to commit: the selected files already match HEAD', 3);
  out('nothing to commit: the changed files match HEAD');
  process.off('exit', cleanup);
  cleanup();
  if (findings.length || links.length) process.exit(findings.length ? 1 : 2);
  if (PUSH) publish();
  process.exit(0);
}
const committed = entries.map((e) => e.name);
// Beside the selection, staging can still be in the way: the file whose place a folder took, or another spelling.
{
  const taken = new Set(committed), above = (n) => n.split('/').slice(1).map((_, i, a) => n.split('/').slice(0, a.length - i).join('/'));
  const added = new Set(entries.filter((e) => !isGone(e)).map((e) => e.name)), folders = new Set([...added].flatMap(above));
  const inTheWay = git(['diff', '--cached', '--name-only', '--no-renames', '-z'], { env: reserved }).stdout.split('\0').filter((n) => n && (taken.has(n) || folders.has(n) || above(n).some((p) => added.has(p))));
  if (inTheWay.length) {
    stopped('staged', inTheWay);
    refuse('staged changes are in the way of the selected paths; preserve/reconcile that staging before retrying');
  }
}

// The commit message: subject, the file list (short), trailers.
const dirs = [...new Set(committed.map((f) => f.split('/').slice(0, 3).join('/')))];
const subject = MESSAGE?.trim() || `Content: ${committed.length} file(s) under ${dirs.length <= 2 ? dirs.join(', ') : `${dirs.length} folders`}`;
const shown = committed.slice(0, 30).map((f) => `- ${f}`);
if (committed.length > 30) shown.push(`- ... and ${committed.length - 30} more`);
const trailers = [TASK && `Task: ${TASK}`, SESSION && `Session: ${SESSION}`, 'Committed-by: commit-content'].filter(Boolean);
const msgFile = path.join(scratch, 'message');
fs.writeFileSync(msgFile, `${subject}\n\n${shown.join('\n')}\n\n${trailers.join('\n')}\n`);
const tree = git(['write-tree'], { env: isolated }).stdout.trim();
// Entry by entry, deletions first: a path pattern fails where a folder became a file, or is spelled another way in the index.
git(['update-index', '-z', '--index-info'], { input: nul([...entries.filter(isGone), ...entries.filter((e) => !isGone(e))].map((e) => `${e.mode} ${e.oid}\t${e.name}`)), env: reserved });
validate(files, deleted);
// Build the commit from the scanned tree (a path-limited commit would read the
// worktree again), then move main only if nobody else moved it since `parent`.
// The commit hooks run as `git commit` would run them, but on the scanned tree: index entries a pre-commit hook adds are not committed. Commit signing does not apply.
function hook(name, ...args) {
  if (hookRun) return git(['hook', 'run', '--ignore-missing', name, '--', ...args], { env: isolated, allowFail: true });
  const configured = git(['config', '--get', 'core.hooksPath'], { allowFail: true }).stdout?.trim();
  const dir = path.resolve(WS, configured ? configured.replace(/^~(?=\/)/, os.homedir()) : git(['rev-parse', '--git-path', 'hooks']).stdout.trim());
  const file = path.join(dir, name);
  try { fs.accessSync(file, fs.constants.X_OK); } catch { return { status: 0 }; } // Git skips a missing or non-executable hook
  const r = spawnSync(file, args, { program: 'git', cwd: WS, env: isolated, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, windowsHide: true });
  return { ...r, status: r.status ?? 1, stderr: r.stderr || r.error?.message };
}
for (const [name, ...args] of [['pre-commit'], ['prepare-commit-msg', msgFile, 'message'], ['commit-msg', msgFile]]) {
  const h = hook(name, ...args);
  if (h.status !== 0) {
    stopped('commit-hook');
    refuse(`${name} hook failed:\n${(h.stderr || h.stdout).trim()}`, 3);
  }
}
const made = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', msgFile], { env: isolated, allowFail: true });
if (made.status !== 0) refuse(`git commit-tree failed:\n${(made.stderr || made.stdout).trim()}`, 3);
const sha = made.stdout.trim();
const moved = git(['update-ref', '-m', `commit-content: ${subject}`, 'refs/heads/main', sha, parent], { allowFail: true });
if (moved.status !== 0) refuse(`main moved while committing (or could not be updated); nothing was committed and no changes were lost:\n${(moved.stderr || moved.stdout).trim()}`, 3);
out(`committed ${sha.slice(0, 8)}: ${subject} (${committed.length} file(s))`);
hook('post-commit');
// The ledger row comes before the index update: a crash after this point still leaves a row.
let ledgerError = null;
try { record({ sha, paths: committed, task: TASK ?? null, session: SESSION || null }); } catch (e) { ledgerError = e; }
// An antivirus scanner or indexer can hold .git/index for a moment on Windows.
let indexError = null;
try {
  retrying(() => fs.renameSync(lock, index), { retries: 8 });
  locked = false;
} catch (e) { indexError = e; }
process.off('exit', cleanup);
cleanup();
if (indexError) {
  const reset = git(['reset', '-q', ...fileArgs], { input: nul(committed), allowFail: true, env: { ...GIT_ENV, GIT_LITERAL_PATHSPECS: '1' } });
  const cmd = `git reset -q -- ${committed.slice(0, 20).map((f) => JSON.stringify(f)).join(' ')}${committed.length > 20 ? ' ... (the remaining files too)' : ''}`;
  refuse(`${sha.slice(0, 8)} is committed and recorded, but the index could not be updated (${indexError.code ?? indexError.message}). ` +
    (reset.status === 0 ? 'The index was reset to the new commit for those files.' : `Run this in the workspace to finish: ${cmd}`), 3);
}
if (ledgerError) refuse(`${sha.slice(0, 8)} is committed, but the ledger row could not be written (${ledgerError.message}); nothing published`, 3);
if (findings.length || links.length) {
  out(`${sha.slice(0, 8)} is on local main${PUSH ? '; nothing published' : ''}: this run left something out, see above`);
  process.exit(findings.length ? 1 : 2);
}
if (!PUSH) out(`publication skipped; ${sha.slice(0, 8)} is on local main`);
else publish();
