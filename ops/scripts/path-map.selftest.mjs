#!/usr/bin/env node
// Self-test for .github/path-map.json and lib/path-map.mjs, and the proof that the map
// (read through lib/ci-paths.mjs) selects exactly the CI groups the hand-written PATH_MAP it
// replaced selected: for every tracked file, and for the file lists of 235 historical pull
// request and merge-group runs (fixtures/path-map-history.json: path lists only).
//
//   node ops/scripts/path-map.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CI_GROUPS, ruleFor, selectGroups } from './lib/ci-paths.mjs';
import { MAP_FILE, compilePathMap, groupsFor, loadPathMap } from './lib/path-map.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail)}` : ''}`);
  }
};

// --- the reference: ci-paths.mjs as it was before the map became data (verbatim), kept here
// as the oracle. Do not edit it to follow the map; a change of selection is a change to this
// test's expectation and must be argued for in its own pull request.
const OLD_GROUPS = ['packages', 'hooks', 'scripts', 'dashboard'];
const OLD_PATH_MAP = [
  { glob: 'docs/**', groups: [] },
  { glob: 'changelog/**', groups: [] },
  { glob: 'CHANGELOG.md', groups: [] },
  { glob: 'README.md', groups: [] },
  { glob: 'apps/control-plane/**', groups: ['packages', 'scripts', 'dashboard'] },
  { glob: 'plugins/**', groups: OLD_GROUPS },
  { glob: 'ops/**', groups: OLD_GROUPS },
  { glob: 'migrations/**', groups: ['scripts', 'dashboard'] },
  { glob: 'packages/**', groups: OLD_GROUPS },
  { glob: 'services/**', groups: OLD_GROUPS },
];
function oldGlobRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
const OLD_RULES = OLD_PATH_MAP.map((r) => ({ ...r, re: oldGlobRegex(r.glob) }));
function oldSelect(files) {
  const picked = new Set();
  const unmapped = [];
  for (const f of files.filter(Boolean)) {
    const rule = OLD_RULES.find((r) => r.re.test(f)) ?? null;
    if (!rule) unmapped.push(f);
    else for (const g of rule.groups) picked.add(g);
  }
  const groups = unmapped.length ? [...OLD_GROUPS] : OLD_GROUPS.filter((g) => picked.has(g));
  return { groups, unmapped };
}
const same = (a, b) => a.groups.join(' ') === b.groups.join(' ') && a.unmapped.join('\0') === b.unmapped.join('\0');

/** Every disagreement between the reference and `select` over the single files and the file lists. */
function disagreements(select, singles, lists) {
  const out = [];
  for (const f of singles) if (!same(select([f]), oldSelect([f]))) out.push(f);
  lists.forEach((list, i) => {
    if (!same(select(list), oldSelect(list))) out.push(`run #${i}`);
  });
  return out;
}

// --- the data: tracked files and the historical runs
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'path-map-history.json'), 'utf8'));
const expand = (ranges) => ranges.split(',').flatMap((r) => {
  const [a, b = a] = r.split('-').map(Number);
  return Array.from({ length: b - a + 1 }, (_, k) => fixture.paths[a + k]);
});
const runs = fixture.runs.map(([, ranges]) => expand(ranges)); // one list per distinct file list
const runCount = fixture.runs.reduce((n, [times]) => n + times, 0);
check('the fixture holds the file lists of 235 runs', runCount === 235, runCount);
check('the fixture is path lists only', fixture.paths.every((p) => typeof p === 'string' && p && !p.startsWith('/') && !/^[A-Za-z]:/.test(p)) && runs.every((l) => l.length > 0 && l.every((p) => typeof p === 'string')));
check('there are tracked files', tracked.length > 500, tracked.length);

// --- parity: the map selects what the old PATH_MAP selected
const map = loadPathMap(ROOT);
check('the map file is where the loader reads it', fs.existsSync(path.join(ROOT, MAP_FILE)));
const viaAdapter = disagreements(selectGroups, tracked, runs);
check(`ci-paths over the map matches the old PATH_MAP on ${tracked.length} tracked files and the ${runCount} runs (${runs.length} distinct lists)`, viaAdapter.length === 0, viaAdapter.slice(0, 10));
check('CI_GROUPS is the old group list, in order', CI_GROUPS.join(' ') === OLD_GROUPS.join(' '), CI_GROUPS);
const everyHistoricalFile = fixture.paths;
check('the paths of the historical runs match one by one', disagreements((fs) => groupsFor(map, fs), everyHistoricalFile, []).length === 0);
// The first matching rule is the same rule: its glob and groups, not just the groups it adds up to.
const ruleDiffs = [...tracked, ...everyHistoricalFile].filter((f) => {
  const a = ruleFor(f);
  const b = OLD_RULES.find((r) => r.re.test(f)) ?? null;
  return (a?.glob ?? null) !== (b?.glob ?? null) || (a?.groups.join() ?? null) !== (b?.groups.join() ?? null);
});
check('ruleFor returns the same first matching glob and groups as before', ruleDiffs.length === 0, ruleDiffs.slice(0, 10));
const dist = new Map();
for (const list of runs) {
  const g = selectGroups(list).groups.join(' ') || 'none';
  dist.set(g, (dist.get(g) ?? 0) + 1);
}
check('the runs exercise every outcome class: none, a subset and all groups', dist.has('none') && dist.has(CI_GROUPS.join(' ')) && dist.size >= 3, [...dist]);

// --- the parity check can fail: a map that selects differently is caught
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, MAP_FILE), 'utf8'));
const mutate = (fn) => {
  const copy = structuredClone(raw);
  fn(copy);
  const m = compilePathMap(copy);
  return disagreements((files) => groupsFor(m, files), tracked, runs);
};
check('mutation: a rule that drops a group is caught', mutate((m) => { m.rules.find((r) => r.id === 'ops').groups = ['scripts']; }).length > 0);
check('mutation: a docs path that selects a group is caught', mutate((m) => { m.rules.find((r) => r.id === 'docs').groups = ['scripts']; }).length > 0);
check('mutation: a removed docs rule falls to the default and is caught', mutate((m) => { m.rules = m.rules.filter((r) => r.id !== 'docs'); }).length > 0);
check('mutation: reordering a wider rule before a narrower one is caught', mutate((m) => { m.rules.unshift({ id: 'all', paths: ['**'], groups: [...m.groups], tier: 'T2' }); }).length > 0);

// --- the loader fails closed
const bad = (fn) => {
  const copy = structuredClone(raw);
  fn(copy);
  try {
    compilePathMap(copy);
    return false;
  } catch (e) {
    return /^path map: /.test(e.message);
  }
};
check('the real map compiles', compilePathMap(raw).entries.length === map.entries.length && map.rules.length === raw.rules.length);
check('an unknown schema is refused', bad((m) => { m.schema = 2; }) && bad((m) => { delete m.schema; }));
check('a default that does not select every group is refused', bad((m) => { m.default.groups = []; }) && bad((m) => { delete m.default; }));
check('a default tier below T2 is refused', bad((m) => { m.default.tier = 'T3'; }) && bad((m) => { m.default.tier = 'T9'; }));
check('a group name that contains another is refused', bad((m) => { m.groups.push('hooks-more'); }));
check('a rule naming an unknown group is refused', bad((m) => { m.rules[0].groups = ['nope']; }));
check('a rule without paths, a tier or a unique id is refused',
  bad((m) => { m.rules[0].paths = []; }) && bad((m) => { delete m.rules[0].tier; }) && bad((m) => { m.rules[1].id = m.rules[0].id; }));
check('an unknown key is refused at every level', bad((m) => { m.extra = 1; }) && bad((m) => { m.default.extra = 1; }) && bad((m) => { m.rules[0].extra = 1; }) && bad((m) => { m.rules[0].why = 1; }));
check('the map path is a posix Git path on every OS', MAP_FILE === '.github/path-map.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'path-map-'));
try {
  check('a missing map file is an error, never an empty map', (() => { try { loadPathMap(tmp); return false; } catch (e) { return /cannot read/.test(e.message); } })());
  fs.mkdirSync(path.join(tmp, '.github'));
  const mapAt = path.join(tmp, '.github', 'path-map.json');
  fs.mkdirSync(mapAt);
  check('a map that is not a regular file is refused', (() => { try { loadPathMap(tmp); return false; } catch (e) { return /not a regular file/.test(e.message); } })());
  fs.rmdirSync(mapAt);
  const real = path.join(tmp, 'real-map.json');
  fs.copyFileSync(path.join(ROOT, MAP_FILE), real);
  let linked = true;
  try {
    fs.symlinkSync(real, mapAt, 'file');
  } catch {
    linked = false; // creating a symlink needs a privilege on some Windows setups
    console.log('note: no symlink privilege here, so the symlinked-map refusal ran only where CI can create one');
  }
  if (linked) {
    check('a symlinked map is refused', (() => { try { loadPathMap(tmp); return false; } catch (e) { return /not a regular file/.test(e.message); } })());
    fs.unlinkSync(mapAt);
  }
  fs.writeFileSync(mapAt, '{ not json');
  check('a malformed map file is an error', (() => { try { loadPathMap(tmp); return false; } catch (e) { return /not valid JSON/.test(e.message); } })());
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// --- semantics the adapter relies on
check('first match wins: a narrower pattern before a wider one', (() => {
  const m = compilePathMap({ ...raw, rules: [{ id: 'a', paths: ['x/y/**'], groups: ['hooks'], tier: 'T2' }, { id: 'b', paths: ['x/**'], groups: ['scripts'], tier: 'T2' }] });
  return groupsFor(m, ['x/y/z']).groups.join() === 'hooks' && groupsFor(m, ['x/q']).groups.join() === 'scripts';
})());
check('an unmatched path selects every group, and so does one beside a docs path', selectGroups(['nowhere.txt']).groups.join(' ') === CI_GROUPS.join(' ') && selectGroups(['docs/a.md', 'nowhere.txt']).groups.length === CI_GROUPS.length);
check('the groups come out in the map order', selectGroups(['migrations/0001-x.mjs']).groups.join(' ') === 'scripts dashboard');
check('the always-run jobs are declared', ['leak-scan', 'changelog', 'ci-summary', 'changes'].every((j) => map.always.includes(j)));

console.log(`path-map selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
