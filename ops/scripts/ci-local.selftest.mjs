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
const logs = createScratch('ci-local-selftest-logs'); // the stand-in changelog script logs here, outside the fixture checkout
env.CHANGELOG_LOG = path.join(logs.dir, 'changelog.txt');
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
// The base's path map (the real one) and a stand-in for the changelog job's script: it records its arguments.
put('.github/path-map.json', fs.readFileSync(path.join(ROOT, '.github', 'path-map.json'), 'utf8'));
put('ops/scripts/changelog-check.mjs', "import fs from 'node:fs';\nfs.appendFileSync(process.env.CHANGELOG_LOG, process.argv.slice(2).join(' ') + '\\n');\nprocess.exit(process.env.CHANGELOG_FAIL ? 1 : 0);\n");
put('docs/guide.md', '# Guide\n');
put('migrations/example.mjs', '// start\n');
git('add', '-A');
git('commit', '-qm', 'Fixture base');
git('update-ref', 'refs/remotes/origin/stage', 'HEAD');
git('remote', 'add', 'origin', 'https://invalid.invalid/fixture.git');
git('commit', '--allow-empty', '-qm', 'Branch tip'); // origin/stage is behind HEAD, as for a branch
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
git('commit', '--allow-empty', '-qm', 'Later tip');
const sha = (rev) => String(git('rev-parse', rev)).trim();
r = runChanged('--base', sha('HEAD~1'));
check('an explicit base can exclude the earlier rename', r.status === 0 && !r.ran && r.out.includes('changed paths do not affect self-tests'), r);
check('the resolved base commit is printed', r.out.includes(`base ${sha('HEAD~1')} is ${sha('HEAD~1')};`), r.out);
r = runChanged('--base', 'unknown-ref');
check('an invalid base fails before running any command', r.status === 1 && !r.ran && r.out.includes('could not select checks against unknown-ref'), r);

r = run(['--list', '--changed', '--base', sha('HEAD~2')]);
check('changed --list prints only the selected commands without running them', r.status === 0 && !r.ran && r.out.trim().replace(/\r/g, '').split('\n').slice(-2).join('\n') === 'node one.mjs\nnode two.mjs', r);

// --- the base is resolved explicitly (round 2)
// Other remotes' tracking refs exist but are not accepted.
git('update-ref', 'refs/remotes/upstream/stage', 'HEAD~2');
for (const spec of ['HEAD', 'HEAD~1', 'HEAD^', 'refs/tags/never', 'stage', 'upstream/stage', 'refs/remotes/upstream/stage']) {
  r = runChanged('--base', spec);
  check(`--base ${spec} is refused as an accepted form (origin/<name> or a full commit id only)`, r.status === 1 && !r.ran && r.out.includes(`cannot resolve --base ${spec}`), r);
}
// A fresh branch at its base with uncommitted edits (--base is HEAD's own commit id), and a branch behind a fetched base.
{
  // A tag (and a branch) literally named refs/remotes/origin/ghost, with no such remote-tracking ref: neither is the base.
  git('tag', 'refs/remotes/origin/ghost', sha('HEAD'));
  r = runChanged('--base', 'refs/remotes/origin/ghost');
  const viaTag = r.status;
  git('tag', '-d', 'refs/remotes/origin/ghost');
  git('branch', 'refs/remotes/origin/ghost', sha('HEAD'));
  r = runChanged('--base', 'refs/remotes/origin/ghost');
  const viaBranch = r.status;
  git('branch', '-D', 'refs/remotes/origin/ghost');
  check('a tag or a branch named refs/remotes/origin/<x> does not stand in for a missing remote-tracking ref (show-ref --verify)', viaTag !== 0 && viaBranch !== 0 && /cannot resolve --base/.test(r.out + (r.err ?? '')), { viaTag, viaBranch, r });
}
put('migrations/example4.mjs', '// uncommitted\n');
r = runChanged('--base', sha('HEAD'));
check('a base whose commit id is HEAD works: the uncommitted and untracked edits are what is checked', r.status === 0 && r.ran === 'one,two' && /selected scripts, dashboard from \d+ changed path/.test(r.out), r);
fs.rmSync(path.join(tmp, 'migrations', 'example4.mjs'));
git('tag', 'a-tag', 'HEAD~2');
r = runChanged('--base', 'a-tag');
git('tag', '-d', 'a-tag');
check('a bare tag name is not accepted as a base', r.status === 1 && /cannot resolve --base a-tag/.test(r.out), r);
git('tag', 'abcdef1', 'HEAD~2');
r = runChanged('--base', 'abcdef1');
git('tag', '-d', 'abcdef1');
check('a tag named like a short commit id is not accepted', r.status === 1 && /cannot resolve --base abcdef1/.test(r.out), r);
git('tag', 'v-base', 'HEAD~2');
r = runChanged('--base', 'refs/tags/v-base');
git('tag', '-d', 'v-base');
check('refs/tags/<name> is not accepted', r.status === 1 && /cannot resolve --base refs\/tags\/v-base/.test(r.out), r);
git('branch', 'old-base', 'HEAD~2');
r = runChanged('--base', 'old-base');
check('a local branch is not accepted', r.status === 1 && /cannot resolve --base old-base/.test(r.out), r);
r = runChanged('--base', 'refs/heads/old-base');
git('branch', '-q', '-D', 'old-base');
check('refs/heads/<name> is not accepted', r.status === 1 && /cannot resolve --base refs\/heads\/old-base/.test(r.out), r);
r = runChanged('--base', sha('HEAD~2'));
check('a full commit id that is an ancestor of HEAD is accepted', r.status === 0 && r.out.includes(`base ${sha('HEAD~2')} is ${sha('HEAD~2')};`), r);
r = runChanged('--base', sha('HEAD~2').slice(0, 10));
check('a short commit id is not accepted', r.status === 1 && /cannot resolve --base/.test(r.out), r);
r = runChanged('--base', 'refs/remotes/origin/stage');
git('update-ref', '-d', 'refs/remotes/upstream/stage');
check('refs/remotes/<remote>/<name> is accepted', r.status === 0 && r.out.includes(`is ${sha('refs/remotes/origin/stage')};`), r);

const mapFile0 = path.join(tmp, '.github', 'path-map.json');
// A base is named as a remote-tracking ref: a bare commit id that is not an ancestor of HEAD is refused.
let trackedBases = 0;
const trackAs = (commit) => {
  const name = `fake-${++trackedBases}`;
  git('update-ref', `refs/remotes/origin/${name}`, commit);
  return `origin/${name}`;
};
const commitOn = (parent) => trackAs(String(git('commit-tree', `${parent}^{tree}`, '-p', parent, '-m', 'A child of the parent')).trim());
// A commit built from HEAD~1 (the rename commit) with another tree: a sibling of HEAD, so a base that has moved on.
const fakeBase = ({ map, extra = {} }) => {
  const add = (mode, content, file) => {
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: tmp, input: content, encoding: 'utf8' }).trim();
    git('update-index', '--add', '--cacheinfo', `${mode},${blob},${file}`);
  };
  if (map === null) git('update-index', '--force-remove', '.github/path-map.json');
  else if (map) add(map[0], map[1], '.github/path-map.json');
  for (const [file, content] of Object.entries(extra)) add('100644', content, file);
  const tree = String(git('write-tree')).trim();
  git('read-tree', 'HEAD'); // the index is back to HEAD
  return trackAs(String(git('commit-tree', tree, '-p', 'HEAD~1', '-m', 'A base that moved on')).trim());
};
{
  // A tag named like the remote-tracking ref, on a commit whose map selects nothing for migrations: it must not stand in.
  const narrowed = JSON.parse(fs.readFileSync(mapFile0, 'utf8'));
  narrowed.rules.find((x) => x.id === 'migrations').groups = [];
  git('tag', 'origin/stage', fakeBase({ map: ['100644', JSON.stringify(narrowed)] }));
  put('migrations/example3.mjs', '// change\n');
  r = runChanged();
  git('tag', '-d', 'origin/stage');
  fs.rmSync(path.join(tmp, 'migrations', 'example3.mjs'), { force: true });
  check('a tag named like the remote-tracking ref does not stand in for it, nor does its map', r.status === 0 && r.ran === 'one,two' && r.out.includes(`base origin/stage is ${sha('refs/remotes/origin/stage')};`), r);
}
put('migrations/example4.mjs', '// uncommitted\n');
r = runChanged('--base', commitOn(sha('HEAD')));
check('a base that is ahead of HEAD (a branch behind a fetched base) works: the merge base is HEAD, the uncommitted edits count', r.status === 0 && r.ran === 'one,two' && /changed paths since the merge base/.test(r.out), r);
fs.rmSync(path.join(tmp, 'migrations', 'example4.mjs'));
r = runChanged('--base', sha('refs/remotes/origin/fake-1'));
check('a full commit id of a commit that is not an ancestor of HEAD is a base (the paths come from the merge base)', r.status === 0 && /changed paths since the merge base/.test(r.out), r);
r = runChanged('--base', trackAs(String(git('commit-tree', String(git('hash-object', '-t', 'tree', '-w', '--stdin')).trim(), '-m', 'Unrelated history')).trim()));
check('a base that shares no history with HEAD is refused', r.status === 1 && !r.ran && /shares no history/.test(r.out), r);
r = runChanged('--base', fakeBase({ extra: { 'migrations/base-only.mjs': '// only in the base\n' } }));
check('paths are taken from the merge base, not the base tip: what only the base changed does not count', r.status === 0 && !r.ran && r.out.includes('changed paths do not affect self-tests') && !/selected scripts/.test(r.out), r);

// --- the map is the base's, never the working tree's
const mapFile = path.join(tmp, '.github', 'path-map.json');
const realMap = fs.readFileSync(mapFile, 'utf8');
put('.github/path-map.json', '{ not json');
r = runChanged();
check('a corrupt working-tree map is not read: the base map selects, and the edit itself selects every group', r.status === 0 && r.ran === 'one,two,three' && /self-protected paths select every group: ".github\/path-map.json"/.test(r.out), r);
put('.github/path-map.json', realMap);
{
  // A base with another map: migrations select no group there (the real map selects scripts and dashboard).
  const variant = JSON.parse(realMap);
  variant.rules.find((x) => x.id === 'migrations').groups = [];
  const variantBase = fakeBase({ map: ['100644', JSON.stringify(variant)] });
  put('migrations/example2.mjs', '// change\n');
  r = runChanged('--base', variantBase);
  check('the groups come from the map committed at the base', r.status === 0 && !r.ran && r.out.includes('changed paths do not affect self-tests'), r);
  r = runChanged();
  check('and the real base map selects them (the control)', r.status === 0 && r.ran === 'one,two', r);
  fs.rmSync(path.join(tmp, 'migrations', 'example2.mjs'), { force: true });
}
put('docs/guide.md', '# Changed again\n');
r = runChanged('--base', fakeBase({ map: null }));
check('a base with no path map selects every group', r.status === 0 && r.ran === 'one,two,three' && /has no path map, so every group is selected/.test(r.out), r);
git('checkout', '-q', '--', 'docs/guide.md');

// A base whose map is a symlink in the tree, or not JSON, fails closed (no commit is checked out: a tree entry is enough).
r = runChanged('--base', fakeBase({ map: ['120000', 'elsewhere/map.json'] }));
check('a base whose map is a symlink in the tree fails closed', r.status === 1 && !r.ran && /is not a regular file \(mode 120000\)/.test(r.out), r);
r = runChanged('--base', fakeBase({ map: ['100644', '{ not json'] }));
check('a base whose map is not JSON fails closed', r.status === 1 && !r.ran && /is not valid JSON/.test(r.out), r);
{
  // A base map that has no `hooks` group: the step gated on it must run, never be skipped for a group the base cannot name.
  const old = JSON.parse(realMap);
  old.groups = old.groups.filter((g) => g !== 'hooks');
  for (const x of old.rules) x.groups = x.groups.filter((g) => g !== 'hooks');
  const oldBase = fakeBase({ map: ['100644', JSON.stringify(old)] });
  put('docs/guide.md', '# Another edit\n');
  r = runChanged('--base', oldBase);
  git('checkout', '-q', 'HEAD', '--', 'docs/guide.md');
  check('a step gated on a group the base map does not declare still runs', r.status === 0 && r.ran === 'one,three' && !/hooks group not selected/.test(r.out), r);
}

// --- symlink, submodule and mode changes select every group, whatever their path (round 2 of C2b, item 5)
{
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: tmp, input: 'guide.md', encoding: 'utf8' }).trim();
  const typeRun = () => runChanged('--base', sha('HEAD~1'));
  r = typeRun();
  check('control: with only doc edits against the same base nothing is selected', r.status === 0 && !r.ran && !/symlink, submodule or mode/.test(r.out), r);
  git('update-index', '--add', '--cacheinfo', `120000,${blob},docs/link`);
  r = typeRun();
  git('reset', '-q');
  check('a staged symlink under docs/ selects every group and says so', r.status === 0 && r.ran === 'one,two,three' && /symlink, submodule or mode changes select every group: "docs\/link"/.test(r.out), r);
  git('update-index', '--add', '--cacheinfo', `160000,${sha('HEAD')},docs/sub`);
  r = typeRun();
  git('reset', '-q');
  check('a staged submodule under docs/ selects every group', r.status === 0 && r.ran === 'one,two,three', r);
  git('update-index', '--chmod=+x', 'docs/guide.md');
  r = typeRun();
  git('reset', '-q');
  check('a staged mode change of a doc selects every group', r.status === 0 && r.ran === 'one,two,three' && /"docs\/guide.md"/.test(r.out), r);
  let linked = true;
  try {
    fs.symlinkSync(path.join(tmp, 'docs', 'guide.md'), path.join(tmp, 'docs', 'ulink'), 'file');
  } catch {
    linked = false; // creating a symlink needs a privilege on some Windows setups
    console.log('note: no symlink privilege here, so the untracked-symlink check ran only where CI can create one');
  }
  if (linked) {
    r = typeRun();
    fs.rmSync(path.join(tmp, 'docs', 'ulink'), { force: true });
    check('an untracked symlink under docs/ selects every group', r.status === 0 && r.ran === 'one,two,three' && /"docs\/ulink"/.test(r.out), r);
  }
  if (linked) {
    // A tracked doc replaced by a symlink in the working tree: an unstaged type change.
    fs.rmSync(path.join(tmp, 'docs', 'guide.md'));
    fs.symlinkSync(path.join(tmp, 'docs', 'example.md'), path.join(tmp, 'docs', 'guide.md'), 'file');
    r = typeRun();
    fs.rmSync(path.join(tmp, 'docs', 'guide.md'));
    git('checkout', '-q', '--', 'docs/guide.md');
    check('an unstaged type change (a doc replaced by a symlink) selects every group', r.status === 0 && r.ran === 'one,two,three' && /"docs\/guide.md"/.test(r.out), r);
  }
  fs.mkdirSync(path.join(tmp, 'docs', 'nested'));
  execFileSync('git', ['init', '-q'], { cwd: path.join(tmp, 'docs', 'nested') });
  fs.writeFileSync(path.join(tmp, 'docs', 'nested', 'x.md'), 'x\n');
  r = typeRun();
  fs.rmSync(path.join(tmp, 'docs', 'nested'), { recursive: true, force: true });
  check('an untracked repository under docs/ (a submodule in the making) selects every group', r.status === 0 && r.ran === 'one,two,three' && /"docs\/nested\/"/.test(r.out), r);
  r = typeRun();
  check('and the control is clean again afterwards', r.status === 0 && !r.ran, r);
}

// --- the always-run checks join --changed: changelog and PR text
const noDeny = { LEAK_SCAN_DENYLIST: undefined, LEAK_SCAN_DENYLIST_FILE: undefined };
const changelogLog = () => {
  const file = env.CHANGELOG_LOG;
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  fs.rmSync(file, { force: true });
  return text;
};
changelogLog();
r = run(['--changed', '--no-leak-scan', '--base', sha('HEAD~1')], noDeny);
check('--changed runs the changelog check against the base, and says so', r.status === 0 && changelogLog() === `--base ${sha('HEAD~1')}` && /changelog ok/.test(r.out), r);
check('the PR text scan says it did not run without --pr-text', /PR text not run \(pass --pr-text <file>/.test(r.out), r.out);
r = runChanged('--base', sha('HEAD~1'));
check('a docs-only change still runs the changelog check', r.status === 0 && !r.ran && changelogLog() === `--base ${sha('HEAD~1')}`, r);
r = runChanged();
changelogLog();
r = run(['--changed', '--no-leak-scan'], { CHANGELOG_FAIL: '1' });
check('a failing changelog check fails the run and is listed', r.status === 1 && /failed: changelog check --base [0-9a-f]{40}/.test(r.out) && /changelog FAILED/.test(r.out), r);
changelogLog();
r = run(['--no-leak-scan']);
check('without --changed the changelog check does not run', r.status === 0 && changelogLog() === '', r);
fs.writeFileSync(path.join(tmp, 'pr-text.md'), 'Fix the selector.\n');
r = run(['--changed', '--no-leak-scan', '--pr-text', path.join(tmp, 'pr-text.md')], noDeny);
check('--pr-text scans the file: clean text passes', r.status === 0 && /PR text clean/.test(r.out), r);
fs.writeFileSync(path.join(tmp, 'pr-text.md'), `Ran it from ${['C:', 'Users', 'someone', 'work'].join('\\')}\n`); // built here so this file holds no local path itself
r = run(['--changed', '--no-leak-scan', '--pr-text', path.join(tmp, 'pr-text.md')], noDeny);
check('--pr-text fails the run on a local path in the text', r.status === 1 && /PR text FAILED/.test(r.out) && /failed: leak scan of the PR text/.test(r.out), r);
r = run(['--pr-text', path.join(tmp, 'pr-text.md')]);
check('--pr-text without --changed is a usage error', r.status === 2, r);
changelogLog();

const workflow = '.github/workflows/ci.yml';
put(workflow, fs.readFileSync(path.join(tmp, workflow), 'utf8').replace("contains(env.CI_GROUPS, 'hooks')", '${{ always() }}'));
r = runChanged();
check('an unsupported workflow gate fails before running any command', r.status === 1 && !r.ran && r.out.includes('unsupported CI gate'), r);

scratch.remove();
logs.remove();
console.log(`${passed}/${passed + failed} ci-local checks passed`);
process.exit(failed ? 1 : 0);
