#!/usr/bin/env node
// Self-test for council-scan.mjs (lib/council-scan.mjs, lib/pr-objects.mjs): what the content check reads, what it refuses to call checked,
// what it keeps, and that no word of the list ever comes out. GitHub is fixtures/council-gh-stub.mjs, the remote is a local repository made
// with git fast-import, and the word list is invented.
//
//   node ops/scripts/council-scan.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { selftestEnv } from '../../packages/core-lib/src/test-env.mjs';
import { LIMITS, PUBLIC_MESSAGE, REASONS, readResult, resultFile, runScan, scanPullRequest, scanRefusal, textDigest, validResult, wordList } from './lib/council-scan.mjs';
import { NotChecked, parseEntries, readObjects, timeLeft } from './lib/pr-objects.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = 'o/r';
let passed = 0;
let failed = 0;
const heard = []; // every result, message and error text of this run: none may hold a word of the list
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail).slice(0, 1500)}` : ''}`);
  }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-scan-selftest-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
const at = (...p) => path.join(tmp, ...p);
const put = (name, text) => (fs.writeFileSync(at(name), text), at(name));

// --- the settings: an invented list of three, a workspace, a fake gh
const LIST = put('words.txt', '# invented\nZorblaxcorp\nquuxhost.test\n/plonk[0-9]+z/i\n');
fs.mkdirSync(at('ws'));
const marker = at('a-command-ran');
const danger = put('danger.gitconfig', `[filter "x"]\n\tsmudge = touch '${marker.replaceAll('\\', '/')}'\n\tclean = touch '${marker.replaceAll('\\', '/')}'\n[diff "x"]\n\ttextconv = touch '${marker.replaceAll('\\', '/')}'\n[core]\n\tfsmonitor = touch '${marker.replaceAll('\\', '/')}'\n`);
const env = selftestEnv(process.env, {
  DODD_HOME: at('ws'), DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: at('state.json'), STUB_GIT_URL: at('remote'),
  LEAK_SCAN_DENYLIST_FILE: LIST, LEAK_SCAN_DENYLIST_MIN_TERMS: '3', LEAK_SCAN_SHOW: '1',
  GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: danger,
});
for (const k of ['LEAK_SCAN_DENYLIST', 'STUB_FAIL', 'GH_TOKEN', 'GITHUB_TOKEN']) delete env[k];
const git = (args, input) => {
  const r = spawnSync('git', ['-C', at('remote'), ...args], { env: { ...env, GIT_CONFIG_GLOBAL: put('empty.gitconfig', '') }, input, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
  return r.stdout;
};

// --- the remote: main, stage on top of it, and one branch per pull request, all written by one fast-import
fs.mkdirSync(at('remote'));
git(['init', '--quiet', '--bare']);
const stream = [];
const data = (v) => stream.push(Buffer.from(`data ${Buffer.byteLength(v)}\n`), Buffer.from(v), Buffer.from('\n'));
function commit(branch, { from = null, merge = null, files = {}, message = 'A change\n', author = 'Ann Example <ann@example.com>', committer = author } = {}) {
  stream.push(Buffer.from(`commit refs/heads/${branch}\nauthor ${author} 1700000000 +0000\ncommitter ${committer} 1700000000 +0000\n`));
  data(message);
  if (from) stream.push(Buffer.from(`from refs/heads/${from}\n`));
  if (merge) stream.push(Buffer.from(`merge refs/heads/${merge}\n`));
  for (const [file, v] of Object.entries(files)) {
    if (v === null) { stream.push(Buffer.from(`D ${file}\n`)); continue; }
    stream.push(Buffer.from(`M ${v.target ? '120000' : '100644'} inline ${file}\n`));
    data(v.target ?? v);
  }
}
const ALLOW = [{ path: 'fixtures/**', rule: 'denylist', reason: 'invented words for a test' }];
const STAGE = { 'old.md': 'one\nzorblaxcorp\n', 'gone.md': 'zorblaxcorp\n', '.leak-scan-allow.json': JSON.stringify(ALLOW) };
commit('main', { files: { 'README.md': 'hello\n' } });
commit('stage', { from: 'main', files: STAGE });
commit('clean', { from: 'stage', files: { 'docs/a.md': 'fine\n', 'gone.md': null, 'fixtures/x.txt': 'zorblaxcorp\n' } });
commit('clean', { files: { 'pic.png': Buffer.from('\x89PNG\0\0zorblaxcorp', 'latin1'), 'docs/fake.png': 'text\n' } });
commit('file', { from: 'stage', files: { 'docs/a.md': 'one\ntwo\nat ZORBLAXCORP and quuxhost.test\nplonk12z\n', 'fake.png': 'zorblaxcorp\n' } });
commit('message', { from: 'stage', files: { 'a.md': 'a\n' }, message: 'Title\n\nseen at quuxhost.test\n' });
commit('author', { from: 'stage', files: { 'a.md': 'a\n' }, author: 'Zorblaxcorp Bot <bot@example.com>', committer: 'Ann Example <ann@example.com>' });
commit('committer', { from: 'stage', files: { 'a.md': 'a\n' }, committer: 'Ann at quuxhost.test <ann@example.com>' });
commit('path', { from: 'stage', files: { 'a.md': 'a\n', 'docs/zorblaxcorp/b.md': 'x\nzorblaxcorp\n', 'fixtures/zorblaxcorp.txt': 'x\n' } });
commit('link', { from: 'stage', files: { inside: { target: '../zorblaxcorp/x' }, outside: { target: LIST.replaceAll('\\', '/') } } });
commit('allow', { from: 'stage', files: { '.leak-scan-allow.json': JSON.stringify([...ALLOW, { path: '**', rule: '*', reason: 'all' }]), 'docs/a.md': 'zorblaxcorp\n' } });
commit('wide', { from: 'stage', files: { 'le.txt': Buffer.from('\uFEFFone\nzorblaxcorp\n', 'utf16le'), 'nomark.txt': Buffer.from('zorblaxcorp\n', 'utf16le') } });
commit('config', { from: 'stage', files: { '.gitattributes': '* filter=x diff=x\n', '.gitconfig': fs.readFileSync(danger), '.gitmodules': '[submodule "s"]\n\tpath = s\n\turl = https://example.com/s.git\n', 'a.md': 'a\n' } });
commit('badallow', { from: 'stage', files: { '.leak-scan-allow.json': '[{ "path": "zorblaxcorp" ' } });
commit('onbad', { from: 'badallow', files: { 'a.md': 'a\n' } });
commit('alone', { files: { 'a.md': 'a\n' } });
commit('earlier', { from: 'stage', files: { 'docs/a.md': 'one\nzorblaxcorp\n', 'b.md': 'b\n' } });
commit('earlier', { files: { 'docs/a.md': 'one\ntwo\n' } });
commit('renamed', { from: 'stage', files: { 'a.md': 'a\n', 'docs/zorblaxcorp.md': 'x\n' } });
commit('renamed', { files: { 'docs/zorblaxcorp.md': null, 'docs/b.md': 'x\n' } });
// one content under several names, also that of the allowlist, with others in between
commit('copies', { from: 'stage', files: { 'a/one.md': 'x\nzorblaxcorp\n', 'b.md': 'b\n', 'copy.json': JSON.stringify(ALLOW), 'fixtures/one.md': 'x\nzorblaxcorp\n', 'z/one.md': 'x\nzorblaxcorp\n' } });
commit('copies', { files: { 'b.md': 'plonk1z\n', 'late.md': 'x\nzorblaxcorp\n' }, message: 'Then\n\nzorblaxcorp\n' });
// stage goes on, with a listed word where the allowlist permits it, and two branches from main take it in: `from` plus the files of the other side
const NEXT = { 'fixtures/new.txt': 'zorblaxcorp\n', 'c.md': 'c\n' };
commit('next', { from: 'stage', files: NEXT });
for (const [branch, byHand] of [['merged', {}], ['byhand', { 'c.md': 'c\nzorblaxcorp\n', 'd.md': 'quuxhost.test\n' }]]) {
  commit(branch, { from: 'main', files: { 'a.md': 'a\n' } });
  commit(branch, { merge: 'next', files: { ...STAGE, ...NEXT, ...byHand } });
}
commit('byhand', { files: { 'd.md': null } });
// stage changes a file; one branch takes that in but keeps the file as it was, another is taken in by stage while it takes in stage
commit('later', { from: 'next', files: { 'old.md': 'one\ntwo\n', 'late.md': 'zorblaxcorp\n' } });
commit('kept', { from: 'stage', files: { 'a.md': 'a\n' } });
commit('kept', { merge: 'later', files: { ...NEXT, 'late.md': 'zorblaxcorp\n' } });
commit('crossed', { from: 'stage', files: { 'a.md': 'a\n' } });
commit('target', { from: 'later', merge: 'crossed', files: { 'a.md': 'a\n' } });
commit('crossed', { merge: 'later', files: { ...NEXT, 'old.md': 'one\ntwo\n', 'late.md': 'zorblaxcorp\n' } });
git(['-c', 'fastimport.unpackLimit=1000', 'fast-import', '--quiet'], Buffer.concat(stream)); // loose objects: one of them is removed below
const SHA = Object.fromEntries(git(['for-each-ref', '--format=%(refname:short) %(objectname)']).trim().split('\n').map((l) => l.split(' ')));
const before = (branch) => git(['rev-parse', `${branch}~1`]).trim();
// a copy of the remote without one content, which only the first commit of 'earlier' has
fs.cpSync(at('remote'), at('partial'), { recursive: true });
const lost = git(['rev-parse', 'earlier~1:docs/a.md']).trim();
fs.rmSync(at('partial', 'objects', lost.slice(0, 2), lost.slice(2)), { force: true, maxRetries: 3 });

// --- one pull request per run, always number 7
const pull = (branch, o = {}) => {
  const { base = 'stage', baseSha = SHA[base], canned = {}, ...pr } = o;
  fs.writeFileSync(at('state.json'), JSON.stringify({ prs: { 7: { state: 'open', head: SHA[branch], base, baseSha, ...pr } }, posts: [], statuses: {}, canned }));
};
const file = resultFile(env, REPO, 7);
const forget = () => fs.rmSync(file, { force: true });
const onDisk = () => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const scan = (branch, { o, e, keep = false, ...rest } = {}) => {
  if (!keep) forget();
  pull(branch, o);
  const r = runScan({ repo: REPO, pr: 7, head: SHA[branch], env: { ...env, ...e }, ...rest });
  heard.push(JSON.stringify(r), onDisk());
  return r;
};
const places = (r) => r.findings.map((f) => `${f.file}:${f.line}`).join(' ');
const refused = (r, reason) => r.verdict === 'not-checked' && r.reason === reason && r.findings.length === 0 && validResult(r);
const BROKEN = { STUB_GIT_URL: at('no-such-remote') };

// --- not checked is no approval: every doubt has its reason, and the saved file says the same
for (const [name, reason, branch, o] of [
  ['no list is configured, and an inline list or one in a pack folder does not count', 'no-list', 'clean', { e: { LEAK_SCAN_DENYLIST_FILE: '', LEAK_SCAN_DENYLIST: 'a,b,c,d' } }],
  ['no smallest number of words is configured', 'no-minimum', 'clean', { e: { LEAK_SCAN_DENYLIST_MIN_TERMS: '' } }],
  ['a smallest number of zero', 'no-minimum', 'clean', { e: { LEAK_SCAN_DENYLIST_MIN_TERMS: '0' } }],
  ['the list is missing', 'list-unreadable', 'clean', { e: { LEAK_SCAN_DENYLIST_FILE: at('nowhere.txt') } }],
  ['the list is a folder', 'list-unreadable', 'clean', { e: { LEAK_SCAN_DENYLIST_FILE: tmp } }],
  ['the list has too few words', 'list-short', 'clean', { e: { LEAK_SCAN_DENYLIST_MIN_TERMS: '4' } }],
  ['a line of the list is no valid expression', 'list-invalid', 'clean', { e: { LEAK_SCAN_DENYLIST_FILE: put('bad.txt', 'one\ntwo\n/zorblaxcorp(/\n') } }],
  ['the list is not UTF-8', 'list-invalid', 'clean', { e: { LEAK_SCAN_DENYLIST_FILE: put('wide.txt', Buffer.from('one\ntwo\nthree\n', 'utf16le')) } }],
  ['the checkout holds the head', 'checkout', 'clean', { fromHead: true }],
  ['the pull request has another head now', 'moved', 'clean', { o: { head: SHA.file } }],
  ['GitHub fails', 'api', 'clean', { e: { STUB_FAIL: 'pulls/7' } }],
  ['the answer is cut off', 'api', 'clean', { o: { canned: { [`repos/${REPO}/pulls/7`]: '{"number":7,"title":"zorblaxcorp' } } }],
  ['the answer has no head branch', 'api', 'clean', { o: { canned: { [`repos/${REPO}/pulls/7`]: { number: 7, title: 't', head: { sha: SHA.clean }, base: { sha: SHA.stage, ref: 'stage', repo: { full_name: REPO } }, body: null } } } }],
  ['the answer has no title', 'api', 'clean', { o: { canned: { [`repos/${REPO}/pulls/7`]: { number: 7, head: { sha: SHA.clean, ref: 'feat/a' }, base: { sha: SHA.stage, ref: 'stage', repo: { full_name: REPO } }, body: null } } } }],
  ['the answer is about another repository', 'api', 'clean', { o: { baseRepo: 'o/other' } }],
  ['the target branch has a listed word in its name', 'base', 'clean', { o: { base: 'feat/zorblaxcorp', baseSha: SHA.stage } }],
  ['the head branch has a listed word in its name', 'branch', 'clean', { o: { headRef: 'feat/zorblaxcorp-login' } }],
  ['...in any letter case, and as an expression', 'branch', 'clean', { o: { headRef: 'fix/PLONK12Z' } }],
  ['the fetch fails', 'fetch', 'clean', { e: BROKEN }],
  ['a content of an earlier commit is missing', 'fetch', 'earlier', { e: { STUB_GIT_URL: at('partial') } }],
  ['the base commit is unknown to the remote', 'fetch', 'clean', { o: { baseSha: 'd'.repeat(40) } }],
  ['head and base have no common commit', 'history', 'alone', {}],
  ['the allowlist of the base commit is broken', 'allowlist', 'onbad', { o: { base: 'badallow' } }],
  ['too many files', 'limit', 'clean', { limits: { ...LIMITS, files: 1 } }],
  ['too many contents of the same files', 'limit', 'earlier', { limits: { ...LIMITS, files: 2 } }],
  ['too many commits', 'limit', 'clean', { limits: { ...LIMITS, commits: 1 } }],
  ['a file is too large', 'limit', 'clean', { limits: { ...LIMITS, fileBytes: 4 } }],
  ['the files are too large together', 'limit', 'clean', { limits: { ...LIMITS, totalBytes: 40 } }],
  ['no time is left', 'time', 'clean', { limits: { ...LIMITS, runMs: 0 } }],
]) {
  const r = scan(branch, o);
  check(`not checked: ${name}`, refused(r, reason) && readResult(file)?.reason === reason, r);
  check(`...and that refuses the approval: ${name}`, /^the content check /.test(scanRefusal(r, { head: SHA[branch], baseSha: SHA.stage }) ?? ''));
}
{
  const r = scan('clean', { e: { DODD_HOME: '' } });
  check('not checked: no workspace for the result', refused(r, 'no-workspace') && onDisk() === '', r);
  check('not checked: a workspace folder that does not exist is not made', refused(scan('clean', { e: { DODD_HOME: at('nope') } }), 'no-workspace') && !fs.existsSync(at('nope')));
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  fs.writeFileSync(path.dirname(file), 'a file where the folder should be');
  check('not checked: the result cannot be saved, even for a clean head', refused(scan('clean', { keep: true }), 'save'));
  fs.rmSync(path.dirname(file));
  const setup = scanRefusal(scan('clean', { e: { LEAK_SCAN_DENYLIST_FILE: '' } }), { head: SHA.clean, baseSha: SHA.stage });
  check('a missing setting is named, with how to set it', /set LEAK_SCAN_DENYLIST_FILE to the path/.test(setup) && /set LEAK_SCAN_DENYLIST_MIN_TERMS to the number/.test(setup), setup);
  const cut = (text) => { try { parseEntries(text); return false; } catch (e) { return e instanceof NotChecked && e.code === 'listing'; } };
  const whole = `:000000 100644 ${'0'.repeat(40)} ${'1'.repeat(40)} A\0docs/a.md\0`;
  check('a file listing that is cut off anywhere is not read', parseEntries(whole).length === 1 && [...whole].every((_, i) => i === 0 || cut(whole.slice(0, i))));
  const [one, two] = ['a'.repeat(40), 'b'.repeat(40)];
  const listing = `${one}\0${whole}${two}\0::100644 100644 100644 ${'1'.repeat(40)} ${'2'.repeat(40)} ${'3'.repeat(40)} MM\0b.md\0`;
  const parsed = parseEntries(listing, [one, two]);
  check('a listing of commits gives each entry its commit and place, and of a merge commit its own content', parsed.map((e) => [e.commit[0], e.n, e.oid[0], e.path].join()).join(' ') === 'a,1,1,docs/a.md b,1,3,b.md', parsed);
  const cutList = (text, commits) => { try { parseEntries(text, commits); return false; } catch (e) { return e instanceof NotChecked && e.code === 'listing'; } };
  // Only the end of the last commit's list cannot be seen here: git's exit code tells that.
  check('a listing of commits without one of them, or cut off in one, is not read', [...listing].every((_, i) => i === listing.indexOf(two) + 41 || cutList(listing.slice(0, i), [one, two])) && cutList(listing, [two, one]) && cutList(listing, [one]) && cutList(whole, [one]));
  pull('clean');
  scan('clean');
  const late = scanPullRequest({ repo: REPO, pr: 7, head: SHA.clean, env, timeoutMs: 1 });
  check('a run that is ended from outside is not checked, and an older clean result does not stay', refused(late, 'time') && readResult(file)?.reason === 'time', late);
}

// --- what is read
let r = scan('clean');
check('clean: a word that was there before, a deleted file, an allowed one and a binary one are no finding', r.verdict === 'clean' && r.reason === null && r.findings.length === 0, r);
check('...with the counts, the list size, the base and the digest of title and body', JSON.stringify(r.counts) === '{"files":4,"binary":1,"commits":2}' && r.list.terms === 3 && r.base.sha === SHA.stage && r.base.ref === 'stage' && r.text_sha256 === textDigest('Pull request 7', '') && r.outside === false && r.allowlist_changed === false, r);
check('...and it approves only that head on that base', scanRefusal(r, { head: SHA.clean, baseSha: SHA.stage }) === null && scanRefusal(r, { head: SHA.file, baseSha: SHA.stage }) !== null && scanRefusal(r, { head: SHA.clean, baseSha: SHA.main }) !== null);
r = scan('file');
check('found: the lines of a changed file, once each, and text under the name of a picture', r.verdict === 'found' && places(r) === 'docs/a.md:3 docs/a.md:4 fake.png:1', r);
check('...a finding is a rule, a file and a line', r.findings.every((f) => Object.keys(f).sort().join() === 'file,line,rule' && f.rule === 'denylist'));
for (const [branch, where] of [['message', `/commit/${SHA.message}/message:3`], ['author', `/commit/${SHA.author}/people:1`], ['committer', `/commit/${SHA.committer}/people:2`]]) {
  r = scan(branch);
  check(`found: the ${branch} of a commit`, places(r) === where, r);
}
check('found: the title', places(scan('clean', { o: { title: 'For zorblaxcorp' } })) === '/pr/title:1');
check('found: the body', places(scan('clean', { o: { body: 'one\r\nplonk7z\r\n' } })) === '/pr/body:2');
r = scan('path');
check('a path with a listed word is never written down, also when it is allowed', places(r) === '/file/2:0 /file/2:2', r);
r = scan('link');
check('a symlink is the path it names, and is not followed', places(r) === 'inside:1' && r.counts.files === 2, r);
r = scan('allow');
check('the allowlist of the base commit counts, not the changed one, and the change is reported', places(r).includes('docs/a.md:1') && r.allowlist_changed === true, r);
r = scan('wide');
check('UTF-16 text is read, with and without a byte order mark', places(r) === 'le.txt:2 nomark.txt:1', r);
r = scan('config');
check('attributes, configuration and submodules of the pull request, and a caller\'s git configuration, run nothing', r.verdict === 'clean' && !fs.existsSync(marker), r);
r = scan('stage', { o: { base: 'main' } });
check('a pull request from stage into main covers everything between them', places(r).includes('old.md:2') && r.base.ref === 'main' && r.counts.commits === 1, r);
r = scan('earlier');
check('every commit is read: a content that a later commit replaced is found, with its commit', r.verdict === 'found' && places(r) === `/commit/${before('earlier')}/tree/docs/a.md:2` && JSON.stringify(r.counts) === '{"files":3,"binary":0,"commits":2}', r);
r = scan('renamed');
check('every commit is read: so is a file name that a later commit changed, and it is not written down', r.verdict === 'found' && places(r) === `/commit/${before('renamed')}/file/2:0`, r);
check('...the number is the line of the command in docs/shipping.md', git(['diff-tree', '-c', '--root', '-r', '--no-commit-id', '--name-only', '--no-renames', before('renamed')]).split('\n')[1] === 'docs/zorblaxcorp.md');
r = scan('merged', { o: { baseSha: SHA.next } });
check('a branch that takes in the target branch is clean: the files of the other side are not its own', r.verdict === 'clean' && JSON.stringify(r.counts) === '{"files":1,"binary":0,"commits":2}', r);
r = scan('merged');
check('...also when the base commit is older than the one that was taken in: an allowed word stays allowed', r.verdict === 'clean' && r.counts.commits === 3, r);
r = scan('byhand', { o: { baseSha: SHA.next } });
check('what somebody changes while merging is read, also when a later commit takes it out', r.verdict === 'found' && places(r) === `c.md:2 /commit/${before('byhand')}/tree/d.md:1`, r);
r = scan('kept', { o: { baseSha: SHA.later } });
check('an old version that a merge kept is read: it is a change to the target branch', r.verdict === 'found' && places(r) === 'old.md:2' && r.counts.files === 2, r);
r = scan('crossed', { o: { baseSha: SHA.target } });
check('after merges in both directions the files of the target branch are not read either', r.verdict === 'clean' && JSON.stringify(r.counts) === '{"files":0,"binary":0,"commits":1}', r);
r = scan('file', { limits: { ...LIMITS, findings: 1 } });
check('a long list is capped and stays found', r.verdict === 'found' && r.findings.length === 1, r);

// --- contents are read in batches: how large they are changes nothing
for (const [branch, o] of [['copies', {}], ['clean', {}], ['file', {}], ['path', {}], ['link', {}], ['wide', {}], ['allow', {}], ['earlier', {}], ['byhand', { baseSha: SHA.next }], ['kept', { baseSha: SHA.later }], ['stage', { base: 'main' }]]) {
  const [whole, ...parts] = [LIMITS.batchBytes, 1, 30].map((batchBytes) => scan(branch, { o, limits: { ...LIMITS, batchBytes } })).map((x) => JSON.stringify([x.verdict, x.counts, x.findings]));
  check(`one content at a time and a few at a time give the same result as all at once: ${branch}`, parts.every((x) => x === whole), [whole, ...parts]);
}
r = scan('copies', { limits: { ...LIMITS, batchBytes: 1 } });
check('a content under several names is found under each of them', places(r).split(' ').sort().join(' ') === `/commit/${SHA.copies}/message:3 a/one.md:2 b.md:1 late.md:2 z/one.md:2` && JSON.stringify(r.counts) === '{"files":7,"binary":0,"commits":2}', r);
{
  const remote = { dir: at('remote'), env, remaining: timeLeft(60_000) };
  const ids = ['a/one.md', 'b.md', 'copy.json'].map((f) => git(['rev-parse', `copies:${f}`]).trim());
  const reader = () => readObjects(remote, ids, { ...LIMITS, batchBytes: 1 });
  const code = (run) => { try { run(); return 'read'; } catch (e) { return e instanceof NotChecked ? e.code : 'error'; } };
  const inOrder = reader();
  check('contents come in their order, and one of them twice in a row', [ids[0], ids[0], ids[1], ids[2]].map((id) => inOrder.get(id).toString()).join('|') === `x\nzorblaxcorp\n|x\nzorblaxcorp\n|plonk1z\n|${JSON.stringify(ALLOW)}`);
  check('a content that was not asked for in its order is not taken as read', code(() => inOrder.get(ids[0])) === 'listing' && code(() => reader().get(SHA.copies)) === 'listing');
  check('a set of contents over the limit is known before one is read', code(() => readObjects(remote, ids, { ...LIMITS, totalBytes: 20 })) === 'limit' && code(() => readObjects(remote, [], LIMITS)) === 'read');
  check('there is room for a release with 300 MB of file versions', LIMITS.totalBytes === 300 * 2 ** 20 && LIMITS.files === 20_000 && LIMITS.batchBytes <= 32 * 2 ** 20);
}

// --- a second run
const first = scan('clean');
r = scan('clean', { keep: true, e: BROKEN });
check('the same head again: the saved result, nothing is fetched', JSON.stringify(r) === JSON.stringify(first), r);
r = scan('clean', { keep: true, e: BROKEN, o: { title: 'For zorblaxcorp' } });
check('a changed title is read again, without the files', r.verdict === 'found' && places(r) === '/pr/title:1' && r.counts.files === 4 && r.text_sha256 !== first.text_sha256, r);
r = scan('clean', { keep: true, e: BROKEN });
check('...and changed back it is clean again', r.verdict === 'clean', r);
scan('file');
r = scan('file', { keep: true, e: BROKEN, o: { body: 'new' } });
check('a changed body keeps the findings in the files', places(r) === 'docs/a.md:3 docs/a.md:4 fake.png:1', r);
for (const [name, change] of [
  ['another base commit', { o: { baseSha: SHA.main } }],
  ['another target branch', { o: { base: 'main', baseSha: SHA.stage } }],
  ['another head', { branch: 'file' }],
]) {
  scan('clean');
  check(`the saved result is not used for ${name}`, refused(scan(change.branch ?? 'clean', { keep: true, e: BROKEN, ...change }), 'fetch'));
}
scan('clean');
fs.utimesSync(LIST, new Date(), new Date(Date.now() - 60_000));
check('the saved result is not used after the word list changed', refused(scan('clean', { keep: true, e: BROKEN }), 'fetch'));
scan('clean');
const good = JSON.parse(onDisk());
check('a saved result that this code wrote is valid', validResult(good) && good.scanner.startsWith('council-scan/2 core/'), good.scanner);
for (const [name, bad] of [
  ['cut off', onDisk().slice(0, -20)], ['empty', ''], ['another schema', { ...good, schema: 2 }], ['an unknown field', { ...good, note: 'x' }], ['a missing field', { ...good, counts: undefined }],
  ['clean with findings', { ...good, findings: [{ rule: 'denylist', file: 'a', line: 1 }] }], ['found without findings', { ...good, verdict: 'found' }], ['clean with a reason', { ...good, reason: 'time' }],
  ['no words in the list', { ...good, list: { ...good.list, terms: 0 } }], ['another scanner', { ...good, scanner: 'council-scan/0' }], ['the scanner before this one', { ...good, scanner: good.scanner.replace('council-scan/2 ', 'council-scan/1 ') }], ['a text in a finding', { ...good, verdict: 'found', findings: [{ rule: 'denylist', file: 'a', line: 1, shown: 'x' }] }],
  ['an unknown reason', { ...good, verdict: 'not-checked', reason: 'fine' }], ['not checked', { ...good, verdict: 'not-checked', reason: 'time' }],
]) {
  fs.writeFileSync(file, typeof bad === 'string' ? bad : JSON.stringify(bad));
  check(`a saved result is not used when it is: ${name}`, refused(scan('clean', { keep: true, e: BROKEN }), 'fetch'));
}

// --- the command and the call for other scripts
const cli = (args, e = {}, cwd = undefined) => {
  const c = spawnSync(process.execPath, [path.join(HERE, 'council-scan.mjs'), ...args], { cwd, env: { ...env, ...e }, encoding: 'utf8', windowsHide: true });
  heard.push(c.stdout, c.stderr, onDisk());
  return c;
};
const args = (branch) => ['--repo', REPO, '--pr', '7', '--sha', SHA[branch]];
forget();
pull('clean');
let c = cli(args('clean'));
check('the command: clean is exit 0 and names what was read', c.status === 0 && /: clean\n/.test(c.stdout) && /4 changed file\(s\) \(1 binary, not searched\), 2 commit\(s\)/.test(c.stdout), c);
pull('clean', { headRef: 'feat/zorblaxcorp-login' });
c = cli(args('clean'));
check('the command: a branch name with a listed word is exit 3, with a fixed text and without the name', c.status === 3 && c.stdout.includes(`NOT CHECKED, ${REASONS.branch}`) && !/login/.test(c.stdout + c.stderr + onDisk()), c);
pull('file');
c = cli(args('file'));
check('the command: found is exit 1, with file and line', c.status === 1 && /FOUND a listed word in 3 place/.test(c.stdout) && /^ {2}docs\/a\.md:3$/m.test(c.stdout), c);
c = cli(args('clean'));
check('the command: not checked is exit 3, with the reason', c.status === 3 && c.stdout.includes(`NOT CHECKED, ${REASONS.moved}`), c);
check('the command: a usage error is exit 2', cli(['--repo', REPO, '--pr', '7']).status === 2 && cli([...args('clean'), '--force']).status === 2);
c = cli([...args('clean'), '--worker'], { LEAK_SCAN_DENYLIST_FILE: at('bad.txt') });
check('an invalid list line is not quoted by the child process', JSON.parse(c.stdout).reason === 'list-invalid' && c.stderr === '', c);
// Windows looks for a program in the folder of the process too, unless this variable is set, as an agent's shell does.
const started = at('started');
fs.mkdirSync(started);
if (process.platform === 'win32') fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'hostname.exe'), path.join(started, 'git.exe'));
const searched = Object.fromEntries(Object.keys(env).filter((k) => /^NoDefaultCurrentDirectoryInExePath$/i.test(k)).map((k) => [k, undefined]));
forget();
pull('clean');
c = cli(args('clean'), searched, started);
check('the installed git is used, whatever the folder holds in which the command is started', c.status === 0 && /: clean\n/.test(c.stdout), c);
pull('file');
const called = scanPullRequest({ repo: REPO, pr: 7, head: SHA.file, env });
check('scanPullRequest returns the result it saved', called.verdict === 'found' && JSON.stringify(called) === JSON.stringify(readResult(file)), called);

// --- a pull request from outside: one text for every outcome
for (const [name, from] of [['a fork', { headRepo: 'someone/r' }], ['a deleted fork', { headRepo: '' }], ['a stranger who used a branch of the repository', { association: 'NONE' }]]) {
  const outcomes = [{}, { LEAK_SCAN_DENYLIST_FILE: put('other.txt', 'fine\ntwo\nthree\n') }, BROKEN].map((e) => {
    forget();
    pull('clean', from);
    const run = cli(args('clean'), e);
    return { ...run, verdict: readResult(file).verdict, refusal: scanRefusal(readResult(file), { head: SHA.clean, baseSha: SHA.stage }) };
  });
  check(`${name}: clean, found and not checked print the same text`, outcomes.map((x) => x.verdict).join() === 'clean,found,not-checked' && new Set(outcomes.map((x) => x.stdout + x.stderr)).size === 1 && outcomes[0].stdout.includes(PUBLIC_MESSAGE), outcomes);
  check(`${name}: found and not checked refuse the approval in the same words`, outcomes[0].refusal === null && outcomes[1].refusal === outcomes[2].refusal && /keep this out of the pull request/.test(outcomes[1].refusal), outcomes.map((x) => x.refusal));
}

// --- nothing of the list comes out
for (const f of ['bad.txt', 'nowhere.txt']) {
  try { wordList({ ...env, LEAK_SCAN_DENYLIST_FILE: at(f) }); } catch (e) { heard.push(String(e.stack), JSON.stringify(e, Object.getOwnPropertyNames(e)), String(e.cause)); }
}
const said = heard.join('\n').toLowerCase();
check('no result, message, saved file or error holds a word of the list', heard.length > 100 && !['zorblax', 'quuxhost', 'plonk', '(denylisted', ' chars)'].some((w) => said.includes(w)), ['zorblax', 'quuxhost', 'plonk', '(denylisted', ' chars)'].filter((w) => said.includes(w)));
check('the checks left no scratch folder of this process', !fs.existsSync(path.join(os.tmpdir(), 'dodd-scratch')) || !fs.readdirSync(path.join(os.tmpdir(), 'dodd-scratch')).some((n) => n.includes(`-${process.pid}-`) && n.endsWith('council-scan')));

console.log(`council-scan selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
