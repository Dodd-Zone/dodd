#!/usr/bin/env node
// evidence.mjs: machine-checked evidence pack for agent PRs. Dependency-free, Node 18+.
//
// This gates merging unread, so it FAILS CLOSED: anything unknown, missing, malformed or
// unverifiable is a FAIL, never a PASS.
//
// THREAT MODEL. The checker verifies (a) the internal consistency of the pack (strict schema,
// exact argv/test-id coverage, timestamps, one head SHA throughout), (b) that every recorded check
// was run through `evidence.mjs run` on the PR head from a clean tree, and (c) CI from GitHub for
// the verified PR head. It does NOT defend against an author who hand-edits the pack to invent
// runs: local runs are SELF-ATTESTED, there is no cryptographic provenance. A PASS therefore says
// "PASS (local runs self-attested)"; reviewers still spot-check one recorded command.
// A clean tree means git status shows nothing in the repo and its submodules, no assume-unchanged or
// skip-worktree index entries, and no sparse checkout (unsupported: run checks in a full checkout).
//
// Invocation (<path> = the folder holding this file, ops/scripts in core):
//   node <path>/evidence.mjs run -- <executable> [args...]
//   node <path>/evidence.mjs build --tier T1|T2|T3 --criteria <file.json> [--out <file>] [--allow-dirty]
//   node <path>/evidence.mjs check [--pr <number|url>] [--body-file <path>] [--offline] [--allow-no-ci]
//   node <path>/evidence.mjs selftest
//
// run     Runs the command WITHOUT a shell (argument boundaries and the exit code are preserved) and
//         records head, clean-tree state, times and exit code in .evidence/checks.jsonl. Pass the
//         executable and its arguments separately: `run -- node --test tests/a.test.mjs`. The argv
//         array is recorded next to the command string. On Windows .cmd/.bat files are run through
//         cmd.exe; arguments cmd quoting cannot carry safely (a trailing backslash, or any of
//         % " ! ^ and a newline) are refused there (exit 2). Missing executable: exit 127.
// build   Turns the fresh recorded checks (this head, clean tree, after the head commit) plus the
//         criteria file into the pack. Writes .evidence/pack.json (the one pack file name, also what
//         `check` reads by default) and prints the block to paste into the PR body between
//         <!-- evidence --> and <!-- /evidence -->.
// check   Verifies the pack (from --pr's body, --body-file, or .evidence/pack.json). The pack is
//         validated against one strict schema (types, required keys, enums, ISO timestamp strings,
//         no unknown keys) before any rule runs. A PR body or body file must contain exactly one
//         evidence block. Head chain with --pr: pack.head == PR head == pack.ci.sha == the head SHA
//         of every CI run and status == the commit API SHA, otherwise FAIL. CI must be complete and
//         successful (stable non-negative total_count across pages, unique run ids, collected count
//         == total_count), read through gh; gh unavailable = FAIL. --offline and --body-file (which
//         has no PR to anchor to) never verify CI: they print "CI: unverified" and exit 1 unless
//         --allow-no-ci is also given. --pr cannot be combined with --body-file or --offline
//         (exit 2). --allow-no-ci also accepts a head that has no CI at all (repos without CI); it
//         never excuses failing or unreadable CI.
//
// Criteria file (JSON) for build:
//   {
//     "criteria":      [ { "criterion": "<testable statement>", "covered_by": <ref> } ],
//     "failure_paths": [ { "path": "<failure scenario>", "test": <ref> } ],
//     "unverified":    [ "<what was not checked>" ],
//     "platforms":     [ { "os": "win32", "ran": true } ]
//   }
//   <ref> names a recorded passing check, never by substring: a string equal to the whole recorded
//   command, an argv array equal to the recorded argv, or { "check": <index | command string | argv
//   array>, "test": "<id>" } where the optional test id (3+ chars) must equal one whole argument
//   (not the executable) of that check, or whole path segments/file name of one.
//   "criteria" must not be empty. "failure_paths" must not be empty for T1/T2. "unverified" is required
//   (use [] only if nothing is unchecked). "platforms" is optional (defaults to this OS).
//
// Spec: the merge-bar.json of the operating-model mission in the owner's Dodd workspace (outside this repository).
// Rule: evidence older than the head commit's committer time counts as absent.
// GitHub access is read-only (gh api GET). Test hooks: EVIDENCE_NO_GH=1 makes gh unavailable;
// EVIDENCE_GH_JS=<script> runs that node script instead of gh (selftest only).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** On Windows git and gh come from PATH, never from the current folder: as in core-lib's program-paths.mjs. */
const ONLY_PATH = 'NoDefaultCurrentDirectoryInExePath';
if (process.platform === 'win32') process.env[ONLY_PATH] ??= 'dodd';

const SELF = fileURLToPath(import.meta.url);
const OPEN = '<!-- evidence -->';
const CLOSE = '<!-- /evidence -->';
const TIERS = ['T1', 'T2', 'T3'];
const SHA = /^[0-9a-f]{40}$/;
const FUTURE_SLACK_MS = 5 * 60 * 1000;

// ---------- helpers ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

function git(args, cwd, env) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, env: env ? { ...process.env, ...env } : process.env });
  if (r.error || r.status !== 0) return null;
  return r.stdout.replace(/\s+$/, '').replace(/^\n+/, '');
}

function repoRoot(cwd) {
  return git(['rev-parse', '--show-toplevel'], cwd);
}

// true = uncommitted changes, false = clean, null = could not tell (treated as not clean).
// true when git status could miss a change: any assume-unchanged (lowercase tag) or skip-worktree (S) entry,
// or a sparse checkout. Sparse checkouts are not supported: run checks in a full checkout or worktree.
function hiddenEdits(repo) {
  const sparse = git(['config', '--bool', 'core.sparseCheckout'], repo);
  if (sparse === 'true') { process.stderr.write(`evidence: note: ${repo} is a sparse checkout, which cannot be verified clean; use a full checkout\n`); return true; }
  const out = git(['ls-files', '-v', '-z'], repo);
  if (out === null) return null;
  if (out.split('\0').some((e) => /^([a-z]|S) /.test(e))) { process.stderr.write(`evidence: note: ${repo} has assume-unchanged or skip-worktree entries, which hide edits from git status\n`); return true; }
  // A submodule that is not initialized is invisible to git status, but files left in its folder are not.
  const stage = git(['ls-files', '-s', '-z'], repo);
  if (stage === null) return null;
  for (const e of stage.split('\0')) {
    if (!e.startsWith('160000 ')) continue;
    const dir = path.join(repo, e.slice(e.indexOf('\t') + 1));
    let names = [];
    try { names = fs.readdirSync(dir); } catch (err) { if (err.code !== 'ENOENT') return null; }
    if (names.length && !names.includes('.git')) { process.stderr.write(`evidence: note: ${dir} is an uninitialized submodule folder holding files\n`); return true; }
  }
  return false;
}

const EVIDENCE_DATA = /\.(json|jsonl|md)$/i;
function dirty(cwd) {
  const out = git(['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'], cwd);
  if (out === null) return null;
  // Index flags that make git status skip a tracked file, here and in every submodule (own indexes).
  const repos = ['.'];
  const subs = git(['submodule', 'foreach', '--quiet', '--recursive', 'printf "%s\\0" "$displaypath"'], cwd);
  if (subs === null) return null;
  repos.push(...subs.split('\0').filter((x) => x !== ''));
  for (const r of repos) {
    const h = hiddenEdits(path.join(cwd, r));
    if (h !== false) return h;
  }
  // Only untracked checker data under .evidence/ is ignored; staged or tracked changes there count.
  if (out.split('\n').some((l) => l.trim() && !/^\?\? "?\.evidence\/[^"]*\.(json|jsonl|md)"?$/i.test(l))) return true;
  // .evidence/ is usually gitignored, so git status cannot see it: only data files may live there.
  const dir = path.join(cwd, '.evidence');
  let names = [];
  try { names = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => !d.isDirectory()).map((d) => d.name); } catch (e) { if (e.code !== 'ENOENT') return null; }
  return names.some((n) => !EVIDENCE_DATA.test(n));
}

// Read-only GitHub GET. Never throws: { ok, data } or { ok:false, error }.
function ghGet(apiPath, cwd) {
  if (process.env.EVIDENCE_NO_GH) return { ok: false, error: 'gh is disabled (EVIDENCE_NO_GH)' };
  const args = ['api', '-X', 'GET', apiPath];
  // A commit that takes in many changes has an answer of over 1 MB, Node's limit when none is given.
  const opts = { cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 1 << 26 };
  const r = process.env.EVIDENCE_GH_JS
    ? spawnSync(process.execPath, [process.env.EVIDENCE_GH_JS, ...args], opts)
    : spawnSync('gh', args, opts);
  if (r.error?.code === 'ENOBUFS') return { ok: false, error: 'gh wrote more than 64 MB' };
  if (r.error?.code === 'ETIMEDOUT') return { ok: false, error: 'gh did not finish within 30 seconds' };
  if (r.error) return { ok: false, error: `gh could not run (${r.error.code || r.error.message})` };
  if (r.status !== 0) return { ok: false, error: `gh api failed (${(r.stderr || '').trim().split('\n')[0] || `exit ${r.status}`})` };
  try { return { ok: true, data: JSON.parse(r.stdout) }; } catch { return { ok: false, error: 'gh returned invalid JSON' }; }
}

function parseArgs(argv, bools = []) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (bools.includes(k)) o[k] = true;
      else { o[k] = argv[++i]; if (o[k] === undefined || o[k] === '') die(`missing value for --${k}`, 2); }
    } else o._.push(a);
  }
  return o;
}

function die(msg, code = 1) {
  process.stderr.write(`evidence: ${msg}\n`);
  process.exit(code);
}

function quoteArg(a) {
  return /[^\w@%+=:,./\\-]/.test(a) || a === '' ? `"${a.replace(/"/g, '\\"')}"` : a;
}

function readJson(file, what) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { die(`cannot read ${what} ${file}: ${e.message}`, 2); }
}

// Commit time of a SHA: local git first, else the GitHub commit API. The API must answer for the
// same SHA. Returns { ms } or { ms: null, error }.
function commitTime(sha, cwd, ghBase) {
  const t = git(['show', '-s', '--format=%ct', sha], cwd);
  if (t && /^\d+$/.test(t)) return { ms: Number(t) * 1000 };
  if (!ghBase) return { ms: null };
  const c = ghGet(`${ghBase}/commits/${sha}`, cwd);
  if (!c.ok) return { ms: null, error: `commit ${sha.slice(0, 12)}: ${c.error}` };
  const d = c.data;
  if (!isObj(d) || typeof d.sha !== 'string') return { ms: null, error: `commit API response for ${sha.slice(0, 12)} is malformed` };
  if (d.sha.toLowerCase() !== sha) return { ms: null, mismatch: true, error: `commit API answered for ${d.sha.slice(0, 12)}, not ${sha.slice(0, 12)}` };
  const date = d.commit && d.commit.committer && d.commit.committer.date;
  const ms = typeof date === 'string' ? Date.parse(date) : NaN;
  return Number.isNaN(ms) ? { ms: null, error: `commit API for ${sha.slice(0, 12)} has no committer date` } : { ms };
}

// ---------- check references ----------
//
// A reference (criteria covered_by, failure path test) names recorded checks without substring
// matching. Forms: a string equal to a whole recorded command; an argv array equal to a recorded
// argv; or { check: <index | command string | argv array>, test?: <id> } where the test id equals
// one whole argument after the executable, or whole path segments of one.

const sameArgv = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
const strArray = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string');
const segs = (s) => s.replace(/\\/g, '/').split('/').filter((x) => x !== '' && x !== '.');

function hasTestId(argv, test) {
  if (!isStr(test) || test.trim().length < 3 || !strArray(argv)) return false;
  const want = segs(test);
  if (!want.length || want.includes('..')) return false;
  return argv.slice(1).some((arg) => {
    if (arg === test) return true;
    const have = segs(arg);
    for (let i = 0; i + want.length <= have.length; i++) {
      if (want.every((w, j) => have[i + j] === w)) return true;
    }
    return false;
  });
}

// Returns the recorded checks a reference selects (possibly none). Never throws.
function matchRef(ref, checks) {
  let sel;
  let test = null;
  if (typeof ref === 'string' || Array.isArray(ref)) sel = ref;
  else if (isObj(ref)) { sel = ref.check; if (ref.test !== undefined) test = ref.test; } else return [];
  let found;
  if (Number.isInteger(sel)) found = sel >= 0 && sel < checks.length ? [checks[sel]] : [];
  else if (typeof sel === 'string') found = isStr(sel) ? checks.filter((c) => isObj(c) && c.command === sel) : [];
  else if (strArray(sel)) found = checks.filter((c) => isObj(c) && sameArgv(c.argv, sel));
  else return [];
  if (test !== null) found = found.filter((c) => hasTestId(c.argv, test));
  return found;
}

// CI on a commit, fail closed. Returns
//   { status: 'success', runs, url } | { status: 'none' } | { status: 'unavailable'|'fail', reason }.
function ciOnHead(sha, cwd, ghBase) {
  const fail = (reason) => ({ status: 'fail', reason });
  const unavailable = (reason) => ({ status: 'unavailable', reason });
  let total = null;
  let fetched = 0;
  let successes = 0;
  let url = null;
  let complete = false;
  const seen = new Set();
  const cancelled = []; // failures unless a newer run of the same check succeeded
  const succeeded = []; // { key, id, suite } of the successful runs a cancelled one may be excused by
  for (let page = 1; page <= 20; page++) {
    const r = ghGet(`${ghBase}/commits/${sha}/check-runs?per_page=100&page=${page}`, cwd);
    if (!r.ok) return unavailable(`check-runs: ${r.error}`);
    const d = r.data;
    if (!isObj(d) || !Number.isInteger(d.total_count) || d.total_count < 0 || !Array.isArray(d.check_runs)) return fail('check-runs response is malformed');
    if (total === null) total = d.total_count;
    else if (d.total_count !== total) return fail(`check-runs total_count changed between pages (${total}, then ${d.total_count})`);
    for (const run of d.check_runs) {
      if (!isObj(run)) return fail('check-runs response has a malformed run');
      if (!Number.isInteger(run.id)) return fail('a check run has no integer id');
      if (seen.has(run.id)) return fail(`check run id ${run.id} appears more than once`);
      seen.add(run.id);
      if (typeof run.name !== 'string' || typeof run.head_sha !== 'string') return fail(`check run ${run.id} has a non-string name or head_sha`);
      const name = run.name || String(run.id);
      if (run.head_sha.toLowerCase() !== sha) return fail(`check run "${name}" belongs to ${run.head_sha.slice(0, 12) || 'no SHA'}, not the head`);
      if (run.status !== 'completed') return fail(`check run "${name}" is ${JSON.stringify(run.status)}, not completed`);
      // A check is one name from one app. Run ids grow, but a re-run of an older workflow run gets a new id
      // too and still checks what that run was started for: it keeps the older check suite.
      const key = isObj(run.app) && Number.isInteger(run.app.id) && run.name ? `${run.app.id} ${run.name}` : null;
      const suite = isObj(run.check_suite) && Number.isInteger(run.check_suite.id) ? run.check_suite.id : null;
      if (run.conclusion === 'success') {
        successes++;
        if (key) succeeded.push({ key, id: run.id, suite });
      } else if (run.conclusion === 'cancelled') cancelled.push({ key, id: run.id, suite, name });
      else if (run.conclusion !== 'neutral' && run.conclusion !== 'skipped') return fail(`check run "${name}" concluded ${JSON.stringify(run.conclusion)}`);
      if (!url && typeof run.html_url === 'string') url = run.html_url;
    }
    fetched += d.check_runs.length;
    if (fetched > total) return fail(`check-runs returned more runs (${fetched}) than total_count (${total})`);
    if (fetched === total) { complete = true; break; }
    if (!d.check_runs.length) break;
  }
  if (!complete) return fail(`check-runs truncated (${fetched} of ${total} fetched)`);
  // A cancelled run blocks unless the same check ran again later on this commit and succeeded: editing
  // a PR's text, for example, cancels the check in progress and starts a new one. A re-run of an older run is not later.
  for (const c of cancelled) {
    if (!(c.key && c.suite !== null && succeeded.some((s) => s.key === c.key && s.id > c.id && s.suite >= c.suite))) return fail(`check run "${c.name}" concluded "cancelled" and no newer run of it succeeded`);
  }

  const s = ghGet(`${ghBase}/commits/${sha}/status?per_page=100&page=1`, cwd);
  if (!s.ok) return unavailable(`status: ${s.error}`);
  const sd = s.data;
  // GitHub pages the statuses list; collect every page before comparing it with total_count.
  if (isObj(sd) && Number.isInteger(sd.total_count) && Array.isArray(sd.statuses) && sd.statuses.length < sd.total_count) {
    const all = [...sd.statuses];
    for (let page = 2; page <= 20 && all.length < sd.total_count; page++) {
      const n = ghGet(`${ghBase}/commits/${sha}/status?per_page=100&page=${page}`, cwd);
      if (!n.ok) return unavailable(`status page ${page}: ${n.error}`);
      if (!isObj(n.data) || n.data.total_count !== sd.total_count || !Array.isArray(n.data.statuses)) return fail('status pages disagree or are malformed');
      if (typeof n.data.sha !== 'string' || n.data.sha.toLowerCase() !== sha) return fail('a commit status page belongs to another SHA');
      if (n.data.state !== sd.state) return fail(`combined commit status changed between pages (${JSON.stringify(sd.state)}, then ${JSON.stringify(n.data.state)})`);
      if (!n.data.statuses.length) break;
      all.push(...n.data.statuses);
    }
    sd.statuses = all;
  }
  if (!isObj(sd) || !Number.isInteger(sd.total_count) || sd.total_count < 0 || typeof sd.sha !== 'string') return fail('status response is malformed');
  if (sd.sha.toLowerCase() !== sha) return fail(`commit status belongs to ${sd.sha.slice(0, 12)}, not the head`);
  // The count must be what the statuses list shows (one page holds up to 100), and every status must be green.
  if (!Array.isArray(sd.statuses) || sd.statuses.length !== sd.total_count) return fail(`commit status lists ${Array.isArray(sd.statuses) ? sd.statuses.length : 'no'} statuses but total_count is ${sd.total_count}`);
  if (typeof sd.state !== 'string') return fail('status response has no state');
  if (sd.total_count === 0 && sd.state !== 'pending' && sd.state !== 'success') return fail(`combined commit status is ${JSON.stringify(sd.state)} with no statuses`);
  for (const st of sd.statuses) {
    if (!isObj(st) || typeof st.state !== 'string' || typeof st.context !== 'string') return fail('commit status has a malformed entry');
    if (st.state !== 'success') return fail(`commit status "${st.context}" is ${JSON.stringify(st.state)}`);
  }
  if (sd.total_count > 0) {
    if (sd.state !== 'success') return fail(`combined commit status is ${JSON.stringify(sd.state)}`);
    successes++;
  }
  if (total === 0 && sd.total_count === 0) return { status: 'none' };
  if (successes === 0) return fail('no successful CI run (only skipped or neutral)');
  return { status: 'success', runs: fetched + sd.total_count, url };
}

// A PR body or body file must hold exactly one evidence block; the raw pack file has none.
function extractPack(text, markers) {
  let body = text;
  if (markers) {
    const opens = text.split(OPEN).length - 1;
    const closes = text.split(CLOSE).length - 1;
    if (opens !== 1 || closes !== 1) throw new Error(`expected exactly one evidence block, found ${opens} opening and ${closes} closing marker(s)`);
    const a = text.indexOf(OPEN);
    const b = text.indexOf(CLOSE);
    if (b < a) throw new Error('evidence markers are in the wrong order');
    body = text.slice(a + OPEN.length, b);
  }
  body = body.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  return JSON.parse(body);
}

// Strict schema for the whole pack, run before any rule. Returns [[tag, message], ...].
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const isIso = (v) => typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(v));
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function packShape(p) {
  if (!isObj(p)) return [['BAD_PACK', 'evidence block is not a JSON object']];
  const errs = [];
  const bad = (m) => errs.push(['BAD_PACK', m]);
  // exact key set: every required key present, nothing unknown
  const keys = (o, req, opt, where) => {
    for (const k of req) if (!has(o, k)) bad(`${where} is missing required key "${k}"`);
    for (const k of Object.keys(o)) if (!req.includes(k) && !opt.includes(k)) bad(`${where} has unknown key "${k}"`);
  };
  const refOk = (ref) => typeof ref === 'string' || strArray(ref)
    || (isObj(ref) && Object.keys(ref).every((k) => k === 'check' || k === 'test') && has(ref, 'check')
      && (Number.isInteger(ref.check) || typeof ref.check === 'string' || strArray(ref.check))
      && (ref.test === undefined || typeof ref.test === 'string'));

  keys(p, ['schema', 'head', 'tier', 'built_at', 'criteria', 'checks', 'failure_paths', 'ci', 'platforms'], ['unverified'], 'pack');
  if (p.schema !== 1) bad(`"schema" must be 1 (got ${JSON.stringify(p.schema)})`);
  if (typeof p.head !== 'string') bad('"head" must be a string');
  if (typeof p.tier !== 'string') bad('"tier" must be a string');
  else if (!TIERS.includes(p.tier)) errs.push(['BAD_TIER', `tier must be T1, T2 or T3 (got ${JSON.stringify(p.tier)})`]);
  if (!isIso(p.built_at)) bad('"built_at" must be an ISO 8601 timestamp string');

  const list = (name, fn) => {
    if (!Array.isArray(p[name])) { bad(`"${name}" must be an array`); return; }
    p[name].forEach((it, i) => {
      if (!isObj(it)) bad(`${name}[${i}] must be an object`);
      else fn(it, `${name}[${i}]`);
    });
  };
  list('criteria', (c, w) => {
    keys(c, ['criterion', 'result'], ['covered_by'], w);
    if (typeof c.criterion !== 'string') bad(`${w}.criterion must be a string`);
    if (!['pass', 'fail', 'unreported'].includes(c.result)) bad(`${w}.result must be "pass", "fail" or "unreported" (got ${JSON.stringify(c.result)})`);
    if (c.covered_by !== undefined && c.covered_by !== null && !refOk(c.covered_by)) bad(`${w}.covered_by is not a valid check reference`);
  });
  list('checks', (c, w) => {
    keys(c, ['command', 'argv', 'cwd', 'exit_code', 'started_at', 'ended_at', 'after_last_edit', 'head', 'clean'], [], w);
    if (typeof c.cwd !== 'string' || c.cwd === '' || /^(\/|[A-Za-z]:)|(^|\/)\.\.(\/|$)|\\/.test(c.cwd)) bad(`${w}.cwd must be a repository-relative folder ("." for the root)`);
    if (typeof c.command !== 'string') bad(`${w}.command must be a string`);
    if (!strArray(c.argv)) bad(`${w}.argv must be a non-empty array of strings`);
    else if (typeof c.command === 'string' && c.argv.map(quoteArg).join(' ') !== c.command) bad(`${w}.command does not match ${w}.argv`);
    if (!Number.isInteger(c.exit_code)) bad(`${w}.exit_code must be an integer`);
    if (!isIso(c.started_at)) bad(`${w}.started_at must be an ISO 8601 timestamp string`);
    if (!isIso(c.ended_at)) bad(`${w}.ended_at must be an ISO 8601 timestamp string`);
    if (typeof c.after_last_edit !== 'boolean') bad(`${w}.after_last_edit must be a boolean`);
    if (typeof c.head !== 'string') bad(`${w}.head must be a string`);
    if (typeof c.clean !== 'boolean') bad(`${w}.clean must be a boolean`);
  });
  list('failure_paths', (f, w) => {
    keys(f, ['path'], ['test'], w);
    if (typeof f.path !== 'string') bad(`${w}.path must be a string`);
    if (f.test !== undefined && f.test !== null && !refOk(f.test)) bad(`${w}.test is not a valid check reference`);
  });
  list('platforms', (x, w) => {
    keys(x, ['os', 'ran'], [], w);
    if (typeof x.os !== 'string') bad(`${w}.os must be a string`);
    if (typeof x.ran !== 'boolean') bad(`${w}.ran must be a boolean`);
  });
  if (!has(p, 'unverified')) errs.push(['MISSING_UNVERIFIED', 'pack has no "unverified" array (state what was not checked, or [] if nothing)']);
  else if (!Array.isArray(p.unverified) || !p.unverified.every((x) => typeof x === 'string')) bad('"unverified" must be an array of strings');
  if (has(p, 'ci')) {
    if (!isObj(p.ci)) bad('"ci" must be an object');
    else {
      const ci = p.ci;
      keys(ci, ['conclusion', 'sha'], ['runs', 'url', 'reason'], 'ci');
      if (!['success', 'none', 'failure', 'unverified'].includes(ci.conclusion)) bad(`ci.conclusion must be success, none, failure or unverified (got ${JSON.stringify(ci.conclusion)})`);
      if (typeof ci.sha !== 'string') bad('ci.sha must be a string');
      if (ci.runs !== undefined && !(Number.isInteger(ci.runs) && ci.runs >= 0)) bad('ci.runs must be a non-negative integer');
      if (ci.url !== undefined && ci.url !== null && typeof ci.url !== 'string') bad('ci.url must be a string or null');
      if (ci.reason !== undefined && typeof ci.reason !== 'string') bad('ci.reason must be a string');
    }
  }
  return errs;
}

// ---------- run ----------

// Windows: find the real file for a command name (PATH x PATHEXT). POSIX: spawn does the lookup.
function resolveExe(name, cwd) {
  if (process.platform !== 'win32') return name;
  const exts = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const hasDir = /[\\/]/.test(name);
  const dirs = hasDir ? [path.dirname(path.resolve(cwd, name))] : (process.env.PATH || '').split(';').filter(Boolean);
  const base = hasDir ? path.basename(name) : name;
  const hasExt = exts.some((e) => base.toLowerCase().endsWith(e.toLowerCase()));
  for (const d of dirs) {
    const candidates = hasExt ? [base] : exts.map((e) => base + e);
    for (const c of candidates) {
      const f = path.join(d, c);
      try { if (fs.statSync(f).isFile()) return f; } catch { /* keep looking */ }
    }
  }
  return null;
}

function cmdRun(argv) {
  const i = argv.indexOf('--');
  const cmd = i >= 0 ? argv.slice(i + 1) : argv;
  if (!cmd.length) die('usage: evidence.mjs run -- <executable> [args...]', 2);
  const cwd = process.cwd();
  const root = repoRoot(cwd) || cwd;
  const head = git(['rev-parse', 'HEAD'], root);
  const isDirty = head ? dirty(root) : null; // null = unknown, never reported as clean
  const command = cmd.map(quoteArg).join(' ');

  const exe = resolveExe(cmd[0], cwd);
  const args = cmd.slice(1);
  const viaCmd = !!exe && process.platform === 'win32' && /\.(cmd|bat)$/i.test(exe);
  if (viaCmd) {
    // cmd's double-quote wrapping cannot carry these: a trailing backslash escapes the closing
    // quote and merges this argument with the next; % ! ^ " and newlines are interpreted by cmd.
    for (const a of [exe, ...args]) {
      if (/[%"!^\r\n]|\\$/.test(a)) die(`argument ${JSON.stringify(a)} cannot be passed safely through cmd.exe to ${path.basename(exe)}; run a real executable instead`, 2);
    }
  }

  const started = new Date();
  let exit;
  if (!exe) {
    process.stderr.write(`evidence: command not found: ${cmd[0]}\n`);
    exit = 127;
  } else {
    // The recorded command finds its own programs as it does without this script.
    const env = { ...process.env };
    if (env[ONLY_PATH] === 'dodd') delete env[ONLY_PATH];
    const r = viaCmd
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[exe, ...args].map((a) => `"${a}"`).join(' ')}"`], { cwd, env, stdio: 'inherit', windowsVerbatimArguments: true })
      : spawnSync(exe, args, { cwd, env, stdio: 'inherit', shell: false });
    if (r.error) {
      process.stderr.write(`evidence: cannot run ${cmd[0]}: ${r.error.message}\n`);
      exit = r.error.code === 'ENOENT' ? 127 : 126;
    } else exit = typeof r.status === 'number' ? r.status : 1;
  }
  const ended = new Date();
  // The tree must be clean and on the same head after the command too: a check that edits tracked
  // files (or moves HEAD) tested something other than the head.
  const headAfter = head ? git(['rev-parse', 'HEAD'], root) : null;
  const dirtyAfter = head ? dirty(root) : null;
  const dirtyAny = isDirty === null || dirtyAfter === null ? null : (isDirty || dirtyAfter);
  const dir = path.join(root, '.evidence');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { die(`cannot record the check: ${dir} is not a folder (${e.code || e.message})`, 2); }
  const rec = {
    command, argv: cmd, cwd: path.relative(root, cwd).split(path.sep).join('/') || '.', exit_code: exit, started_at: started.toISOString(), ended_at: ended.toISOString(), head,
    dirty: dirtyAny, clean: !!head && headAfter === head && dirtyAny === false,
  };
  if (head && !rec.clean) process.stderr.write('evidence: note: the tree was dirty or HEAD moved during this check; it is recorded as not clean\n');
  fs.appendFileSync(path.join(dir, 'checks.jsonl'), JSON.stringify(rec) + '\n');
  if (head && git(['check-ignore', '-q', '.evidence'], root) === null) {
    process.stderr.write('evidence: note: .evidence/ is not gitignored here; add it to .gitignore\n');
  }
  process.exit(exit);
}

// ---------- build ----------

function cmdBuild(argv) {
  const a = parseArgs(argv, ['allow-dirty']);
  if (!TIERS.includes(a.tier)) die('--tier must be T1, T2 or T3', 2);
  if (!a.criteria) die('--criteria <file.json> is required', 2);
  const cwd = process.cwd();
  const root = repoRoot(cwd);
  if (!root) die('not inside a git repository', 2);
  const head = git(['rev-parse', 'HEAD'], root);
  if (!head) die('cannot resolve HEAD', 2);
  const isDirty = dirty(root);
  if (isDirty === null) die('cannot determine whether the working tree is clean (git status failed)', 1);
  if (isDirty && !a['allow-dirty']) {
    die('working tree has uncommitted changes; commit, rerun the checks on the new head, then build (or pass --allow-dirty)', 1);
  }
  const spec = readJson(path.resolve(cwd, a.criteria), 'criteria file');
  if (!isObj(spec) || !Array.isArray(spec.criteria)) die('criteria file must be an object with a "criteria" array', 2);
  if (!spec.criteria.length) die('criteria file: "criteria" must not be empty', 2);
  if (!spec.criteria.every((c) => isObj(c) && isStr(c.criterion))) die('criteria file: every criteria entry needs a non-empty "criterion"', 2);
  if (!Array.isArray(spec.unverified)) die('criteria file must have an "unverified" array (use [] only if truly nothing is unchecked)', 2);

  const commitMs = commitTime(head, root, null).ms;
  const file = path.join(root, '.evidence', 'checks.jsonl');
  const records = fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    : [];
  const fresh = records.filter((r) => r.head === head && r.clean === true && strArray(r.argv) && typeof r.cwd === 'string' && commitMs !== null && Date.parse(r.started_at) >= commitMs);
  const dropped = records.length - fresh.length;
  const latest = new Map();
  for (const r of fresh) latest.set(`${r.cwd}\u0000${r.command}`, r); // a later run of the same command in the same folder supersedes earlier ones
  const checks = [...latest.values()].map((r) => ({
    command: r.command, argv: r.argv, cwd: r.cwd, exit_code: r.exit_code, started_at: r.started_at, ended_at: r.ended_at, after_last_edit: true, head: r.head, clean: true,
  }));
  if (dropped) process.stderr.write(`evidence: ${dropped} recorded check run(s) dropped (other head, dirty or unknown tree, or started before the head commit)\n`);
  if (!checks.length) process.stderr.write('evidence: warning: no fresh checks on this head; run `evidence.mjs run -- <cmd>` after the last commit\n');

  const criteria = spec.criteria.map((c) => {
    const matched = c.covered_by ? matchRef(c.covered_by, checks) : [];
    const result = matched.length ? (matched.every((k) => k.exit_code === 0) ? 'pass' : 'fail') : 'unreported';
    return { criterion: c.criterion, covered_by: c.covered_by || null, result };
  });

  // Informational only: `check` always re-reads CI itself.
  let ci = { conclusion: 'unverified', sha: head };
  if (git(['remote'], root)) {
    const info = ciOnHead(head, root, 'repos/{owner}/{repo}');
    if (info.status === 'success') ci = { conclusion: 'success', runs: info.runs, url: info.url, sha: head };
    else if (info.status === 'none') ci = { conclusion: 'none', sha: head };
    else if (info.status === 'fail') ci = { conclusion: 'failure', reason: info.reason, sha: head };
    else ci = { conclusion: 'unverified', reason: info.reason, sha: head };
  }
  const pack = {
    schema: 1,
    head,
    tier: a.tier,
    built_at: new Date().toISOString(),
    criteria,
    checks,
    failure_paths: Array.isArray(spec.failure_paths) ? spec.failure_paths : [],
    ci,
    unverified: spec.unverified,
    platforms: Array.isArray(spec.platforms) ? spec.platforms : [{ os: process.platform, ran: true }],
  };
  const shape = packShape(pack);
  if (shape.length) die(`the pack would not pass the schema:\n  ${shape.map(([, m]) => m).join('\n  ')}`, 2);
  const text = JSON.stringify(pack, null, 2);
  const out = path.resolve(cwd, a.out || path.join(root, '.evidence', 'pack.json'));
  try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, text + '\n'); } catch (e) { die(`cannot write the pack to ${out}: ${e.code || e.message}`, 2); }
  process.stdout.write(`${OPEN}\n\`\`\`json\n${text}\n\`\`\`\n${CLOSE}\n`);
}

// ---------- check ----------

function cmdCheck(argv) {
  const a = parseArgs(argv, ['offline', 'allow-no-ci']);
  const offline = !!a.offline;
  const allowNoCi = !!a['allow-no-ci'];
  if (offline && a.pr) die('--offline cannot be combined with --pr (the PR is read through gh)', 2);
  if (a['body-file'] && a.pr) die('--body-file cannot be combined with --pr (the PR body is read through gh; a body file would override a missing or different PR pack)', 2);
  const cwd = process.cwd();
  const root = repoRoot(cwd) || cwd;
  const fails = [];
  const notes = [];
  const fail = (tag, msg) => fails.push(`FAIL ${tag}: ${msg}`);

  let ghBase = 'repos/{owner}/{repo}';
  let prHead = null;
  let prBody = null;
  if (a.pr) {
    const m = String(a.pr).match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
    const num = m ? m[3] : String(a.pr).replace(/^#/, '');
    if (!/^\d+$/.test(num)) die('--pr must be a number or a GitHub pull request URL', 2);
    if (m) ghBase = `repos/${m[1]}/${m[2]}`;
    const r = ghGet(`${ghBase}/pulls/${num}`, root);
    const sha = r.ok && isObj(r.data) && isObj(r.data.head) && typeof r.data.head.sha === 'string' ? r.data.head.sha.toLowerCase() : '';
    if (!SHA.test(sha)) fail('PR_UNREADABLE', `cannot read PR ${a.pr} through gh${r.ok ? '' : ` (${r.error})`}`);
    else { prHead = sha; prBody = typeof r.data.body === 'string' ? r.data.body : ''; }
  }

  let text = null;
  let markers = true;
  if (a['body-file']) {
    try { text = fs.readFileSync(path.resolve(cwd, a['body-file']), 'utf8'); } catch (e) { die(`cannot read body file: ${e.message}`, 2); }
  } else if (prBody !== null) text = prBody;
  else if (!a.pr) {
    const f = path.join(root, '.evidence', 'pack.json');
    if (fs.existsSync(f)) { text = fs.readFileSync(f, 'utf8'); markers = false; }
  }

  let pack = null;
  if (text === null) fail('NO_PACK', 'no evidence pack found (PR body block, --body-file or .evidence/pack.json)');
  else {
    let parsed;
    let ok = false;
    try { parsed = extractPack(text, markers); ok = true; } catch (e) { fail('NO_PACK', `evidence block is missing or not valid JSON (${e.message})`); }
    if (ok) {
      const shape = packShape(parsed);
      if (shape.length) for (const [tag, msg] of shape) fail(tag, msg);
      else pack = parsed;
    }
  }

  let ciLabel = 'not checked';
  if (pack) {
    const expectHead = a.pr ? prHead : git(['rev-parse', 'HEAD'], root);
    const ph = pack.head.toLowerCase();
    if (!SHA.test(ph)) fail('HEAD_MISMATCH', `pack head "${pack.head}" is not a full 40-character SHA`);
    else if (expectHead && ph !== expectHead.toLowerCase()) fail('HEAD_MISMATCH', `pack head ${ph.slice(0, 12)} != ${a.pr ? 'PR' : 'local'} head ${expectHead.slice(0, 12)}`);
    else if (!expectHead) fail('HEAD_MISMATCH', a.pr ? 'cannot resolve the PR head' : 'cannot resolve the local head');

    // head chain: pack.head == PR head (or local head) == pack.ci.sha == CI run SHAs == commit API SHA
    if (pack.ci.sha.toLowerCase() !== ph) fail('HEAD_MISMATCH', `pack.ci.sha ${pack.ci.sha.slice(0, 12)} != pack head ${ph.slice(0, 12)}`);

    // checks
    const checks = pack.checks;
    if (!checks.length) fail('NO_CHECKS', 'pack has no checks');
    const ct = SHA.test(ph) ? commitTime(ph, root, offline ? null : ghBase) : { ms: null };
    const commitMs = ct.ms;
    if (ct.mismatch) fail('HEAD_MISMATCH', ct.error);
    else if (commitMs === null && checks.length) fail('STALE_CHECK', `cannot determine the head commit time, so no check can be shown to come after it${ct.error ? ` (${ct.error})` : ''}`);
    const latestOk = Date.now() + FUTURE_SLACK_MS;
    for (const c of checks) {
      if (!isStr(c.command)) { fail('NO_CHECKS', 'a check has no command'); continue; }
      const label = `check "${c.command}"`;
      const t0 = Date.parse(c.started_at);
      const t1 = Date.parse(c.ended_at);
      if (c.exit_code !== 0) fail('CHECK_FAILED', `${label} exited ${c.exit_code}`);
      if (c.head.toLowerCase() !== ph) fail('STALE_CHECK', `${label} ran on ${c.head.slice(0, 12) || 'no recorded head'}, not the pack head`);
      if (c.clean !== true) fail('DIRTY_CHECK', `${label} was not run on a verified-clean tree (clean=${JSON.stringify(c.clean)})`);
      if (c.after_last_edit !== true) fail('STALE_CHECK', `${label} is marked as not after the last edit`);
      if (t0 > t1) fail('BAD_TIMESTAMP', `${label} started after it ended`);
      if (t1 > latestOk || t0 > latestOk) fail('BAD_TIMESTAMP', `${label} has a timestamp in the future`);
      if (commitMs !== null && t0 < commitMs) fail('STALE_CHECK', `${label} started ${c.started_at}, before the head commit (${new Date(commitMs).toISOString()})`);
    }
    const passing = checks.filter((c) => c.exit_code === 0);
    const recorded = (ref) => matchRef(ref, checks).some((c) => passing.includes(c));

    // criteria
    if (!pack.criteria.length) fail('NO_CRITERIA', 'pack lists no criteria');
    for (const c of pack.criteria) {
      const name = isStr(c.criterion) ? c.criterion : '(unnamed)';
      if (!isStr(c.criterion)) fail('UNCOVERED_CRITERION', 'a criterion has no text');
      if (c.covered_by === undefined || c.covered_by === null) fail('UNCOVERED_CRITERION', `criterion "${name}" has no covered_by`);
      else if (!recorded(c.covered_by)) fail('UNCOVERED_CRITERION', `criterion "${name}" is covered_by ${JSON.stringify(c.covered_by)}, which is not exactly one recorded passing check (exact command, argv or {check, test})`);
      if (c.result !== 'pass') fail('CRITERION_FAILED', `criterion "${name}" result is ${JSON.stringify(c.result)}, not "pass"`);
    }

    // failure paths
    if (pack.tier === 'T1' || pack.tier === 'T2') {
      if (!pack.failure_paths.length) fail('NO_FAILURE_PATHS', `${pack.tier} requires failure_paths`);
    }
    for (const p of pack.failure_paths) {
      if (!isStr(p.path) || p.test === undefined || p.test === null) fail('NO_FAILURE_PATHS', 'a failure_paths entry needs both path and test');
      else if (!recorded(p.test)) fail('NO_FAILURE_PATHS', `failure path "${p.path}" names test ${JSON.stringify(p.test)}, which is not exactly one recorded passing check`);
    }

    // CI
    // pack.ci.conclusion is what CI looked like at build time (often still running); live CI decides.
    if (offline || a['body-file']) {
      if (pack.ci.conclusion === 'failure') fail('CI_NOT_SUCCESS', 'pack records CI "failure" and live CI is not checked');
      const why = offline ? '--offline' : '--body-file without --pr, so there is no PR head to anchor CI to';
      if (allowNoCi) ciLabel = `unverified (${offline ? '--offline' : '--body-file'} --allow-no-ci)`;
      else { ciLabel = 'unverified'; fail('CI_UNVERIFIED', `CI: unverified (${why}); CI was not checked. Pass --allow-no-ci only for a repo without CI`); }
    } else if (!SHA.test(ph)) {
      ciLabel = 'unverified';
      fail('CI_UNVERIFIED', 'CI cannot be checked without a valid pack head');
    } else {
      const live = ciOnHead(ph, root, ghBase);
      if (live.status === 'success') ciLabel = `verified (${live.runs} run/status item(s))`;
      else if (live.status === 'none') {
        if (allowNoCi) ciLabel = 'none (--allow-no-ci)';
        else { ciLabel = 'none'; fail('CI_NONE', 'the head has no CI runs or statuses; pass --allow-no-ci only for a repo without CI'); }
      } else if (live.status === 'unavailable') { ciLabel = 'unverified'; fail('CI_UNAVAILABLE', `CI could not be read through gh: ${live.reason}`); }
      else { ciLabel = 'not successful'; fail('CI_NOT_SUCCESS', `CI on head: ${live.reason}`); }
    }
  }
  if (!pack && !fails.length) fail('NO_PACK', 'no valid evidence pack');

  for (const l of fails) process.stdout.write(l + '\n');
  for (const n of notes) process.stdout.write(`note: ${n}\n`);
  if (fails.length) { process.stdout.write(`evidence check: FAIL (${fails.length} rule(s))${pack ? ` CI: ${ciLabel}` : ''}\n`); process.exit(1); }
  process.stdout.write(`evidence check: PASS (local runs self-attested; head ${pack.head.slice(0, 12)}, tier ${pack.tier}, CI: ${ciLabel})\n`);
  process.exit(0);
}

// ---------- main ----------

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'run': cmdRun(rest); break;
  case 'build': cmdBuild(rest); break;
  case 'check': cmdCheck(rest); break;
  case 'selftest': process.exit(spawnSync(process.execPath, [path.join(path.dirname(SELF), 'evidence.selftest.mjs')], { stdio: 'inherit' }).status ?? 1); // not an import: production code must not import a test file
  default:
    process.stderr.write('usage: node <path>/evidence.mjs run -- <executable> [args...] | build --tier T1|T2|T3 --criteria <file> | check [--pr N|URL] [--body-file F] [--offline] [--allow-no-ci] | selftest\n');
    process.exit(2);
}
