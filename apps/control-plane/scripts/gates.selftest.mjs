// The dashboard lint gates: each rule must fire on its bad fixture and stay silent on the good one, a gate
// that sees no file must fail, and the real tree must match the suppression files (gates/README.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { check, compare, countProblems, disableComments, lintText, policy, prune, runEslint, runStylelint } from '../gates/gates.mjs';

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

const one = { 'a.css': { rule: { count: 1 } } };
const two = { 'a.css': { rule: { count: 2 } } };
assert.equal(compare(two, one).over.length, 1);
assert.equal(compare(one, two).stale.length, 1);
assert.deepEqual(prune(one, two), one);
assert.deepEqual(prune(two, one), one, 'prune never raises a count');
assert.deepEqual(prune(one, {}), {}, 'prune never adds a suppression');

const { failures, summary } = await check();
assert.equal(failures.length, 0, `the dashboard breaks a gate:\n${failures.join('\n')}`);
console.log(`gates selftest: ok\n${summary.join('\n')}`);
