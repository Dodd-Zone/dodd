#!/usr/bin/env node
// Self-test for ops/scripts/ci-local.mjs and lib/ci-commands.mjs: the list is
// exactly ci.yml's `- run:` lines minus `pnpm install`, release.mjs uses the same
// list, and the runner's --from / --skip / --keep-going / --no-leak-scan on a
// fixture checkout (temp folder, no network).
//
//   node ops/scripts/ci-local.selftest.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ciCommands, parseCiCommands } from './lib/ci-commands.mjs';
import { createScratch } from './lib/scratch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SCRIPT = path.join(HERE, 'ci-local.mjs');

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail)}` : ''}`);
  }
};

// --- the list equals ci.yml (read here line by line, not with the lib's regex)
const ciText = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
const expected = [];
for (const line of ciText.split(/\r?\n/)) {
  const t = line.trim();
  if (!t.startsWith('- run: ')) continue;
  const cmd = t.slice('- run: '.length).trim();
  if (cmd.startsWith('pnpm install')) continue;
  expected.push(cmd);
}
const env = { ...process.env };
delete env.LEAK_SCAN_DENYLIST;
const list = spawnSync(process.execPath, [SCRIPT, '--list'], { cwd: ROOT, encoding: 'utf8', env });
const listed = list.stdout.split(/\r?\n/).filter(Boolean);
check('--list exits 0', list.status === 0, list.stderr);
check('--list equals the - run: lines of ci.yml minus pnpm install', JSON.stringify(listed) === JSON.stringify(expected), { listed, expected });
check('the list has typecheck and the selftests, no install', listed.includes('pnpm -r typecheck') && listed.includes('node ops/scripts/ci-local.selftest.mjs') && listed.length >= 20 && !listed.some((c) => /pnpm install/.test(c)), listed.length);
check('ciCommands(ROOT) is the same list', JSON.stringify(ciCommands(ROOT)) === JSON.stringify(expected));

// --- release.mjs replays the same list (no private copy of the parsing)
const releaseSrc = fs.readFileSync(path.join(HERE, 'release.mjs'), 'utf8');
check('release.mjs takes its commands from lib/ci-commands.mjs', /from '\.\/lib\/ci-commands\.mjs'/.test(releaseSrc) && !/matchAll\(\/\^\\s\*- run:/.test(releaseSrc));

// --- the parser
const parsed = parseCiCommands('jobs:\n  a:\n    steps:\n      - uses: x@v4\n      - run: pnpm install --frozen-lockfile\n      - run: node a.mjs\n      - name: block\n        run: |\n          echo no\n      - run:   pnpm --filter @x/y selftest  \r\n');
check('parseCiCommands: single-line - run: steps only, trimmed, install dropped', JSON.stringify(parsed) === JSON.stringify(['node a.mjs', 'pnpm --filter @x/y selftest']), parsed);
check('parseCiCommands: empty text gives no commands', parseCiCommands('').length === 0);

// --- the runner, on a fixture checkout
const scratch = createScratch('ci-local-selftest');
const tmp = scratch.dir;
const put = (f, text) => {
  fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
  fs.writeFileSync(path.join(tmp, f), text);
};
put('.github/workflows/ci.yml', 'jobs:\n  checks:\n    steps:\n      - run: pnpm install --frozen-lockfile\n      - run: node one.mjs\n      - run: node two.mjs\n      - run: node three.mjs\n');
for (const [name, code] of [['one', 0], ['two', 'process.env.TWO_FAIL ? 3 : 0'], ['three', 0]]) {
  put(`${name}.mjs`, `import fs from 'node:fs';\nfs.appendFileSync('ran.txt', '${name}\\n');\nprocess.exit(${code});\n`);
}
const ran = () => {
  const f = path.join(tmp, 'ran.txt');
  const out = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : [];
  fs.rmSync(f, { force: true });
  return out.join(',');
};
const run = (args, extra = {}) => {
  const e = { ...env, ...extra };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  const r = spawnSync(process.execPath, [SCRIPT, '--dir', tmp, ...args], { cwd: tmp, encoding: 'utf8', env: e });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, ran: ran() };
};

let r = run(['--no-leak-scan']);
check('all pass: exit 0, every command in order, install not run', r.status === 0 && r.ran === 'one,two,three' && !/pnpm install/.test(r.out.replace(/ci\.yml/g, '')), r);
check('all pass: the summary counts 3 run, 3 passed', /3 CI commands, 3 run, 3 passed, 0 failed, 0 skipped; leak scan not run \(--no-leak-scan\)/.test(r.out), r.out);

r = run(['--no-leak-scan'], { TWO_FAIL: '1' });
check('a failure stops the run: exit 1, three not run', r.status === 1 && r.ran === 'one,two', r);
check('a failure prints the resume command with --from 2', /resume: node ops\/scripts\/ci-local\.mjs .*--from 2/.test(r.out) && /failed: \[2\] node two\.mjs/.test(r.out), r.out);

r = run(['--no-leak-scan', '--keep-going'], { TWO_FAIL: '1' });
check('--keep-going runs everything and still exits 1', r.status === 1 && r.ran === 'one,two,three' && /3 run, 2 passed, 1 failed/.test(r.out), r);

r = run(['--no-leak-scan', '--from', '2']);
check('--from 2 skips the first command', r.status === 0 && r.ran === 'two,three' && /1 skipped/.test(r.out), r);

r = run(['--no-leak-scan', '--skip', 'two', '--skip', 'one']);
check('--skip leaves out every matching command', r.status === 0 && r.ran === 'three' && /2 skipped/.test(r.out), r);

r = run(['--from', '9', '--no-leak-scan']);
check('--from past the end is a usage error (exit 2)', r.status === 2 && r.ran === '', r);
r = run(['--bogus']);
check('an unknown argument is a usage error (exit 2)', r.status === 2 && r.ran === '', r);

// The leak scan reads tracked files: make the fixture a git repo with a denylisted term.
const git = (...a) => execFileSync('git', a, { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q');
put('notes.txt', 'mentions zz-cilocal-term-zz here\n');
git('add', '-A');
r = run([], { LEAK_SCAN_DENYLIST: 'zz-cilocal-term-zz', LEAK_SCAN_DENYLIST_FILE: undefined });
check('the leak scan runs after the commands and fails the run on a finding', r.status === 1 && r.ran === 'one,two,three' && /leak scan FAILED/.test(r.out), r.out);
fs.writeFileSync(path.join(tmp, 'notes.txt'), 'nothing to see\n');
git('add', '-A');
r = run([], { LEAK_SCAN_DENYLIST: 'zz-cilocal-term-zz', LEAK_SCAN_DENYLIST_FILE: undefined });
check('a clean leak scan (with a denylist) passes', r.status === 0 && /leak scan clean/.test(r.out), r.out);

// No denylist anywhere (the fixture is in the temp folder, no env): the scan is skipped with a warning and the run passes;
// asking for one, or pointing the env at one that gives no terms, still fails it.
r = run([], { LEAK_SCAN_DENYLIST: undefined, LEAK_SCAN_DENYLIST_FILE: undefined });
check('no denylist and none asked for: the leak scan is skipped with a warning and the run passes', r.status === 0 && /WARNING: no org denylist found, so the leak scan is skipped/.test(r.out) && /leak scan skipped \(no org denylist found\)/.test(r.out) && r.ran === 'one,two,three', r.out);
r = run(['--require-denylist'], { LEAK_SCAN_DENYLIST: undefined, LEAK_SCAN_DENYLIST_FILE: undefined });
check('--require-denylist with none found fails the scan', r.status === 1 && /leak scan FAILED/.test(r.out), r.out);
r = run([], { LEAK_SCAN_DENYLIST: undefined, LEAK_SCAN_DENYLIST_FILE: path.join(tmp, 'no-such-denylist.txt') });
check('LEAK_SCAN_DENYLIST_FILE set to an unreadable file fails the scan, not a skip', r.status === 1 && /leak scan FAILED/.test(r.out) && !/leak scan skipped/.test(r.out), r.out);
r = run(['--no-leak-scan'], { LEAK_SCAN_DENYLIST: undefined, LEAK_SCAN_DENYLIST_FILE: undefined });
check('--no-leak-scan is still "not run (--no-leak-scan)"', r.status === 0 && /leak scan not run \(--no-leak-scan\)/.test(r.out), r.out);

// Use the actual CLI with a fixture whose workflow has independent group gates.
git('config', 'user.name', 'Fixture');
git('config', 'user.email', 'fixture@example.org');
git('config', 'commit.gpgsign', 'false');
git('config', 'core.quotepath', 'true');
put('.github/workflows/ci.yml', [
  'jobs:',
  '  checks:',
  '    steps:',
  '      - run: node one.mjs',
  '      - run: node two.mjs',
  '        timeout-minutes: 5',
  "        if: contains(env.CI_GROUPS, 'scripts')",
  '      - run: node three.mjs',
  "        if: contains(env.CI_GROUPS, 'hooks')",
].join('\n'));
put('.gitignore', 'ignored.txt\n');
put('docs/guide.md', '# Guide\n');
put('migrations/example.mjs', '// start\n');
git('add', '-A');
git('commit', '-qm', 'Fixture base');
git('update-ref', 'refs/remotes/origin/stage', 'HEAD');
const runChanged = (...extra) => run(['--changed', '--no-leak-scan', ...extra]);
// Compare working-tree selection with the hosted entry point on the same paths.
const hostedGroups = () => {
  const base = String(git('rev-parse', 'HEAD')).trim();
  const tree = String(git('write-tree')).trim();
  const head = String(git('commit-tree', tree, '-p', base, '-m', 'Fixture diff')).trim();
  const selected = spawnSync(process.execPath, [path.join(HERE, 'ci-select.mjs')], {
    cwd: tmp, encoding: 'utf8', env: { ...env, EVENT: 'pull_request', BASE: base, HEAD: head, GITHUB_OUTPUT: '' },
  });
  return selected.status === 0 ? /^groups=(.*)$/m.exec(selected.stdout)?.[1].trim() : undefined;
};
r = runChanged();
check('clean tree selects nothing and exits successfully', r.status === 0 && !r.ran && r.out.includes('no changed paths'), r);

put('docs/guide.md', '# New guide\n');
put('ignored.txt', 'ignored\n');
r = runChanged();
check('docs-only change runs no commands, ignoring Git-ignored files', r.status === 0 && !r.ran && r.out.includes('changed paths do not affect self-tests'), r);

const unicodeDoc = 'docs/naïve.md';
put(unicodeDoc, '# Unicode filename\n');
git('add', unicodeDoc);
r = runChanged();
const stagedGroups = hostedGroups();
check('a staged non-ASCII docs path selects no checks in either selector',
  r.status === 0 && !r.ran && r.out.includes('changed paths do not affect self-tests') && stagedGroups === 'none', { local: r, hosted: stagedGroups });
git('restore', '--staged', unicodeDoc);
fs.rmSync(path.join(tmp, unicodeDoc));

put('migrations/example.mjs', '// unstaged\n');
r = runChanged();
check('unstaged migration script selects the scripts gate and skips hooks with a reason', r.status === 0 && r.ran === 'one,two' && r.out.includes('selected scripts, dashboard') && r.out.includes('hooks group not selected'), r);
git('add', 'migrations/example.mjs');
put('migrations/example.mjs', '// start\n');
r = runChanged();
check('staged edits count even where unstaged edits undo the staged bytes', r.status === 0 && r.ran === 'one,two', r);
git('restore', '--staged', 'migrations/example.mjs');

const untrackedScript = 'migrations/naïve example.mjs';
put(untrackedScript, '// untracked\n');
r = runChanged();
git('add', untrackedScript);
const untrackedGroups = hostedGroups();
check('an untracked non-ASCII path with a space selects the same groups as the hosted diff',
  r.status === 0 && r.ran === 'one,two' && r.out.includes('selected scripts, dashboard') && untrackedGroups === 'scripts dashboard',
  { local: r, hosted: untrackedGroups });
git('restore', '--staged', untrackedScript);
fs.rmSync(path.join(tmp, untrackedScript));

put('ops/scripts/new.mjs', '// shared script\n');
r = runChanged();
check('a shared ops script selects every CI group', r.status === 0 && r.ran === 'one,two,three' && r.out.includes('selected packages, hooks, scripts, dashboard'), r);
fs.rmSync(path.join(tmp, 'ops', 'scripts', 'new.mjs'));

git('mv', 'migrations/example.mjs', 'docs/example.md');
git('commit', '-qm', 'Move example into docs');
r = runChanged();
check('a rename into docs includes the old script path', r.status === 0 && r.ran === 'one,two', r);
r = runChanged('--base', 'HEAD');
check('an explicit base can exclude the earlier rename', r.status === 0 && !r.ran && r.out.includes('changed paths do not affect self-tests'), r);
r = runChanged('--base', 'unknown-ref');
check('an invalid base fails before running any command', r.status === 1 && !r.ran && r.out.includes('could not select checks against unknown-ref'), r);

r = run(['--list', '--changed', '--base', 'HEAD~1']);
check('changed --list prints only the selected commands without running them', r.status === 0 && !r.ran && r.out.trim().replace(/\r/g, '') === 'node one.mjs\nnode two.mjs', r);

const workflow = '.github/workflows/ci.yml';
put(workflow, fs.readFileSync(path.join(tmp, workflow), 'utf8').replace("contains(env.CI_GROUPS, 'hooks')", '${{ always() }}'));
r = runChanged();
check('an unsupported workflow gate fails before running any command', r.status === 1 && !r.ran && r.out.includes('unsupported CI gate'), r);

scratch.remove();
console.log(`${passed}/${passed + failed} ci-local checks passed`);
process.exit(failed ? 1 : 0);
