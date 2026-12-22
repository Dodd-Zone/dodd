// The dashboard lint gates: each rule must fire on its bad fixture and stay silent on the good one, a gate
// that sees no file must fail, and the real tree must match the suppression files (gates/README.md).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { colouredEdges, inlineEdges } from '../gates/edges.mjs';
import { check, compare, compareWithBase, countProblems, disableComments, edgesIn, lintText, policy, prune, runEslint, runStylelint } from '../gates/gates.mjs';
import { loosened, ratchet, resolveBase } from '../gates/ratchet.mjs';

const fixture = (name) => fs.readFileSync(new URL(`../gates/fixtures/${name}`, import.meta.url), 'utf8');
const expected = JSON.parse(fixture('expect.json'));
const rulesOf = (problems) => Object.fromEntries(Object.entries(countProblems(problems)[problems[0]?.file] ?? {}).map(([rule, { count }]) => [rule, count]));

for (const [bad, { as, rules }] of Object.entries(expected)) {
  assert.deepEqual(rulesOf(await lintText(fixture(bad), as)), rules, `${bad} must fail with exactly these rules`);
  assert.deepEqual(await lintText(fixture(bad.replace('bad', 'good')), as), [], `${bad.replace('bad', 'good')} must pass`);
}

// Where the rules differ by place: raw controls belong in components/ui, raw colours in the token files.
assert.deepEqual(await lintText('export const A = () => <button />;', 'apps/control-plane/components/ui/GateFixture.tsx'), []);
for (const tokens of policy.css.tokenFiles) assert.deepEqual(await lintText(':root { --x: #fff; }', tokens), [], `${tokens} may hold raw colours`);

assert.equal(disableComments('// eslint-disable-next-line dodd/raw-button', 'eslint').length, 1);
assert.equal(disableComments('/* eslint-disable */', 'eslint').length, 1);
assert.equal(disableComments('// eslint-disable-line react-hooks/exhaustive-deps -- why', 'eslint').length, 0);
assert.equal(disableComments(fixture('bad.css'), 'stylelint').length, 1);

await assert.rejects(runEslint({ ...policy.code, roots: ['apps/control-plane/gates'] }), /found no files/);
await assert.rejects(runStylelint({ ...policy.css, roots: [...policy.css.roots, 'packages/no-such-package'] }), /found no files/);
assert.throws(() => edgesIn([], []), /found no files/);

const one = { 'a.css': { rule: { count: 1 } } };
const two = { 'a.css': { rule: { count: 2 } } };
assert.equal(compare(two, one).over.length, 1);
assert.equal(compare(one, two).stale.length, 1);
assert.deepEqual(prune(one, two), one);
assert.deepEqual(prune(two, one), one, 'prune never raises a count');
assert.deepEqual(prune(one, {}), {}, 'prune never adds a suppression');

// P1: the good bars are the allowed case, counted, and nothing else is.
assert.equal(colouredEdges(fixture('good-edges.css'), 'a.css', policy.edges).allowed, 2);
assert.equal(inlineEdges('<div style={{ borderLeft: "3px solid var(--warn)" }} />', 'a.tsx').length, 1);
assert.deepEqual(inlineEdges('<div style={{ borderColor: "var(--line)" }} />', 'a.tsx'), []);

// The ratchet, on a small repository: what grows or loosens fails by name, what shrinks passes.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-gates-'));
try {
  const repo = path.join(tmp, 'repo');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const commit = () => {
    git(repo, 'add', '-A');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=fixture', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 't');
    return git(repo, 'rev-parse', 'HEAD');
  };
  const gates = 'apps/control-plane/gates';
  const known = 'apps/control-plane/e2e/known-bugs.json';
  const suppressed = (count) => ({ 'a.css': { 'color-no-hex': { count } } });
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  write(`${gates}/policy.json`, policy);
  for (const gate of ['stylelint.gates.mjs', 'eslint.gates.mjs', 'edges.mjs']) write(`${gates}/${gate}`, '');
  for (const tool of ['stylelint', 'eslint', 'edges']) write(`${gates}/${tool}-suppressions.json`, tool === 'stylelint' ? suppressed(2) : {});
  write(known, { B1: 'one', B2: 'two' });
  write(`${gates}/fixtures/expect.json`, { 'bad.css': { as: 'apps/control-plane/app/x.css', rules: { 'color-no-hex': 1 } } });
  write(`${gates}/fixtures/bad.css`, '.dodd-x { color: #000; }');
  const base = commit();
  const against = async (lint = lintText) => (await ratchet({ cwd: repo, base, lint })).failures.join('\n');

  write(`${gates}/stylelint-suppressions.json`, suppressed(1));
  write(known, { B1: 'one' });
  assert.equal(await against(), '', 'shrinking passes');
  write(`${gates}/stylelint-suppressions.json`, suppressed(3));
  write(known, { B1: 'one', B3: 'new' });
  write(`${gates}/policy.json`, { ...policy, code: { ...policy.code, rawElements: ['button'], uiDirs: [...policy.code.uiDirs, 'apps/**'] } });
  const failed = await against(async () => []);
  for (const part of [/stylelint-suppressions\.json: a\.css: color-no-hex: 2 at the base, 3 now/, /known-bugs\.json: B3 added/,
    /policy\.json: code\.rawElements: "input" removed/, /policy\.json: code\.uiDirs: "apps\/\*\*" added/, /color-no-hex: the base's bad\.css/]) {
    assert.match(failed, part);
  }
  assert.match(loosened(policy, { ...policy, extra: ['x'] }).join(), /extra: unknown key/);

  // A CI checkout is shallow: the base is fetched; a base that does not exist is a failure.
  write(`${gates}/stylelint-suppressions.json`, suppressed(2));
  write('head.txt', 'head');
  commit();
  const shallow = path.join(tmp, 'shallow');
  git(tmp, 'clone', '-q', '--depth=1', pathToFileURL(repo).href, shallow);
  const event = path.join(tmp, 'event.json');
  const onPush = (before) => {
    fs.writeFileSync(event, JSON.stringify({ before, ref: 'refs/heads/stage' }));
    return { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: event };
  };
  assert.throws(() => git(shallow, 'cat-file', '-e', `${base}^{commit}`), 'the shallow clone starts without the base');
  assert.equal(resolveBase({ cwd: shallow, env: onPush(base) }).sha, base);
  assert.throws(() => resolveBase({ cwd: shallow, env: onPush('1'.repeat(40)) }), /no merge base/);
  assert.throws(() => resolveBase({ cwd: tmp, env: {} }), /no merge base/);
  assert.match((await compareWithBase({ DODD_GATES_BASE: '1'.repeat(40) })).failures.join(), /ratchet: no merge base/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const { failures, summary } = await check();
assert.equal(failures.length, 0, `the dashboard breaks a gate:\n${failures.join('\n')}`);
const compared = await compareWithBase();
assert.equal(compared.failures.length, 0, `the ratchet fails:\n${compared.failures.join('\n')}`);
console.log(['gates selftest: ok', ...summary, ...compared.notes].join('\n'));
