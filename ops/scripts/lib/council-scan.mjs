// The content check of the council step (docs/shipping.md, "Content check before a PASS"): the content of a pull request's exact head,
// read as plain data (lib/pr-objects.mjs), against the private word list of this machine. The result is one small file per pull request in
// the workspace, which council-status.mjs needs clean for a PASS; other local tools may read it, so its format is a contract (the docs page).
//   - The scanner is this checkout's and the allowlist is the one at the pull request's base commit, never the head's.
//   - Whatever is not known for certain is "not-checked", and that is no approval.
//   - No result, message or error holds a listed word, its length or the text it was found in: a finding is a rule, a file and a line, and
//     every reason is one of the fixed texts below.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomic } from '../../../packages/core-lib/src/scheduler-lease.mjs';
import { REPO_RE, SHA_RE, ghApi } from './council.mjs';
import { BINARY, allowEntry, parseAllowlist, parseDenylist, scanText } from './leak-rules.mjs';
import { NotChecked, changedEntries, commitsOf, entryAt, fetchPull, readObjects } from './pr-objects.mjs';
import { createScratch } from './scratch.mjs';
import { resolveWorkspace } from './workspace.mjs';

const CORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ALLOW_FILE = '.leak-scan-allow.json';
const RULE = 'denylist';
/** The scanner that made a result. Raise the first number when a change here can find more: an older result is then made again. */
export const SCANNER = `council-scan/1 core/${JSON.parse(fs.readFileSync(path.join(CORE_ROOT, 'package.json'), 'utf8')).version}`;
/** Over any of these the result is "not-checked". `findings` only caps the list. */
export const LIMITS = { files: 5000, commits: 5000, fileBytes: 10 << 20, totalBytes: 100 << 20, runMs: 120_000, findings: 100 };

const SET_LIST = 'set LEAK_SCAN_DENYLIST_FILE to the path of the private word list (a text file outside every repository, one word per line)';
const SET_MIN = 'set LEAK_SCAN_DENYLIST_MIN_TERMS to the number of words the list has, so that a shortened list is noticed';
/** Every reason of "not-checked", in fixed words. The ones in SETUP are about this machine, not about the pull request. */
export const REASONS = {
  'no-workspace': 'no workspace is configured for the result: set DODD_HOME to the workspace folder',
  'no-list': `no private word list is configured: ${SET_LIST}, and ${SET_MIN}`,
  'no-minimum': `the smallest allowed number of words is not configured: ${SET_MIN}`,
  'list-unreadable': 'the file named by LEAK_SCAN_DENYLIST_FILE cannot be read',
  'list-invalid': 'the private word list is not UTF-8 text, or a line in it is not a valid regular expression',
  'list-short': 'the private word list has fewer words than LEAK_SCAN_DENYLIST_MIN_TERMS',
  checkout: 'this checkout contains the head of the pull request: run the check from the installed core',
  api: 'GitHub did not give a readable answer about the pull request',
  moved: 'the pull request has another head now',
  base: 'the name of the target branch cannot be recorded',
  fetch: 'the commits could not be fetched from GitHub (only public repositories are supported)',
  history: 'the head and the target branch have no common commit',
  git: 'git could not read the commits',
  listing: 'the list of files or their contents is incomplete',
  allowlist: `${ALLOW_FILE} at the base commit is not a valid allowlist`,
  limit: 'the pull request is over a size or count limit of the check',
  time: 'the check ran out of time',
  save: 'the result could not be saved in the workspace',
  error: 'the check failed',
};
const SETUP = new Set(['no-workspace', 'no-list', 'no-minimum', 'list-unreadable', 'list-invalid', 'list-short', 'checkout', 'save']);
/** May only the result file say how it went? Yes for a pull request from outside, and while it is not known where one comes from. */
export const isPrivate = (r) => r.outside !== false && !SETUP.has(r.reason);
/** All that may be said about this check on a pull request from outside, whatever the outcome is. */
export const PUBLIC_MESSAGE = 'The content of every pull request is checked before it is approved. The outcome is not published.';

/** { rules, terms, modified } of the one list that counts, the file named by LEAK_SCAN_DENYLIST_FILE. Throws NotChecked. */
export function wordList(env) {
  const file = env.LEAK_SCAN_DENYLIST_FILE?.trim();
  if (!file) throw new NotChecked('no-list');
  const min = String(env.LEAK_SCAN_DENYLIST_MIN_TERMS ?? '').trim();
  if (!/^[1-9]\d{0,5}$/.test(min)) throw new NotChecked('no-minimum');
  let text;
  let modified;
  try {
    modified = fs.statSync(file).mtime.toISOString();
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new NotChecked('list-unreadable');
  }
  if (/[\0\uFFFD]/.test(text)) throw new NotChecked('list-invalid');
  let rules;
  try {
    rules = parseDenylist(text);
  } catch {
    throw new NotChecked('list-invalid');
  }
  if (rules.length < Number(min)) throw new NotChecked('list-short');
  return { rules, terms: rules.length, modified };
}

/** The numbers of the lines of <text> that hold a listed word. What matched is dropped here and goes nowhere else. */
const hitLines = (text, rules) => [...new Set(scanText(text, rules, { env: {} }).map((h) => h.line))].sort((a, b) => a - b);
const findingsIn = (file, text, rules) => hitLines(text, rules).map((line) => ({ rule: RULE, file, line }));

/** The SHA-256 a result keeps of the title and body it read: of the title, a NUL byte and the body (nothing for no body), in UTF-8. */
export const textDigest = (title, body) => crypto.createHash('sha256').update(`${title}\0${body ?? ''}`).digest('hex');

/** What the check needs of the pull request, from GitHub. Any answer that is not complete is no answer. */
function readPull(repo, pr, env) {
  let p;
  try {
    p = ghApi(`repos/${repo}/pulls/${pr}`, { env });
  } catch {
    throw new NotChecked('api'); // the message can quote the answer
  }
  const same = (name) => String(name ?? '').toLowerCase() === repo.toLowerCase();
  if (p?.number !== Number(pr) || !same(p.base?.repo?.full_name) || !SHA_RE.test(p.head?.sha ?? '') || !SHA_RE.test(p.base?.sha ?? '') || typeof p.base.ref !== 'string' || !p.base.ref || typeof p.title !== 'string' || !(p.body === null || typeof p.body === 'string')) throw new NotChecked('api');
  const inside = same(p.head.repo?.full_name) && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(p.author_association);
  return { head: p.head.sha, base: { ref: p.base.ref, sha: p.base.sha }, title: p.title, body: p.body ?? '', outside: !inside };
}

/** The bytes as text: UTF-16 when a byte order mark says so, else UTF-8 without NUL bytes (UTF-16 that has no mark). */
function decode(bytes) {
  const mark = bytes.length >= 2 ? bytes.readUInt16BE(0) : 0;
  return mark === 0xfffe || mark === 0xfeff ? new TextDecoder(mark === 0xfffe ? 'utf-16le' : 'utf-16be').decode(bytes) : bytes.toString('utf8').replaceAll('\0', '');
}

/** The changed files at the head, the messages and the people of the commits: { allowlist_changed, counts, findings }. */
function scanContent({ at, url, base, head, rules, limits }) {
  const from = fetchPull(at, { url, base, head });
  const entries = changedEntries(at, from, head);
  const commits = commitsOf(at, base, head);
  if (entries.length > limits.files || commits.length > limits.commits) throw new NotChecked('limit');
  const listed = entryAt(at, base, ALLOW_FILE);
  if (listed && !/^100/.test(listed.mode)) throw new NotChecked('allowlist');
  // A deleted file has no content, a submodule only a commit id. The content of a symlink is the path it names.
  const files = entries.map((e, i) => ({ ...e, n: i + 1 })).filter((e) => e.mode !== '000000');
  const blobs = files.filter((e) => e.mode !== '160000');
  const objects = readObjects(at, [...(listed ? [listed.oid] : []), ...blobs.map((e) => e.oid), ...commits], limits);
  let allow = [];
  try {
    if (listed) allow = parseAllowlist(objects.get(listed.oid).toString('utf8'));
  } catch {
    throw new NotChecked('allowlist');
  }
  const findings = [];
  const counts = { files: files.length, binary: 0, commits: commits.length };
  for (const e of files) {
    at.remaining();
    const inPath = hitLines(e.path, rules).length > 0;
    const name = inPath ? `/file/${e.n}` : e.path; // a path that holds a listed word is never written down
    const allowed = Boolean(allowEntry(allow, e.path, RULE));
    if (inPath && !allowed) findings.push({ rule: RULE, file: name, line: 0 });
    if (e.mode === '160000') continue;
    const bytes = objects.get(e.oid);
    if (BINARY.test(e.path) && bytes.includes(0)) counts.binary++;
    else if (!allowed) findings.push(...findingsIn(name, decode(bytes), rules));
  }
  for (const sha of commits) {
    at.remaining();
    const text = decode(objects.get(sha));
    const cut = text.indexOf('\n\n');
    const people = text.slice(0, Math.max(cut, 0)).match(/^(?:author|committer) .*(?= \d+ [+-]\d+$)/gm);
    if (people?.length !== 2) throw new NotChecked('listing');
    findings.push(...findingsIn(`/commit/${sha}/people`, people.map((l) => l.slice(l.indexOf(' ') + 1)).join('\n'), rules));
    findings.push(...findingsIn(`/commit/${sha}/message`, text.slice(cut + 2), rules));
  }
  return { allowlist_changed: entries.some((e) => e.path.toLowerCase() === ALLOW_FILE), counts, findings: findings.slice(0, limits.findings) };
}

/** Where the result of <repo>#<pr> is kept: <workspace>/.dodd/cache/council-scan/<owner>__<name>__<pr>.json, in lower case. */
export function resultFile(env, repo, pr) {
  const home = env.DODD_HOME?.trim() || env.DODD_WORKSPACE_ROOT?.trim();
  const { root, cacheDir } = resolveWorkspace(CORE_ROOT, { DODD_HOME: home });
  if (!home || !fs.existsSync(root)) throw new NotChecked('no-workspace');
  return path.join(cacheDir, 'council-scan', `${repo.toLowerCase().replace('/', '__')}__${pr}.json`);
}

const hasKeys = (o, keys) => o !== null && typeof o === 'object' && Object.keys(o).sort().join() === [...keys].sort().join();
const isCount = (n) => Number.isInteger(n) && n >= 0;
const isTime = (t) => typeof t === 'string' && !Number.isNaN(Date.parse(t));
const KEYS = ['schema', 'repo', 'pr', 'head', 'base', 'text_sha256', 'scanned_at', 'scanner', 'list', 'outside', 'allowlist_changed', 'counts', 'verdict', 'reason', 'findings'];

/** Is <r> a result this code could have written? Anything else counts as no result. */
export function validResult(r) {
  if (!hasKeys(r, KEYS) || r.schema !== 1 || !REPO_RE.test(r.repo) || !isCount(r.pr) || !SHA_RE.test(r.head) || !isTime(r.scanned_at) || typeof r.scanner !== 'string' || !Array.isArray(r.findings)) return false;
  if (r.verdict === 'not-checked') return Object.hasOwn(REASONS, r.reason) && r.findings.length === 0;
  return r.reason === null && r.verdict === (r.findings.length ? 'found' : 'clean')
    && hasKeys(r.base, ['ref', 'sha']) && typeof r.base.ref === 'string' && SHA_RE.test(r.base.sha) && /^[0-9a-f]{64}$/.test(r.text_sha256)
    && hasKeys(r.list, ['terms', 'modified']) && isCount(r.list.terms) && r.list.terms > 0 && isTime(r.list.modified)
    && typeof r.outside === 'boolean' && typeof r.allowlist_changed === 'boolean'
    && hasKeys(r.counts, ['files', 'binary', 'commits']) && Object.values(r.counts).every(isCount)
    && r.findings.every((f) => hasKeys(f, ['rule', 'file', 'line']) && f.rule === RULE && typeof f.file === 'string' && f.file && isCount(f.line));
}

/** The saved result in <file>, or null when there is none that can be read. */
export function readResult(file) {
  try {
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    return validResult(r) ? r : null;
  } catch {
    return null;
  }
}

const notChecked = (repo, pr, head, reason, outside = null) => ({ schema: 1, repo, pr: Number(pr), head, base: null, text_sha256: null, scanned_at: new Date().toISOString(), scanner: SCANNER, list: null, outside, allowlist_changed: null, counts: null, verdict: 'not-checked', reason, findings: [] });

/**
 * The check itself, in this process: council-scan.mjs --worker runs it as a child of scanPullRequest, which can end it. A saved result is used
 * again while head, base, word list and scanner are the same; a changed title or body is then read again without the files. Never throws.
 */
export function runScan({ repo, pr, head, env = process.env, limits = LIMITS, fromHead = false }) {
  const end = Date.now() + limits.runMs;
  const remaining = () => {
    const ms = end - Date.now();
    if (ms <= 0) throw new NotChecked('time');
    return ms;
  };
  // A fake gh (DODD_GH_BIN, self-tests) never goes with the real host.
  const url = env.DODD_GH_BIN ? env.STUB_GIT_URL || 'none' : `https://github.com/${repo}.git`;
  let file = null;
  let scratch = null;
  let outside = null;
  let result;
  try {
    file = resultFile(env, repo, pr);
    const list = wordList(env);
    if (fromHead) throw new NotChecked('checkout');
    const pull = readPull(repo, pr, env);
    outside = pull.outside;
    if (pull.head !== head) throw new NotChecked('moved');
    if (hitLines(pull.base.ref, list.rules).length) throw new NotChecked('base');
    const digest = textDigest(pull.title, pull.body);
    const saved = readResult(file);
    const same = saved && saved.verdict !== 'not-checked' && saved.repo === repo && saved.pr === Number(pr) && saved.head === head && saved.base.ref === pull.base.ref && saved.base.sha === pull.base.sha
      && saved.scanner === SCANNER && saved.list.terms === list.terms && saved.list.modified === list.modified;
    if (same && saved.text_sha256 === digest && saved.outside === outside) return saved;
    fs.rmSync(file, { force: true }); // a run that is ended from here on leaves no result
    const isText = (f) => f.file.startsWith('/pr/');
    let content = same ? { ...saved, findings: saved.findings.filter((f) => !isText(f)) } : null;
    if (!content) {
      scratch = createScratch('council-scan');
      content = scanContent({ at: { dir: path.join(scratch.dir, 'objects.git'), env, remaining }, url, base: pull.base.sha, head, rules: list.rules, limits });
    }
    const findings = [...content.findings, ...[...findingsIn('/pr/title', pull.title, list.rules), ...findingsIn('/pr/body', pull.body, list.rules)].slice(0, limits.findings)];
    result = { ...notChecked(repo, pr, head, null, outside), base: pull.base, text_sha256: digest, list: { terms: list.terms, modified: list.modified }, allowlist_changed: content.allowlist_changed, counts: content.counts, verdict: findings.length ? 'found' : 'clean', findings };
  } catch (e) {
    result = notChecked(repo, pr, head, e instanceof NotChecked ? e.code : 'error', outside); // any other message is not known to be free of words
  }
  try {
    scratch?.remove();
  } catch { /* the sweeper removes it */ }
  return file ? save(file, result) : result;
}

/** Save <result> as the outcome of the last run and return it, or say that it could not be saved. */
function save(file, result) {
  try {
    writeJsonAtomic(file, result);
    return result;
  } catch {
    return notChecked(result.repo, result.pr, result.head, 'save', result.outside);
  }
}

/**
 * The one call for other scripts: check <head> of pull request <pr> of <repo> and return the result that was saved. The work runs in a child
 * process with a time limit, so nothing in a pull request can hold up the caller, and the child's error output is dropped. It runs in the core's own folder,
 * so the settings that name a file or folder have to be full paths. Never throws.
 */
export function scanPullRequest({ repo, pr, head, env = process.env, timeoutMs = LIMITS.runMs + 30_000 }) {
  const r = spawnSync(process.execPath, [path.join(CORE_ROOT, 'ops', 'scripts', 'council-scan.mjs'), '--worker', '--repo', repo, '--pr', String(pr), '--sha', head], { cwd: CORE_ROOT, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  try {
    const result = JSON.parse(r.stdout);
    if (!r.error && validResult(result) && result.repo === repo && result.pr === Number(pr) && result.head === head) return result;
  } catch { /* not a result */ }
  // The child was ended or broke: what it left behind is not the outcome of this run.
  const result = notChecked(repo, pr, head, r.error?.code === 'ETIMEDOUT' ? 'time' : 'error');
  try {
    return save(resultFile(env, repo, pr), result);
  } catch {
    return result;
  }
}

/** Why this result is no approval of <head> on the base commit <baseSha>, for the local coordinator; null when it is clean. */
export function scanRefusal(result, { head, baseSha }) {
  if (result.verdict === 'clean' && result.head === head && result.base.sha === baseSha) return null;
  if (SETUP.has(result.reason)) return `the content check did not run: ${REASONS[result.reason]}`;
  const how = `node ops/scripts/council-scan.mjs --repo ${result.repo} --pr ${result.pr} --sha ${head}`;
  if (isPrivate(result)) return `the content check has no clean result for ${head.slice(0, 7)} (see "${how}"; keep this out of the pull request)`;
  if (result.verdict === 'found') return `the content check found a listed word in ${result.findings.length} place(s) (see "${how}"; do not quote it in the pull request)`;
  return `the content check has no result for ${head.slice(0, 7)}: ${REASONS[result.reason] ?? 'the pull request has another base now'}`;
}
