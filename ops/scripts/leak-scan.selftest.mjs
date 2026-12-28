#!/usr/bin/env node
// Self-test for where the leak scan finds the private denylist (lib/leak-rules.mjs,
// denylistLookup), for its "none found" warning (leak-scan.mjs) and for what --push reads. Builds temp git
// repos only (mkdtemp), with a made-up term; every child gets an env without the
// LEAK_SCAN_* variables, so a real pack or secret on the machine running it is not seen.
//
//   node ops/scripts/leak-scan.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { allowEntry, denylistLookup, denylistSources, loadRules, mainCheckoutOf, parseAllowlist, parseDenylist } from './lib/leak-rules.mjs';
import { KEY_SAMPLES, NO_KEYS } from '../../packages/core-lib/src/fixtures/key-samples.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'leak-scan.mjs');
const cleanEnv = (extra = {}) => {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...extra };
  for (const k of ['LEAK_SCAN_DENYLIST', 'LEAK_SCAN_DENYLIST_FILE', 'LEAK_SCAN_SHOW']) if (!(k in extra)) delete env[k];
  return env;
};
const ENV = cleanEnv();
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Self Test', '-c', 'user.email=selftest@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const same = (a, b) => fs.realpathSync.native(a).toLowerCase() === fs.realpathSync.native(b).toLowerCase();

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-scan-selftest-'));
try {
  // org/main         the main checkout (a normal repo)
  // org/packages/x   a pack beside it, with its denylist
  // far/wt/feature   a linked worktree of org/main, away from the org folder
  // lone/repo        a repo with no pack anywhere near it
  // plain            not a git repo
  const org = path.join(TMP, 'org');
  const main = path.join(org, 'main');
  fs.mkdirSync(main, { recursive: true });
  git(main, 'init', '-q');
  fs.writeFileSync(path.join(main, 'README.md'), 'hello\n');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(org, 'packages', 'x'), { recursive: true });
  const packFile = path.join(org, 'packages', 'x', 'leak-denylist.txt');
  fs.writeFileSync(packFile, '# made-up terms\nzorblaxcorp\nquuxhost\n');
  fs.mkdirSync(path.join(TMP, 'far', 'wt'), { recursive: true });
  const wt = path.join(TMP, 'far', 'wt', 'feature');
  git(main, 'worktree', 'add', '-q', '-b', 'feature', wt);
  const lone = path.join(TMP, 'lone', 'repo');
  fs.mkdirSync(lone, { recursive: true });
  git(lone, 'init', '-q');
  fs.writeFileSync(path.join(lone, 'a.txt'), 'nothing here\n');
  git(lone, 'add', '.');
  const plain = path.join(TMP, 'plain');
  fs.mkdirSync(plain);

  // a listed file that cannot be read is a finding; one deleted in the folder is read from Git's index
  {
    const repo = path.join(TMP, 'unread');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q');
    for (const name of ['locked.txt', 'gone.txt']) fs.writeFileSync(path.join(repo, name), 'nothing here\n');
    git(repo, 'add', '.');
    fs.rmSync(path.join(repo, 'gone.txt'));
    const preload = path.join(TMP, 'locked.cjs');
    fs.writeFileSync(preload, "const fs = require('node:fs'); const read = fs.readFileSync; fs.readFileSync = (f, ...a) => { if (String(f).endsWith('locked.txt')) throw Object.assign(new Error('denied'), { code: 'EACCES' }); return read(f, ...a); };\n");
    const one = (...args) => spawnSync(process.execPath, [...args, SCRIPT, '--root', repo], { cwd: repo, env: ENV, encoding: 'utf8' });
    const clean = one(), locked = one('--require', preload);
    check('a deleted listed file with nothing to find is no error', clean.status === 0, clean.stdout + clean.stderr);
    fs.writeFileSync(path.join(repo, 'left.txt'), 'write to someone@' + 'corp-made-up.org\n');
    git(repo, 'add', 'left.txt');
    fs.rmSync(path.join(repo, 'left.txt'));
    git(repo, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},part`);
    const gone = one();
    check('a listed file that is gone from the folder is searched in the index; a missing submodule is no error', gone.status === 1 && /left\.txt:1\s/.test(gone.stdout) && !/part/.test(gone.stdout.split('denylist')[1] ?? ''), gone.stdout + gone.stderr);
    check('a file that cannot be read is named, and the scan is not clean', locked.status !== 0 && /locked\.txt\s+unreadable/.test(locked.stdout) && !/gone\.txt/.test(locked.stdout), locked.stdout + locked.stderr);
  }

  // --history: an object that cannot be read is a finding
  {
    const repo = path.join(TMP, 'history-unread');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'nothing here, but in an object of its own\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    const id = git(repo, 'rev-parse', 'HEAD:a.txt').trim();
    const object = path.join(repo, '.git', 'objects', id.slice(0, 2), id.slice(2));
    fs.chmodSync(object, 0o644);
    fs.writeFileSync(object, '');
    const r = spawnSync(process.execPath, [SCRIPT, '--history', '--root', repo], { env: ENV, encoding: 'utf8' });
    check('--history does not end clean over an object that cannot be read', r.status !== 0 && !/\[leak-scan\] clean/.test(r.stdout), r.stdout + r.stderr);
  }

  // --untracked: a new folder that cannot be opened (rights that Windows and root do not know)
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const repo = path.join(TMP, 'unopened');
    fs.mkdirSync(path.join(repo, 'new'), { recursive: true });
    git(repo, 'init', '-q');
    fs.writeFileSync(path.join(repo, 'new', 'a.txt'), 'nothing here\n');
    fs.chmodSync(path.join(repo, 'new'), 0o000);
    const r = spawnSync(process.execPath, [SCRIPT, '--untracked', '--root', repo], { env: ENV, encoding: 'utf8' });
    fs.chmodSync(path.join(repo, 'new'), 0o755);
    check('--untracked names a new folder that cannot be opened', r.status === 1 && /new\/\s+unreadable/.test(r.stdout), r.stdout + r.stderr);
  }

  // mainCheckoutOf
  const m = mainCheckoutOf(wt);
  check('mainCheckoutOf: a linked worktree resolves to the main checkout', m && same(m, main), m);
  check('mainCheckoutOf: the main checkout itself gives null', mainCheckoutOf(main) === null, mainCheckoutOf(main));
  check('mainCheckoutOf: a folder that is not a repo gives null', mainCheckoutOf(plain) === null);
  check('mainCheckoutOf: git missing gives null', mainCheckoutOf(wt, { git: () => { throw new Error('ENOENT'); } }) === null);
  check('mainCheckoutOf: old git without --path-format falls back to the relative form', (() => {
    const r = mainCheckoutOf(wt, { git: (args, cwd) => (args.includes('--path-format=absolute') ? (() => { throw new Error('unknown option'); })() : execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()) });
    return r && same(r, main);
  })());

  // denylistLookup from the worktree
  const fromWt = denylistLookup(wt, ENV);
  check('from a worktree, the pack beside the main checkout is found', fromWt.sources.length === 1 && same(fromWt.sources[0][0], packFile), fromWt.sources.map(([s]) => s));
  check('from a worktree, looked names both the worktree and the main checkout places', fromWt.looked.some((l) => l.startsWith(path.join(wt, '..', 'packages'))) && fromWt.looked.some((l) => l.includes(path.join('org', 'packages'))), fromWt.looked);
  check('looked never holds a term', !fromWt.looked.join(' ').includes('zorblaxcorp'));
  check('loadRules from a worktree has the two terms', loadRules(wt, ENV).deny.length === 2, loadRules(wt, ENV).deny.length);
  check('denylistSources keeps its [label, text] shape', denylistSources(wt, ENV).every((s) => Array.isArray(s) && s.length === 2 && typeof s[1] === 'string'));

  // from the main checkout: as before (beside root), not doubled
  const fromMain = denylistSources(main, ENV);
  check('from the main checkout, the pack is found once', fromMain.length === 1 && same(fromMain[0][0], packFile), fromMain.map(([s]) => s));

  // env first
  const envFile = path.join(TMP, 'env-denylist.txt');
  fs.writeFileSync(envFile, 'envonlyterm\n');
  const withEnv = denylistSources(wt, cleanEnv({ LEAK_SCAN_DENYLIST: 'inlineterm', LEAK_SCAN_DENYLIST_FILE: envFile }));
  check('env still wins: the env var, then the env file, then the pack', withEnv.length === 3 && withEnv[0][0] === 'LEAK_SCAN_DENYLIST' && same(withEnv[1][0], envFile) && same(withEnv[2][0], packFile), withEnv.map(([s]) => s));
  const envIsPack = denylistSources(wt, cleanEnv({ LEAK_SCAN_DENYLIST_FILE: packFile }));
  check('the env file and the found pack are the same file: read once', envIsPack.length === 1 && envIsPack[0][0] === packFile, envIsPack.map(([s]) => s));
  const copy = path.join(TMP, 'copy-of-pack.txt');
  fs.copyFileSync(packFile, copy);
  const envIsCopy = denylistSources(wt, cleanEnv({ LEAK_SCAN_DENYLIST_FILE: copy }));
  check('a second file with the same text (another checkout of the pack) counts once', envIsCopy.length === 1 && envIsCopy[0][0] === copy, envIsCopy.map(([s]) => s));

  // no git: behaves as before (only beside root)
  const noGit = denylistLookup(wt, ENV, { git: () => { throw new Error('ENOENT'); } });
  check('no git: the worktree finds nothing, as before', noGit.sources.length === 0, noGit.sources.map(([s]) => s));
  check('no git: looked is only the places beside root', noGit.looked.length === 3, noGit.looked);

  // the versions layout: the core runs from <org>/versions/dodd-core@<v>, and
  // <org>/packages/<pack> is a junction to <org>/versions/<pack>@<v>
  const vorg = path.join(TMP, 'vorg');
  const vroot = path.join(vorg, 'versions');
  const vcore = path.join(vroot, 'dodd-core@1.0.0');
  const vpack = path.join(vroot, 'x@1.0.0');
  fs.mkdirSync(vcore, { recursive: true });
  fs.mkdirSync(vpack, { recursive: true });
  fs.writeFileSync(path.join(vroot, 'state.json'), '{}\n');
  fs.writeFileSync(path.join(vpack, 'leak-denylist.txt'), 'versionsonlyterm\n');
  fs.mkdirSync(path.join(vorg, 'packages'));
  fs.symlinkSync(vpack, path.join(vorg, 'packages', 'x'), 'junction');
  const fromVersions = denylistLookup(vcore, ENV, { git: () => { throw new Error('not a repo'); } });
  check('versions layout: the pack behind the packages/ junction is found from the release folder', fromVersions.sources.length === 1 && fromVersions.sources[0][1].includes('versionsonlyterm'), fromVersions.sources.map(([s]) => s));
  check('versions layout: looked names the org folder\'s packages/', fromVersions.looked.some((l) => l.toLowerCase().startsWith(path.join(fs.realpathSync.native(vorg), 'packages').toLowerCase())), fromVersions.looked);

  // the CLI: from the worktree, the denylist is found and a term is caught
  const run = (args, env = ENV) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
  fs.writeFileSync(path.join(wt, 'leak.md'), 'we work at zorblaxcorp\n');
  git(wt, 'add', 'leak.md');
  const r1 = run(['--root', wt]);
  check('CLI from a worktree: denylist found, term caught (masked), exit 1', r1.status === 1 && /denylist: 2 term\(s\) from leak-denylist\.txt/.test(r1.stdout) && r1.stdout.includes('(denylisted term)') && !r1.stdout.includes('zorblaxcorp'), r1.stdout + r1.stderr);
  check('CLI from a worktree: no warning when a denylist is found', !r1.stderr.includes('WARNING'), r1.stderr);
  const r2 = run(['--root', wt, '--require-denylist', '--only', 'README.md']);
  check('CLI from a worktree: --require-denylist passes', r2.status === 0 && r2.stdout.includes('[leak-scan] clean'), r2.stdout + r2.stderr);

  // nothing found: a warning naming where it looked; --require-denylist still fails
  const r3 = run(['--root', lone]);
  check('CLI with no denylist: still clean on generic rules (exit 0)', r3.status === 0 && r3.stdout.includes('denylist: none found'), r3.stdout + r3.stderr);
  check('CLI with no denylist: warning on stderr names the places and the env var', r3.stderr.includes('WARNING: no org denylist found') && r3.stderr.includes('looked in:') && r3.stderr.includes(path.join('lone', 'packages')) && r3.stderr.includes('LEAK_SCAN_DENYLIST_FILE='), r3.stderr);
  check('CLI with no denylist: the warning is not on stdout', !r3.stdout.includes('WARNING'), r3.stdout);
  const r4 = run(['--root', lone, '--require-denylist']);
  check('CLI with no denylist: --require-denylist exits 1', r4.status === 1 && r4.stderr.includes('--require-denylist: no denylist terms found'), r4.stdout + r4.stderr);
  const r5 = run(['--root', lone], cleanEnv({ LEAK_SCAN_DENYLIST: 'inlineterm' }));
  check('CLI with LEAK_SCAN_DENYLIST (as in CI): no warning, one term', r5.status === 0 && !r5.stderr.includes('WARNING') && r5.stdout.includes('denylist: 1 term(s) from LEAK_SCAN_DENYLIST'), r5.stdout + r5.stderr);

  // --text from a folder that is not a repo: generic rules, the warning, no git noise
  const textFile = path.join(TMP, 'msg.txt');
  fs.writeFileSync(textFile, 'zorblaxcorp\n');
  const r6 = run(['--root', plain, '--text', textFile]);
  check('CLI --text outside a repo: as before, plus the warning, no git error', r6.status === 0 && r6.stdout.includes('denylist: none found') && r6.stderr.includes('WARNING') && !/fatal:/i.test(r6.stderr), r6.stdout + r6.stderr);
  const r7 = run(['--root', wt, '--text', textFile]);
  check('CLI --text from a worktree: the term is caught', r7.status === 1 && /line 1\s+denylist/.test(r7.stdout), r7.stdout + r7.stderr);

  // parseDenylist: comments and directives go before the comma split
  const parsed = parseDenylist([
    '# a comment, with commas, inside',
    '#@cat employer-name, second, third',
    '#@=> example, replacement',
    '   # an indented comment, with a comma',
    'termone',
    'termtwo, termthree',
    '/regex[0-9]+/i',
    '',
  ].join('\r\n'));
  // a comma at the end of a line gave the term before it, not 'term,' (LF, CRLF, a blank line between)
  const terms = (text) => parseDenylist(text).map((r) => r.re.source);
  check('parseDenylist: a trailing comma ends the term, with LF, CRLF and a blank line before the next term', JSON.stringify(terms('termfour,\ntermfive')) === JSON.stringify(['termfour', 'termfive']) && JSON.stringify(terms('termfour,\r\ntermfive\r\n')) === JSON.stringify(['termfour', 'termfive']) && JSON.stringify(terms('termfour,\n\ntermfive,')) === JSON.stringify(['termfour', 'termfive']), [terms('termfour,\ntermfive'), terms('termfour,\r\ntermfive\r\n'), terms('termfour,\n\ntermfive,')]);
  check('parseDenylist: commas inside comments and directives make no terms; real lines still split', JSON.stringify(parsed.map((r) => r.re.source)) === JSON.stringify(['termone', 'termtwo', 'termthree', 'regex[0-9]+']), parsed.map((r) => r.re.source));
  const refusal = (() => { try { parseDenylist('fine\n/zorblaxcorp(/'); return ''; } catch (e) { return `${e.stack} ${e.cause}`; } })();
  check('parseDenylist: a line that is no valid expression is refused without quoting it', /not a valid regular expression/.test(refusal) && !refusal.includes('zorblax'), refusal);

  // parseAllowlist: the entries of .leak-scan-allow.json
  const allow = parseAllowlist(JSON.stringify([{ path: 'a/*.md', rule: 'email', reason: 'x' }, { path: 'b/**', rule: '*', reason: 'y' }]));
  check('parseAllowlist: a rule or * in a matching path is allowed, nothing else', Boolean(allowEntry(allow, 'a/x.md', 'email') && allowEntry(allow, 'b/c/d', 'denylist')) && !allowEntry(allow, 'a/x.md', 'denylist') && !allowEntry(allow, 'a/b/x.md', 'email'));
  const refusedList = (text) => { try { parseAllowlist(text); return false; } catch { return true; } };
  check('parseAllowlist: text that is no list of path, rule and reason is refused', ['{', '{}', '[{"path":"a","rule":"*"}]', '[null]'].every(refusedList));
  fs.writeFileSync(path.join(lone, '.leak-scan-allow.json'), '[{"path":"a.txt","rule":"*"}]');
  const r8 = run(['--root', lone]);
  check('CLI with an allowlist entry without a reason: exit 1, said so', r8.status === 1 && /needs path, rule and reason/.test(r8.stderr), r8.stdout + r8.stderr);

  // --push: the commits of the branch that origin/stage does not have, and the branch name
  const repo = path.join(TMP, 'push', 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const commit = (files, message = 'A change', ...more) => {
    for (const [f, text] of Object.entries(files)) {
      const file = path.join(repo, f);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (text === null) fs.rmSync(file);
      else fs.writeFileSync(file, text);
    }
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', message, ...more);
    return git(repo, 'rev-parse', 'HEAD').slice(0, 7);
  };
  const TERMS = cleanEnv({ LEAK_SCAN_DENYLIST: 'zorblaxcorp\nquuxhost' });
  const heard = [];
  const push = (...more) => {
    const r = run(['--root', repo, '--push', '--require-denylist', ...more], TERMS);
    heard.push(r.stdout, r.stderr);
    return { ...r, lines: r.stdout.split('\n').filter((l) => l.startsWith('  ')).map((l) => l.trim()) };
  };
  const clean = (r) => r.status === 0 && /^\[leak-scan\] clean$/m.test(r.stdout);
  const unread = (r, why) => r.status === 2 && r.stderr.includes('NOT CHECKED') && why.test(r.stderr) && !/clean/.test(r.stdout + r.stderr);
  const start = (branch) => git(repo, 'checkout', '-q', '-b', branch, 'stage');
  git(repo, 'init', '-q', '-b', 'stage');
  commit({ 'README.md': 'hello\n', 'old.md': 'zorblaxcorp\n', '.leak-scan-allow.json': '[{ "path": "fixtures/**", "rule": "denylist", "reason": "invented words" }]' });
  let p = push();
  check('--push without a base: not checked, exit 2', unread(p, /the base is not a fetched branch/), p);
  git(repo, 'update-ref', 'refs/remotes/origin/stage', 'stage');
  start('feat/fine');
  commit({ 'a.md': 'a\n', 'fixtures/x.txt': 'quuxhost\n' });
  p = push();
  check('--push on a clean branch: clean, without what the base has already and with the allowlist', clean(p) && /push: 1 commit\(s\) that [0-9a-f]{7} does not have, with 2 file version\(s\)/.test(p.stdout), p);
  git(repo, 'checkout', '-q', 'stage');
  commit({ 'fixtures/y.txt': 'zorblaxcorp\n', 'c.md': 'c\n' });
  git(repo, 'update-ref', 'refs/remotes/origin/stage', 'stage');
  git(repo, 'checkout', '-q', 'feat/fine');
  git(repo, '-c', 'user.name=GitHub', '-c', `user.email=noreply@${'github.com'}`, 'merge', '-q', '--no-edit', 'stage');
  p = push();
  check('--push after a merge of the base, made by GitHub: clean, and the files of the other side are not read', clean(p) && /2 commit\(s\).* 2 file version\(s\)/.test(p.stdout), p);
  start('feat/keys');
  const keyed = commit({ 'k.txt': `${KEY_SAMPLES.map(([, , key]) => `const k = "${key}";`).join('\n')}\n${NO_KEYS.join('\n')}\n` });
  p = push();
  const lineOf = (l) => /:(\d+) {2}(\S+)/.exec(l)?.slice(1).join(' ');
  check('--push finds every kind of key in a file, by its line, and nothing in texts that only look like keys', p.status === 1 && p.lines.every((l) => l.startsWith(`k.txt@${keyed}:`)) && p.lines.map(lineOf).sort().join() === KEY_SAMPLES.map(([rule], i) => `${i + 1} ${rule}`).sort().join(), p.lines);
  check('--push prints no key', !KEY_SAMPLES.some(([, , key]) => (p.stdout + p.stderr).includes(key.slice(0, 12))));
  start('feat/earlier');
  const added = commit({ 'docs/a.md': 'one\nzorblaxcorp\n' });
  const blob = git(repo, 'rev-parse', 'HEAD:docs/a.md').trim();
  commit({ 'docs/a.md': 'one\ntwo\n' });
  p = push();
  check('--push finds a listed word in an earlier commit, with file, commit and line', p.status === 1 && p.lines.join() === `docs/a.md@${added}:2  denylist  (denylisted term)`, p);
  const object = path.join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2));
  fs.renameSync(object, path.join(TMP, 'object'));
  p = push();
  check('--push with an object that is missing: not checked, and the file is named', unread(p, /could not read the commits completely \(docs\/a\.md\)/), p);
  fs.renameSync(path.join(TMP, 'object'), object);
  start('feat/names');
  const named = commit({ 'a.md': 'a\n', 'docs/zorblaxcorp-plan.md': 'x\n' });
  commit({ 'docs/zorblaxcorp-plan.md': null, 'docs/plan.md': 'x\n' });
  p = push();
  check('--push finds a listed word in an earlier file name, and does not print the name', p.status === 1 && p.lines.join() === `the name of file 2 of commit ${named}  denylist  (denylisted term)` && !p.stdout.includes('-plan'), p);
  start('feat/people');
  const said = commit({ 'a.md': 'a\n' }, 'Title\n\nseen at quuxhost', '--author', 'Zorblaxcorp Bot <bot@example.com>');
  p = push();
  check('--push finds a listed word in a message and in a name', p.status === 1 && p.lines.map((l) => l.split('  ')[0]).join() === `the author of commit ${said},the message of commit ${said}:3`, p);
  start('feat/address');
  const sent = commit({ 'a.md': 'a\n' }, 'A change', '--author', `Bot <bot@${'zorblaxcorp'}.test>`);
  p = push();
  check('--push finds an address, and does not print it', p.status === 1 && p.lines.sort().join() === ['denylist  (denylisted term)', 'email  (an address)'].map((l) => `the author of commit ${sent}  ${l}`).join(), p);
  start('feat/zorblaxcorp-login');
  p = push();
  check('--push finds a listed word in the branch name, and does not print the name', p.status === 1 && p.lines.join() === 'the name of the branch  denylist  (denylisted term)' && !p.stdout.includes('login'), p);
  start('feat/merging');
  commit({ 'e.md': 'e\n' });
  git(repo, 'checkout', '-q', 'stage');
  commit({ 'f.md': 'f\n', 'old.md': 'fine\n' });
  git(repo, 'update-ref', 'refs/remotes/origin/stage', 'stage');
  git(repo, 'checkout', '-q', 'feat/merging');
  git(repo, 'merge', '-q', '--no-commit', '--no-ff', 'stage');
  const merged = commit({ 'f.md': 'f\nzorblaxcorp\n' }, 'Take in stage');
  p = push();
  check('--push reads what somebody changed while merging', p.status === 1 && p.lines.join() === `f.md@${merged}:2  denylist  (denylisted term)`, p);
  const kept = commit({ 'f.md': 'f\n', 'old.md': 'zorblaxcorp\n' }, 'Take in stage', '--amend');
  p = push();
  check('--push reads an old version that a merge kept', p.status === 1 && p.lines.join() === `old.md@${kept}:1  denylist  (denylisted term)`, p);
  git(repo, 'update-ref', 'refs/remotes/origin/other', git(repo, 'commit-tree', '-m', 'Other', 'stage^{tree}').trim());
  check('--push with a base that has nothing in common: not checked', unread(push('--base', 'origin/other'), /no common commit/));
  check('--push with a local branch as the base, or a name no remote has: not checked', ['feat/merging', 'stage', 'refs/heads/stage', 'HEAD', 'origin/nowhere'].every((b) => unread(push('--base', b), /the base is not a fetched branch/)));
  git(repo, 'update-ref', 'refs/remotes/origin/merging', 'feat/merging');
  check('--push --base takes another branch of the remote', clean(push('--base', 'origin/merging')));
  start('feat/large');
  commit({ 'large.txt': 'a'.repeat((10 << 20) + 1) });
  p = push();
  check('--push over a limit: not checked', unread(p, /size or count limit/), p);
  git(repo, 'checkout', '-q', '--detach');
  p = push();
  check('--push without a branch: not checked', unread(p, /no branch is checked out/), p);
  check('--push takes no other mode, and --base needs --push', [['--push', '--history'], ['--push', '--only', 'a/'], ['--push', '--text', textFile], ['--push', '--base'], ['--base', 'origin/stage']].every((a) => {
    const r = run(['--root', repo, ...a], TERMS);
    return r.status === 2 && r.stdout === '' && /usage/.test(r.stderr);
  }));
  check('an argument that is not known: exit 2, nothing is read and it is not printed', [['--pusch'], ['--push', '--bse', 'origin/stage'], ['quuxhost'], ['--text', textFile, '--all']].every((a) => {
    const r = run(['--root', repo, ...a], TERMS);
    return r.status === 2 && r.stdout === '' && /unknown argument/.test(r.stderr) && !r.stderr.includes('quuxhost');
  }));
  check('--push prints no listed word, no branch and no folder', heard.length > 20 && !/zorblax|quuxhost|feat\/|leak-scan-selftest-/i.test(heard.join('')));
} finally {
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch {
    /* a Windows file lock: the temp folder is left behind */
  }
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
