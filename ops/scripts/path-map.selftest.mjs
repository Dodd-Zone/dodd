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
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CI_GROUPS, ruleFor, selectGroups } from './lib/ci-paths.mjs';
import { MAP_FILE, SELF_PROTECTED, compilePathMap, duplicateKey, globRegex, groupsFor, isSelfProtected, loadPathMap, loadPathMapAt, parseLinkEntries, parsePathMap, parseRawDiff, trackedLinkEntries, tierFor } from './lib/path-map.mjs';
import { lintPathMap } from './lib/path-map-lint.mjs';
import { lintWorkflow, parseGate } from './lib/workflow-lint.mjs';
import { yamlLib } from './lib/migrations.mjs';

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
// The one change of selection since: the files of the dashboard that decide which tests run select
// every group, because a mistake in them would leave tests out unseen. The old map gave them the
// dashboard's three groups. They are compared with that rule instead, one by one.
const DECIDES = ['apps/control-plane/scripts/run-by-name.mjs', 'apps/control-plane/e2e/part.mjs', 'apps/control-plane/e2e/lib/chosen.mjs', 'apps/control-plane/e2e/lib/shard.mjs', 'apps/control-plane/e2e/lib/pieces.mjs'];
check('the dashboard files that decide which tests run select every group, and are there', DECIDES.every((f) => tracked.includes(f) && selectGroups([f]).groups.join(' ') === OLD_GROUPS.join(' ')));
const compared = tracked.filter((f) => !DECIDES.includes(f));
const viaAdapter = disagreements(selectGroups, compared, runs);
check(`ci-paths over the map matches the old PATH_MAP on ${compared.length} tracked files and the ${runCount} runs (${runs.length} distinct lists)`, viaAdapter.length === 0, viaAdapter.slice(0, 10));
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
  return disagreements((files) => groupsFor(m, files), compared, runs);
};
check('mutation: a rule that drops a group is caught', mutate((m) => { m.rules.find((r) => r.id === 'ops').groups = ['scripts']; }).length > 0);
check('mutation: a docs path that selects a group is caught', mutate((m) => { m.rules.find((r) => r.id === 'docs').groups = ['scripts']; }).length > 0);
check('mutation: a removed docs rule falls to the default and is caught', mutate((m) => { m.rules = m.rules.filter((r) => r.id !== 'docs'); }).length > 0);
check('mutation: reordering a wider rule before a narrower one is caught', mutate((m) => { m.rules.unshift({ id: 'all', paths: ['**'], groups: [...m.groups] }); }).length > 0);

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
// --- C3: the place tiers
const badTiers = (fn) => bad((m) => fn(m.tiers));
check('tiers are required, and must be a non-empty list (an empty list would drop every T1 place to T2)', bad((m) => { delete m.tiers; }) && bad((m) => { m.tiers = {}; }) && bad((m) => { m.tiers = []; }));
check('a tier rule with an unknown or missing tier is refused', badTiers((t) => { t[0].tier = 'T4'; }) && badTiers((t) => { t[0].tier = 't1'; }) && badTiers((t) => { delete t[0].tier; }) && badTiers((t) => { t[0].tier = 1; }));
check('a tier rule with an unknown class, key, id or paths is refused',
  badTiers((t) => { t[0].class = 'docs-ish'; }) && badTiers((t) => { t[0].extra = 1; }) && badTiers((t) => { t[1].id = t[0].id; }) && badTiers((t) => { delete t[0].id; })
  && badTiers((t) => { t[0].paths = []; }) && badTiers((t) => { t[0].except = 'x'; }) && badTiers((t) => { t[0].why = 5; }) && badTiers((t) => { t.push(null); }));
check('a glob with an unclosed, nested or unmatched brace is refused', ['a/{b,c', 'a/{b,{c,d}}', 'a/b}', '{'].every((g) => badTiers((t) => { t[0].paths = [g]; })) && bad((m) => { m.rules[0].paths = ['x/{y']; }));
check('group rules no longer carry a tier', bad((m) => { m.rules[0].tier = 'T2'; }));
check('every tier rule of the real map has a tier and a known class', map.tierEntries.length > 30 && map.tierEntries.every((e) => ['T1', 'T2', 'T3'].includes(e.tier) && e.class));
const withTiers = (tiers, def = raw.default) => compilePathMap({ ...raw, tiers, default: def });
const NONE = [{ id: 'none', paths: ['no-such-path/**'], tier: 'T2' }]; // a map that names nothing
check('an unmapped path is T2 by default, T1 if the map says so, and never T3 even from a hand-built map',
  tierFor(withTiers(NONE), 'x/y.mjs').tier === 'T2' && !tierFor(withTiers(NONE), 'x/y.mjs').mapped && tierFor(withTiers(NONE, { groups: 'all', tier: 'T1' }), 'x/y.mjs').tier === 'T1'
  && ['T3', 'T9', undefined, 'T1x'].every((t) => tierFor({ ...withTiers(NONE), default: { tier: t } }, 'x/y.mjs').tier === 'T2') && tierFor({ ...withTiers(NONE), default: null }, 'x').tier === 'T2');
check('the first matching tier rule wins', (() => {
  const m = withTiers([{ id: 'a', paths: ['x/y/**'], tier: 'T1' }, { id: 'b', paths: ['x/**'], tier: 'T3' }]);
  return tierFor(m, 'x/y/z').tier === 'T1' && tierFor(m, 'x/q').tier === 'T3' && tierFor(m, 'x/q').id === 'b' && tierFor(m, 'q').id === 'default';
})());
check('{a,b} is an alternative, {,**/}x is x at any depth, and the match is anchored', (() => {
  const re = globRegex('{,**/}{package.json,.npmrc}');
  return ['package.json', '.npmrc', 'a/package.json', 'a/b/.npmrc'].every((p) => re.test(p)) && ['apackage.json', 'a/xpackage.json', 'package.json.bak', 'package-json'].every((p) => !re.test(p))
    && globRegex('a.{js,mjs}').test('a.mjs') && !globRegex('a.{js,mjs}').test('a.mjs.x') && globRegex('x{,c,m}{j,t}s{,x}').test('xcts') && !globRegex('x{,c,m}{j,t}s{,x}').test('xcjs2');
})());
check('an except pattern removes a path from its rule', (() => {
  const m = withTiers([{ id: 'env', paths: ['{,**/}.env.*'], except: ['{,**/}.env.example'], tier: 'T1' }]);
  return tierFor(m, '.env.local').tier === 'T1' && tierFor(m, 'a/.env.example').id === 'default' && tierFor(m, '.env.example.local').tier === 'T1';
})());
check('mutation: a tier rule that lowers a path is seen by tierFor', tierFor(withTiers([{ id: 'x', paths: ['migrations/**'], tier: 'T3' }]), 'migrations/0001.mjs').tier === 'T3' && tierFor(map, 'migrations/0001.mjs').tier === 'T1');
// --- C3 round 2: duplicate keys in the map text, and the text parser the base map will be read with
check('duplicateKey finds a key twice in one object, at any depth, through escapes', duplicateKey('{"a":1,"a":2}') === 'a' && duplicateKey('{"a":{"b":1,"b":2}}') === 'b' && duplicateKey('{"x":[{"k":1,"k":2}]}') === 'k'
  && duplicateKey('{"a":1,"\\u0061":2}') === 'a' && duplicateKey('{"tiers":[],"rules":[],"tiers":[]}') === 'tiers');
check('duplicateKey ignores the same key in different objects, strings that look like keys, and arrays', duplicateKey('{"a":{"b":1},"c":{"b":2}}') === null && duplicateKey('{"a":"x","b":"a"}') === null
  && duplicateKey('{"a":["a","a"],"b":[{"a":1},{"a":2}]}') === null && duplicateKey('{"a":"q\\"a\\":1,\\"a\\":2"}') === null);
check('the real map text has no duplicate key', duplicateKey(fs.readFileSync(path.join(ROOT, MAP_FILE), 'utf8')) === null);
const dupText = (tweak) => { const t = fs.readFileSync(path.join(ROOT, MAP_FILE), 'utf8'); return tweak(t); };
const refusedText = (text, re) => { try { parsePathMap(text); return false; } catch (e) { return re.test(e.message) && /^path map: /.test(e.message); } };
check('a map with a second "tiers" (or "default", or a rule key) is refused, whatever JSON.parse keeps',
  refusedText(dupText((t) => t.replace('"tiers": [', '"tiers": [], "tiers": [')), /"tiers" twice/) && refusedText(dupText((t) => t.replace('  "default":', '  "default": { "groups": "all", "tier": "T1" },\n  "default":')), /"default" twice/)
  && refusedText(dupText((t) => t.replace('"id": "migration", "tier": "T1"', '"id": "migration", "tier": "T1", "tier": "T3"')), /"tier" twice/));
{
  // The base map is read with the same parser: a repeated key in a committed map is refused there too.
  const baseRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'path-map-dup-'));
  try {
    const g = (...a) => execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture', '-c', 'commit.gpgsign=false', ...a], { cwd: baseRepo, encoding: 'utf8' }).trim();
    g('init', '-q', '-b', 'stage');
    fs.mkdirSync(path.join(baseRepo, '.github'));
    fs.writeFileSync(path.join(baseRepo, MAP_FILE), fs.readFileSync(path.join(ROOT, MAP_FILE), 'utf8'));
    g('add', '.');
    g('commit', '-q', '-m', 'good');
    const good = g('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(baseRepo, MAP_FILE), dupText((t) => t.replace('"tiers": [', '"tiers": [], "tiers": [')));
    g('commit', '-q', '-am', 'dup');
    check('the map committed at a base loads, and a repeated key in it is refused', loadPathMapAt(baseRepo, good).tierEntries.length === map.tierEntries.length
      && (() => { try { loadPathMapAt(baseRepo, g('rev-parse', 'HEAD')); return false; } catch (e) { return /"tiers" twice/.test(e.message); } })());
  } finally {
    fs.rmSync(baseRepo, { recursive: true, force: true });
  }
}
check('parsePathMap of the real text compiles to the loaded map', parsePathMap(fs.readFileSync(path.join(ROOT, MAP_FILE), 'utf8')).tierEntries.length === map.tierEntries.length && refusedText('{ nope', /not valid JSON/));
check('a default tier below T2 is refused', bad((m) => { m.default.tier = 'T3'; }) && bad((m) => { m.default.tier = 'T9'; }));
check('a group name that contains another is refused', bad((m) => { m.groups.push('hooks-more'); }));
check('a rule naming an unknown group is refused', bad((m) => { m.rules[0].groups = ['nope']; }));
check('a rule without paths, a tier or a unique id is refused',
  bad((m) => { m.rules[0].paths = []; }) && bad((m) => { m.rules[0].tier = 'T3'; }) && bad((m) => { m.rules[1].id = m.rules[0].id; }));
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
  const m = compilePathMap({ ...raw, rules: [{ id: 'a', paths: ['x/y/**'], groups: ['hooks'] }, { id: 'b', paths: ['x/**'], groups: ['scripts'] }] });
  return groupsFor(m, ['x/y/z']).groups.join() === 'hooks' && groupsFor(m, ['x/q']).groups.join() === 'scripts';
})());
check('an unmatched path selects every group, and so does one beside a docs path', selectGroups(['nowhere.txt']).groups.join(' ') === CI_GROUPS.join(' ') && selectGroups(['docs/a.md', 'nowhere.txt']).groups.length === CI_GROUPS.length);
check('the groups come out in the map order', selectGroups(['migrations/0001-x.mjs']).groups.join(' ') === 'scripts dashboard');
check('the always-run jobs are declared', ['leak-scan', 'changelog', 'ci-summary', 'changes'].every((j) => map.always.includes(j)));

// --- C2: the self-protected paths select every group, whatever the map says
const ALL = CI_GROUPS.join(' ');
// One concrete path per SELF_PROTECTED pattern (a wildcard needs a sample; evidence.mjs is not in core yet).
const SAMPLES = ['.github/path-map.json', '.github/workflows/ci.yml', '.github/ISSUE_TEMPLATE/x.yml', 'ops/scripts/ci-select.mjs', 'ops/scripts/ci-summary.mjs', 'ops/scripts/ci-local.mjs',
  'ops/scripts/review-tier.mjs', 'ops/scripts/lib/ci-paths.mjs', 'ops/scripts/lib/path-map.mjs', 'ops/scripts/lib/affected.mjs', 'ops/scripts/lib/ci-tests.mjs', 'ops/scripts/lib/ci-skip.mjs', 'apps/control-plane/scripts/run-by-name.mjs', 'apps/control-plane/e2e/part.mjs', 'apps/control-plane/e2e/lib/chosen.mjs', 'apps/control-plane/e2e/lib/shard.mjs', 'apps/control-plane/e2e/lib/pieces.mjs', 'ops/scripts/lib/ci-commands.mjs', 'ops/scripts/lib/path-map-lint.mjs', 'ops/scripts/lib/workflow-lint.mjs', 'ops/scripts/path-map.selftest.mjs', 'ops/scripts/ci-select.selftest.mjs', 'ops/scripts/fixtures/path-map-history.json', 'ops/scripts/lib/release-flow.mjs', 'ops/scripts/lib/gh.mjs', 'ops/scripts/lib/pnpm.mjs', 'ops/scripts/council-gate.mjs',
  'ops/scripts/council-new-thing.mjs', 'ops/scripts/lib/council.mjs', 'ops/scripts/lib/council-pass.mjs', 'ops/scripts/lib/council-scan.mjs', 'ops/scripts/lib/review-gate.mjs', 'ops/scripts/lib/pr-objects.mjs', 'ops/scripts/lib/leak-rules.mjs', 'ops/scripts/lib/ci-attest.mjs', 'ops/scripts/evidence.mjs'];
// A map that tries to exempt every protected path: a docs-style rule (no groups) ahead of everything.
const hostile = compilePathMap({ ...raw, rules: [{ id: 'exempt', paths: ['.github/**', 'ops/scripts/**', 'ops/scripts/lib/**'], groups: [] }, ...raw.rules] });
check('every SELF_PROTECTED pattern has a sample that it protects', SELF_PROTECTED.every((p) => SAMPLES.some((s) => globRegex(p).test(s))), SELF_PROTECTED.filter((p) => !SAMPLES.some((s) => globRegex(p).test(s))));
for (const f of SAMPLES) {
  check(`self-protected ${f} selects every group, even under a map that exempts it`, groupsFor(hostile, [f]).groups.join(' ') === ALL && groupsFor(map, [f]).groups.join(' ') === ALL && isSelfProtected(f), groupsFor(hostile, [f]));
}
check('the hostile map really narrows an unprotected path (the control)', groupsFor(hostile, ['ops/scripts/other-tool.mjs']).groups.length === 0);
check('a protected path widens a list that would otherwise select none', groupsFor(map, ['docs/a.md', '.github/path-map.json']).groups.join(' ') === ALL && groupsFor(map, ['docs/a.md']).groups.length === 0);
check('groupsFor reports the protected paths', groupsFor(map, ['docs/a.md', '.github/path-map.json']).protectedPaths.join() === '.github/path-map.json');
check('protection is anchored: a lookalike path is not protected', !isSelfProtected('docs/.github/x') && !isSelfProtected('ops/scripts/lib/ci-paths.mjs.bak') && !isSelfProtected('ops/scripts/council.mjs'));
// Each non-wildcard entry names a file that exists (a rename must update the list), except the one announced ahead.
const AHEAD = new Set(['ops/scripts/evidence.mjs']);
check('every SELF_PROTECTED file exists in the tree (or is announced ahead of its move)',
  SELF_PROTECTED.every((p) => AHEAD.has(p) || (p.includes('*') ? tracked.some((f) => globRegex(p).test(f)) : tracked.includes(p))), SELF_PROTECTED.filter((p) => !AHEAD.has(p) && !(p.includes('*') ? tracked.some((f) => globRegex(p).test(f)) : tracked.includes(p))));

// --- C2: the default is enforced by the selector, not trusted from a compiled map
const tampered = structuredClone(map);
tampered.default.groups = [];
check('an unmapped path selects every group even if a compiled map claims a narrower default', groupsFor(tampered, ['nowhere.txt']).groups.join(' ') === ALL && groupsFor(tampered, ['nowhere.txt']).unmapped.join() === 'nowhere.txt');

// --- C2: lint of the map against the tracked files
const lint = (fn, files = tracked) => {
  const copy = structuredClone(raw);
  fn(copy);
  return lintPathMap(compilePathMap(copy), files);
};
check('the real map lints clean against the tracked files', lintPathMap(map, tracked).length === 0, lintPathMap(map, tracked));
check('lint: a pattern that matches no tracked file is dead', lint((m) => { m.rules.find((r) => r.id === 'docs').paths.push('nothing-here/**'); }).some((p) => /nothing-here.*\(dead\)/.test(p)));
check('lint: a wider rule ahead of a narrower one shadows it', (() => {
  const p = lint((m) => { m.rules.unshift({ id: 'wide', paths: ['apps/**'], groups: [...m.groups] }); });
  return p.length === 1 && /rule control-plane.*claimed by an earlier pattern \(wide "apps\/\*\*"\).*shadowed/.test(p[0]);
})());
check('lint: a pattern repeated in a later rule is shadowed', lint((m) => { m.rules.push({ id: 'again', paths: ['docs/**'], groups: [] }); }).some((p) => /rule again.*shadowed/.test(p)));
check('lint: a pattern that matches only part of what an earlier one claims still counts as live', lint((m) => { m.rules.unshift({ id: 'part', paths: ['ops/scripts/lib/**'], groups: [...m.groups] }); }).length === 0);
check('lint: a group no rule selects is unused', lint((m) => { m.groups.push('extra'); }).some((p) => /group "extra".*unused/.test(p)));
check('lint: it reports every problem, not just the first', lint((m) => { m.groups.push('extra'); m.rules[0].paths.push('nope/**'); }).length === 2);
check('lint: a tier rule hidden behind a wider one is shadowed; one that guards no file yet is not dead', (() => {
  const p = lint((m) => { m.tiers.unshift({ id: 'wide', paths: ['migrations/**', 'docs/**'], tier: 'T3' }); });
  return p.some((x) => /tier rule migration, pattern "migrations\/\*\*".*shadowed/.test(x)) && lint((m) => { m.tiers.push({ id: 'future', paths: ['not-yet/**'], tier: 'T1' }); }).length === 0;
})());
check('lint: an empty tree makes every pattern dead', lintPathMap(map, []).filter((p) => /\(dead\)/.test(p)).length === map.entries.length);

// --- C2: the loader refuses a symlinked .github folder, and keeps its errors apart
const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'path-map-links-'));
try {
  const fails = (dir, re) => { try { loadPathMap(dir); return false; } catch (e) { return re.test(e.message) && /^path map: /.test(e.message); } };
  const realGithub = path.join(root2, 'elsewhere', '.github');
  fs.mkdirSync(realGithub, { recursive: true });
  fs.copyFileSync(path.join(ROOT, MAP_FILE), path.join(realGithub, 'path-map.json'));
  const repo = path.join(root2, 'repo');
  fs.mkdirSync(repo);
  let folderLinked = true;
  try {
    fs.symlinkSync(realGithub, path.join(repo, '.github'), 'junction'); // a junction needs no privilege on Windows; elsewhere it is a symlink
  } catch {
    folderLinked = false;
    console.log('note: cannot link a folder here, so the symlinked-.github refusal ran only where CI can create one');
  }
  if (folderLinked) {
    check('a map reached through a symlinked .github folder is refused', fails(repo, /\.github is not a regular folder/));
    fs.rmSync(path.join(repo, '.github'), { recursive: true, force: true });
    check('the link was removed, not its target', fs.existsSync(path.join(realGithub, 'path-map.json')));
  }
  fs.mkdirSync(path.join(repo, '.github'));
  fs.copyFileSync(path.join(ROOT, MAP_FILE), path.join(repo, '.github', 'path-map.json'));
  // A read that fails after the lstat checks passed (a permission, a race) is still a path map error. The real
  // fs call is replaced for one load, because a file cannot be made unreadable portably (not on Windows, not as root).
  const realRead = fs.readFileSync;
  fs.readFileSync = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
  try {
    check('a map that cannot be read is a path map error naming the cause', fails(repo, /cannot read .*path-map\.json \(EACCES\)/));
  } finally {
    fs.readFileSync = realRead;
  }
  check('the same map under a plain .github folder loads', loadPathMap(repo).entries.length === map.entries.length);
  const noGithub = path.join(root2, 'empty');
  fs.mkdirSync(noGithub);
  check('a missing .github folder is "cannot read", not "not a regular"', fails(noGithub, /cannot read/) && !fails(noGithub, /not a regular/));
  check('a .github that is a file is not a regular folder', (() => { const r = path.join(root2, 'r3'); fs.mkdirSync(r); fs.writeFileSync(path.join(r, '.github'), 'x'); return fails(r, /\.github is not a regular folder/); })());
} finally {
  fs.rmSync(root2, { recursive: true, force: true });
}

// --- C2: a default that is not an object gets the loader's message, never a raw TypeError
for (const v of [null, 5, 'all', [], true]) {
  check(`a default of ${JSON.stringify(v)} is refused with a path map error`, bad((m) => { m.default = v; }));
}
check('a missing default is refused with a path map error', bad((m) => { delete m.default; }));

// --- C2: a fixture pull request. A temp repository whose head commit edits the map, selected
// through ci-select.mjs exactly as ci.yml's `changes` job runs it (EVENT=pull_request, BASE, HEAD).
const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'path-map-pr-'));
try {
  const git = (...a) => execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture', '-c', 'commit.gpgsign=false', ...a], { cwd: repoDir, encoding: 'utf8' }).trim();
  const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(repoDir, f)), { recursive: true }); fs.writeFileSync(path.join(repoDir, f), t); };
  git('init', '-q', '-b', 'stage');
  write('docs/a.md', 'a\n');
  write('.github/path-map.json', fs.readFileSync(path.join(ROOT, MAP_FILE), 'utf8'));
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  const select = (head) => {
    const r = spawnSync(process.execPath, [path.join(HERE, 'ci-select.mjs')], { cwd: repoDir, encoding: 'utf8', env: { ...process.env, EVENT: 'pull_request', BASE: base, HEAD: head, GITHUB_OUTPUT: '' } });
    return { groups: /^groups=(.*)$/m.exec(r.stdout)?.[1], out: r.stdout + r.stderr, status: r.status };
  };
  write('docs/a.md', 'b\n');
  git('commit', '-q', '-am', 'docs only');
  const docsHead = git('rev-parse', 'HEAD');
  check('control: a PR that edits only a doc selects no group', select(docsHead).groups === 'none', select(docsHead));
  git('reset', '-q', '--hard', base);
  // The head narrows the map to nothing and says so: the PR's own map must not decide its own run.
  const narrowed = JSON.parse(fs.readFileSync(path.join(repoDir, '.github', 'path-map.json'), 'utf8'));
  narrowed.rules.unshift({ id: 'exempt', paths: ['.github/**'], groups: [] });
  write('.github/path-map.json', `${JSON.stringify(narrowed, null, 2)}\n`);
  git('commit', '-q', '-am', 'edit the map');
  const mapHead = git('rev-parse', 'HEAD');
  const sel = select(mapHead);
  check('a PR that edits the map selects every group', sel.groups === ALL && sel.status === 0, sel);
  check('and says why', /self-protected paths select every group: ".github\/path-map.json"/.test(sel.out), sel.out);
  git('reset', '-q', '--hard', base);
  write('.github/workflows/ci.yml', 'name: ci\n');
  git('add', '.');
  git('commit', '-q', '-m', 'edit ci.yml');
  check('a PR that edits ci.yml selects every group', select(git('rev-parse', 'HEAD')).groups === ALL);
} finally {
  fs.rmSync(repoDir, { recursive: true, force: true });
}

// --- C2b: the workflow lint, over the real ci.yml and mutations of it
const yaml = yamlLib(ROOT);
const ciText = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
const wf = (fn, m = map) => lintWorkflow(fn(ciText), m, yaml);
const addStray = (t) => t.replace('\n  macos:\n', '\n  stray:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n\n  macos:\n');
const edit = (from, to) => (t) => { if (!t.includes(from)) throw new Error(`ci.yml has no "${from}"`); return t.replace(from, to); };
check('the real ci.yml agrees with the real map', lintWorkflow(ciText, map, yaml).length === 0, lintWorkflow(ciText, map, yaml));
check('lint: a job that is neither gated nor in "always" is reported', wf(addStray).some((p) => /job "stray" is neither gated/.test(p)));
check('lint: an ungated job added to "always" is accepted, but is still checked against ci-summary.needs', (() => {
  const m = compilePathMap({ ...raw, always: [...raw.always, 'stray'] });
  const p = wf(addStray, m);
  return p.length === 1 && /job "stray" is not in ci-summary.needs/.test(p[0]);
})());
check('lint: a job gated on a group alone (no code output) counts as gated', wf(edit("needs.changes.outputs.code == 'true' &&\n        contains(needs.changes.outputs.groups, 'dashboard') }}\n    runs-on", "contains(needs.changes.outputs.groups, 'dashboard') }}\n    runs-on")).length === 0);
check('lint: a heavy job that lost its needs: changes is reported', wf(edit('  checks-scripts:\n    needs: changes\n', '  checks-scripts:\n')).some((p) => /job "checks-scripts" is neither gated/.test(p)));
check('lint: a heavy job that lost its if: is reported', wf(edit("    if: >-\n      ${{ !cancelled() && needs.changes.result == 'success' && needs.changes.outputs.code == 'true' }}\n", '')).some((p) => /job "checks" is neither gated/.test(p)));
check('lint: a job missing from ci-summary.needs is reported', wf(edit('dashboard-e2e, macos]', 'macos]')).some((p) => /job "dashboard-e2e" is not in ci-summary.needs/.test(p)));
check('lint: ci-summary.needs naming a job that does not exist is reported', wf(edit('dashboard-e2e, macos]', 'dashboard-e2e, macos, nope]')).some((p) => /names "nope"/.test(p)));
check('lint: ci-summary without if: always() is reported', wf(edit('    if: ${{ always() }}\n    needs: [leak-scan', '    needs: [leak-scan')).some((p) => /if: always\(\)/.test(p)));
check('lint: an always job gated on groups is reported', wf(edit('  leak-scan:\n', "  leak-scan:\n    if: ${{ needs.changes.outputs.code == 'true' }}\n")).some((p) => /"leak-scan" is in "always" but is gated/.test(p)));
check('lint: a job gate naming an unknown group is reported', wf(edit("contains(needs.changes.outputs.groups, 'dashboard') }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 25", "contains(needs.changes.outputs.groups, 'nope') }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 25")).some((p) => /names group "nope"/.test(p)));
check('lint: a step gate naming an unknown group is reported', wf(edit("if: contains(env.CI_GROUPS, 'hooks')", "if: contains(env.CI_GROUPS, 'hookz')")).some((p) => /names group "hookz"/.test(p)));
check('lint: a declared group nothing is gated on is reported', (() => {
  const m = compilePathMap({ ...raw, groups: [...raw.groups, 'extra'], rules: raw.rules.map((x, i) => (i === 0 ? { ...x, groups: ['extra'] } : x)) });
  return lintWorkflow(ciText, m, yaml).some((p) => /group "extra" is declared in the path map but no job or step is gated on it/.test(p));
})());
// --- round 2: the ci-summary condition and the gate forms are canonical, read from the parsed YAML
const SUMMARY_IF = '    if: ${{ always() }}\n    needs: [leak-scan';
for (const [name, bad] of [['always() && false', '${{ always() && false }}'], ['!always()', '${{ !always() }}'], ['always() || x', "${{ always() || github.ref == 'x' }}"], ['a trailing comment', '${{ always() }} # x'], ['success()', 'success()'], ['false', 'false']]) {
  check(`lint: ci-summary with if: ${name} ${name === 'a trailing comment' ? 'is accepted (the comment is not part of the value)' : 'is reported'}`, (() => {
    const p = wf(edit(SUMMARY_IF, `    if: ${bad}\n    needs: [leak-scan`));
    return name === 'a trailing comment' ? p.length === 0 : p.some((x) => /exactly if: always\(\)/.test(x));
  })());
}
check('lint: ci-summary with if: always() written without the braces is accepted', wf(edit(SUMMARY_IF, '    if: always()\n    needs: [leak-scan')).length === 0);
check('lint: ci-summary with no if: at all is reported', wf(edit(SUMMARY_IF, '    needs: [leak-scan')).some((x) => /exactly if: always\(\)/.test(x)));
const E2E_TAIL = " }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 25\n    env:\n      CI_SKIP: ${{ needs.changes.outputs.skip }}\n    steps: &e2e-steps";
const E2E_GATE = "contains(needs.changes.outputs.groups, 'dashboard')";
for (const [name, tail] of [['gate && false', ' && false'], ['gate && push only', " && github.event_name == 'push'"], ['gate && !x', " && !contains(github.ref, 'x')"], ['gate || always()', ' || always()']]) {
  check(`lint: a heavy job gated as "${name}" is reported`, wf(edit(E2E_GATE + E2E_TAIL, E2E_GATE + tail + E2E_TAIL)).some((x) => /job "dashboard-e2e-1" is neither gated.*not a canonical term/.test(x)));
}
check('lint: a negated group gate is reported', wf(edit(E2E_GATE + E2E_TAIL, '!' + E2E_GATE + E2E_TAIL)).some((x) => /job "dashboard-e2e-1" is neither gated/.test(x)));
const ONE_GATE = E2E_GATE + " }}\n    env:"; // the gate of checks-dashboard
const orGate = (other) => `(${E2E_GATE} || ${other}) }}\n    env:`;
check('lint: a gate OR-ed with something that is not a group test is reported', wf(edit(ONE_GATE, orGate("github.event_name == 'push'"))).some((x) => /job "checks-dashboard" is neither gated/.test(x)));
check('lint: the canonical OR of group tests is accepted, in either order', wf(edit(ONE_GATE, orGate("contains(needs.changes.outputs.groups, 'scripts')"))).length === 0);
// The browser suite in parts: together they must be the whole suite, and dashboard-e2e must answer for every one.
const PART = '--shard "${GITHUB_JOB##*-}/6"';
const RUN = '        run: node apps/control-plane/e2e/run.mjs ';
const without = (n) => edit(`  dashboard-e2e-${n}:\n    needs: changes`, `  other-${n}:\n    needs: changes`);
for (const [name, change, want] of [
  ['one part under another id', without(4), /run by exactly the jobs/],
  ['fewer parts than the run step names', edit(PART, '--shard "${GITHUB_JOB##*-}/7"'), /must run e2e\/run\.mjs/],
  ['the same part in every job', edit(PART, '--shard 1/4'), /must run e2e\/run\.mjs/],
  ['a second --shard', edit(PART, PART + ' --shard 1/9'), /must run e2e\/run\.mjs/],
  ['only some specs', edit(PART, PART + ' --only system'), /must run e2e\/run\.mjs/],
  ['a suite step that can be skipped', edit(RUN, "        if: github.event_name == 'push'\n" + RUN), /must run e2e\/run\.mjs/],
  ['a part with its own GITHUB_JOB', edit('      CI_SKIP: ${{ needs.changes.outputs.skip }}\n    steps: *e2e-steps', '      CI_SKIP: ${{ needs.changes.outputs.skip }}\n      GITHUB_JOB: x-1\n    steps: *e2e-steps'), /must not set GITHUB_JOB/],
  ['dashboard-e2e not needing a part', edit('dashboard-e2e-5, dashboard-e2e-6]\n    if', 'dashboard-e2e-5]\n    if'), /must need "dashboard-e2e-6"/],
  ['dashboard-e2e not looking at a part', edit('${{ needs.dashboard-e2e-2.result }}', 'success'), /must need "dashboard-e2e-2"/],
]) {
  check(`lint: ${name} is reported`, wf(change).some((p) => want.test(p)), wf(change));
}
check('lint: the whole suite in the one job dashboard-e2e is still accepted (the shape on stage today)', (() => {
  const whole = ciText.replace(/  dashboard-e2e-1:[\s\S]*?(?=  # The required check)/, (parts) => parts.slice(0, parts.indexOf('  dashboard-e2e-2:'))
    .replace('dashboard-e2e-1:', 'dashboard-e2e:').replace(PART + ' ', ''))
    .replace(/dashboard-e2e-1, dashboard-e2e-2, dashboard-e2e-3, dashboard-e2e-4, dashboard-e2e-5, dashboard-e2e-6, dashboard-e2e, macos\]/, 'dashboard-e2e, macos]');
  return whole !== ciText && lintWorkflow(whole, map, yaml).length === 0;
})());
check('lint: !cancelled() and success() alone are not a gate', wf(edit("needs.changes.result == 'success' && needs.changes.outputs.code == 'true' &&\n        contains(needs.changes.outputs.groups, 'scripts') }}", "needs.changes.result == 'success' }}")).some((x) => /job "checks-scripts" is neither gated.*neither the code output nor a group/.test(x)));
check('lint: a gate that only a YAML comment mentions does not count', wf(edit("    if: >-\n      ${{ !cancelled() && needs.changes.result == 'success' && needs.changes.outputs.code == 'true' }}\n", "    # if: needs.changes.outputs.code == 'true'\n")).some((x) => /job "checks" is neither gated/.test(x)));
check('lint: a group named only in a comment is still unused', (() => {
  const m = compilePathMap({ ...raw, groups: [...raw.groups, 'extra'], rules: raw.rules.map((x, i) => (i === 0 ? { ...x, groups: ['extra'] } : x)) });
  return lintWorkflow(ciText.replace('\njobs:\n', "\n# contains(env.CI_GROUPS, 'extra')\njobs:\n"), m, yaml).some((x) => /group "extra" is declared/.test(x));
})());
// Decision: a job gated only through the jobs it needs (no if: of its own) is refused; every gate is explicit.
check('lint: a job gated only through its needs is refused (decision: every gate is explicit)', wf((t) => t
  .replace('\n  macos:\n', '\n  inherit:\n    needs: [checks, changes]\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n\n  macos:\n')
  .replace('dashboard-e2e, macos]', 'dashboard-e2e, macos, inherit]')).some((x) => /job "inherit" is neither gated.*it has no if:/.test(x)));
check('lint: parseGate takes exactly the canonical forms', parseGate("${{ !cancelled() && needs.changes.outputs.code == 'true' }}").gate && parseGate("needs.changes.outputs.code == 'true'").gate && !parseGate("needs.changes.outputs.code == 'true' || true").gate && !parseGate(undefined).gate && !parseGate('true').gate);
// --- round 3: gated jobs carry !cancelled() and the success result, groups are judged per job, names and CI_GROUPS
const SCRIPTS_JOB = "  checks-scripts:\n    needs: changes\n    if: >-\n      ${{ !cancelled() && needs.changes.result == 'success' && needs.changes.outputs.code == 'true' &&\n        contains(needs.changes.outputs.groups, 'scripts') }}\n";
const scriptsJob = (ifText, needs = 'changes') => `  checks-scripts:\n    needs: ${needs}\n    if: >-\n      \${{ ${ifText} }}\n`;
const CODE = "needs.changes.outputs.code == 'true' &&\n        contains(needs.changes.outputs.groups, 'scripts')";
check('lint: the real checks-scripts job text is what these fixtures edit', ciText.includes(SCRIPTS_JOB));
for (const [name, ifText, want] of [
  ['no !cancelled() (the macos-in-needs hole)', `needs.changes.result == 'success' && ${CODE}`, /lacks !cancelled\(\)(?! and)/],
  ['no success result', `!cancelled() && ${CODE}`, /lacks needs\.changes\.result == 'success'/],
  ['neither', CODE, /lacks !cancelled\(\) and needs\.changes\.result == 'success'/],
]) {
  check(`lint: a gated job whose if: has ${name} is reported`, wf(edit(SCRIPTS_JOB, scriptsJob(ifText, name.startsWith('no !cancelled') ? '[changes, macos]' : 'changes'))).some((p) => /job "checks-scripts" is gated but/.test(p) && want.test(p)), wf(edit(SCRIPTS_JOB, scriptsJob(ifText))));
}
check('lint: group usage is judged per job: gating checks-scripts on another group is reported even though its steps name a group used elsewhere',
  wf(edit(SCRIPTS_JOB, SCRIPTS_JOB.replace("'scripts') }}", "'hooks') }}"))).some((p) => /job "checks-scripts" gates a step on group "scripts", which its own job gate does not name \(hooks\)/.test(p)));
check('lint: a job gate with a superset of its step groups is accepted', wf(edit(SCRIPTS_JOB, SCRIPTS_JOB.replace("contains(needs.changes.outputs.groups, 'scripts') }}", "(contains(needs.changes.outputs.groups, 'scripts') || contains(needs.changes.outputs.groups, 'hooks')) }}"))).length === 0);
const SUMMARY_HEAD = '  ci-summary:\n    if: ${{ always() }}\n';
check('lint: ci-summary under another display name is reported', wf(edit(SUMMARY_HEAD, SUMMARY_HEAD + '    name: summary\n')).some((p) => /displays as "summary", so the required check ci-summary would not be it/.test(p)));
check('lint: ci-summary with name: ci-summary is accepted', wf(edit(SUMMARY_HEAD, SUMMARY_HEAD + '    name: ci-summary\n')).length === 0);
check('lint: another job displaying as ci-summary is reported', wf(edit('  leak-scan:\n', '  leak-scan:\n    name: ci-summary\n')).some((p) => /job "leak-scan" displays as "ci-summary"/.test(p)));
check('lint: two jobs displaying as the same name are reported (a check name must say which job passed)', wf(edit('  leak-scan:\n', '  leak-scan:\n    name: changes\n')).some((p) => /jobs "leak-scan" and "changes" display as the same name "changes"/.test(p)));
check('lint: the same display name is compared without case or padding', wf(edit('  leak-scan:\n', "  leak-scan:\n    name: ' CHANGES '\n")).some((p) => /display as the same name/.test(p)));
check('lint: the committed ci.yml has no two jobs with one display name', !wf(edit('', '')).some((p) => /display as the same name/.test(p)));
check('lint: a job named like a leg of the checks matrix ("checks (26)") collides with it', wf(edit('  leak-scan:\n', '  leak-scan:\n    name: checks (26)\n')).some((p) => /jobs "leak-scan" and "checks" display as the same name "checks \(26\)"/.test(p)));
check('lint: so does a job named like the push-only leg ("checks (24)")', wf(edit('  leak-scan:\n', '  leak-scan:\n    name: Checks (24)\n')).some((p) => /display as the same name "checks \(24\)"/.test(p)));
check('lint: another matrix job is refused (its check names cannot be expanded)', wf(edit('  leak-scan:\n', '  leak-scan:\n    strategy:\n      matrix:\n        x: [1]\n')).some((p) => /job "leak-scan" is a matrix the lint cannot expand/.test(p)));
check('lint: the real ci.yml has no such collision and no other matrix', !wf(edit('', '')).some((p) => /display as the same name|cannot expand/.test(p)));
check('lint: the display name is compared without case or padding', wf(edit('  leak-scan:\n', "  leak-scan:\n    name: ' CI-Summary '\n")).some((p) => /job "leak-scan" displays as/.test(p)));
check('lint: a computed display name is reported (it could resolve to ci-summary)', wf(edit('  leak-scan:\n', '  leak-scan:\n    name: ${{ matrix.x }}\n')).some((p) => /job "leak-scan" has a computed display name/.test(p)));
check('lint: the swap that gives the required name to another job is reported twice over', wf((t) => edit(SUMMARY_HEAD, SUMMARY_HEAD + '    name: summary\n')(edit('  leak-scan:\n', '  leak-scan:\n    name: ci-summary\n')(t))).length >= 2);
const SCRIPTS_ENV = "      CI_GROUPS: ${{ needs.changes.outputs.groups }}\n      CI_SKIP:";
check('lint: a job env that blanks CI_GROUPS is reported', wf(edit(SCRIPTS_ENV, "      CI_GROUPS: ''\n      CI_SKIP:")).some((p) => /overrides CI_GROUPS in its env/.test(p)));
check('lint: a job env that sets CI_GROUPS to another expression is reported', wf(edit(SCRIPTS_ENV, "      CI_GROUPS: ${{ github.ref }}\n      CI_SKIP:")).some((p) => /overrides CI_GROUPS in its env/.test(p)));
check('lint: step gates on a job whose env does not set CI_GROUPS are reported', wf(edit(SCRIPTS_ENV, '      CI_SKIP:')).some((p) => /has step gates on CI_GROUPS but its env does not set/.test(p)));
check('lint: a step env that overrides CI_GROUPS is reported', wf(edit("      - run: node ops/scripts/migrations.selftest.mjs\n        if: contains(env.CI_GROUPS, 'scripts')\n", "      - run: node ops/scripts/migrations.selftest.mjs\n        if: contains(env.CI_GROUPS, 'scripts')\n        env:\n          CI_GROUPS: ''\n")).some((p) => /a step of job "[a-z-]+" overrides CI_GROUPS/.test(p)));
check('lint: a top-level env that sets CI_GROUPS is reported', wf(edit('\njobs:\n', "\nenv:\n  CI_GROUPS: ''\n\njobs:\n")).some((p) => /top-level env/.test(p)));
for (const term of ['cancelled()', 'always()', 'success()', 'failure()', '!failure()']) {
  check(`lint: ${term} is not a canonical gate term, alone or beside a real gate`, !parseGate(term).gate && !parseGate(`${term} && needs.changes.outputs.code == 'true'`).gate && !parseGate(`!cancelled() && needs.changes.result == 'success' && ${term}`).gate);
}
check('lint: always() as the only gate of a heavy job is reported', wf(edit(SCRIPTS_JOB, scriptsJob('always()'))).some((p) => /job "checks-scripts" is neither gated/.test(p)));
// C5: step gates in one form only, no CI_GROUPS in GITHUB_ENV, no continue-on-error
{
  const firstGate = "if: contains(env.CI_GROUPS, 'packages')";
  const gateAs = (to) => wf(edit(firstGate, `if: \${{ ${to.replace(/^\$\{\{\s*|\s*\}\}$/g, '')} }}`)); // always in the expression wrapper: a bare `!x` or `[x]` is not a plain YAML scalar
  const refused = (to) => gateAs(to).some((p) => /names the groups in a form other than exactly contains\(env\.CI_GROUPS, '<group>'\)/.test(p));
  check('lint: a step gate in bracket form (env[\'CI_GROUPS\']) is refused', refused("contains(env['CI_GROUPS'], 'packages')"));
  check('lint: a step gate in another case, with other spacing, quoted differently or with extra terms is refused', ["contains(env.ci_groups, 'packages')", "contains(env.CI_GROUPS,'packages')", 'contains(env.CI_GROUPS, "packages")', "contains(env.CI_GROUPS, 'packages') || true", "!contains(env.CI_GROUPS, 'packages')", "contains(env.CI_GROUPS, 'packages') && github.event_name == 'push'"].every(refused));
  check('lint: a step gate on the needs output, or on a variable that names the groups, is refused', refused("contains(needs.changes.outputs.groups, 'packages')") && refused("contains(vars.CI_GROUPS_X, 'packages')"));
  check('lint: the canonical step gate, with or without the expression wrapper, is accepted', gateAs("contains(env.CI_GROUPS, 'packages')").length === 0 && gateAs("${{ contains(env.CI_GROUPS, 'packages') }}").length === 0);
  const envWrite = (to) => wf(edit('echo "TMPDIR=$RUNNER_TEMP" >> "$GITHUB_ENV"', to));
  check('lint: a step that writes CI_GROUPS to GITHUB_ENV is refused (any case); another variable is fine', envWrite('echo "CI_GROUPS=packages" >> "$GITHUB_ENV"').some((p) => /writes CI_GROUPS to GITHUB_ENV/.test(p)) && envWrite('echo "ci_groups=x" >> $GITHUB_ENV').some((p) => /writes CI_GROUPS/.test(p)) && envWrite('echo "TMPDIR=$RUNNER_TEMP" >> "$GITHUB_ENV"').length === 0);
  const coe = (from, to) => wf(edit(from, to)).some((p) => /continue-on-error/.test(p));
  check('lint: continue-on-error on a job or a step is refused unless it is false', coe('\n  checks-scripts:\n    needs: changes', '\n  checks-scripts:\n    continue-on-error: true\n    needs: changes') && coe('\n  checks-scripts:\n    needs: changes', '\n  checks-scripts:\n    continue-on-error: ${{ matrix.x }}\n    needs: changes') && coe('      - run: node ops/scripts/migrations.selftest.mjs\n', '      - run: node ops/scripts/migrations.selftest.mjs\n        continue-on-error: true\n') && !coe('\n  checks-scripts:\n    needs: changes', '\n  checks-scripts:\n    continue-on-error: false\n    needs: changes'));
}
check('lint: a workflow without jobs or without ci-summary is reported', lintWorkflow('name: x\n', map, yaml).length === 1 && wf(edit('  ci-summary:\n', '  ci-summary-renamed:\n')).some((p) => /no ci-summary job/.test(p)));

// --- C2c: symlink, submodule and mode changes select every group (design note, "One map format")
{
  const raw1 = (from, to, file, st = 'M') => `:${from} ${to} 1111111 2222222 ${st}\0${file}\0`;
  const parsed = parseRawDiff(raw1('100644', '100644', 'docs/a.md') + raw1('000000', '120000', 'docs/link', 'A') + raw1('100644', '100755', 'docs/b.md') + raw1('160000', '000000', 'docs/sub', 'D') + raw1('000000', '100644', 'docs/new.md', 'A') + raw1('100644', '000000', 'docs/gone.md', 'D') + raw1('100644', '120000', 'docs/c.md', 'T'));
  check('parseRawDiff lists every path', parsed.files.join() === 'docs/a.md,docs/link,docs/b.md,docs/sub,docs/new.md,docs/gone.md,docs/c.md', parsed.files);
  check('parseRawDiff flags a symlink added, a mode change, a submodule removed and a type change, and nothing else', parsed.typeChanged.join() === 'docs/link,docs/b.md,docs/sub,docs/c.md', parsed.typeChanged);
  check('a deleted symlink is flagged too', parseRawDiff(raw1('120000', '000000', 'docs/l', 'D')).typeChanged.join() === 'docs/l');
  check('an empty diff is empty', parseRawDiff('').files.length === 0 && parseRawDiff('').typeChanged.length === 0);
  check('a malformed raw diff is a path map error', [':100644 100644 1 2 M\0', 'docs/a.md\0', ':bad\0docs/a.md\0'].every((t) => { try { parseRawDiff(t); return false; } catch (e) { return /^path map: /.test(e.message); } }));
  check('a type change selects every group, whatever the map says about the path', groupsFor(hostile, ['docs/link'], ['docs/link']).groups.join(' ') === ALL && groupsFor(map, ['docs/a.md'], []).groups.length === 0 && groupsFor(map, ['docs/link'], ['docs/link']).typeChanged.join() === 'docs/link');
  check('ci-paths passes the type changes through', selectGroups(['docs/a.md'], ['docs/a.md']).groups.join(' ') === ALL);
}
// A fixture pull request through ci-select (EVENT=pull_request), whose head changes a docs path of each kind.
const typeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'path-map-types-'));
try {
  const git = (...a) => execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture', '-c', 'commit.gpgsign=false', ...a], { cwd: typeDir, encoding: 'utf8' }).trim();
  const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(typeDir, f)), { recursive: true }); fs.writeFileSync(path.join(typeDir, f), t); };
  git('init', '-q', '-b', 'stage');
  write('docs/a.md', 'a\n');
  write('docs/b.md', 'b\n');
  git('add', '.');
  const blob = (text) => execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: typeDir, input: text, encoding: 'utf8' }).trim();
  git('update-index', '--add', '--cacheinfo', `120000,${blob('a.md')},docs/old-link`);
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  const select = () => {
    const head = git('rev-parse', 'HEAD');
    const r = spawnSync(process.execPath, [path.join(HERE, 'ci-select.mjs')], { cwd: typeDir, encoding: 'utf8', env: { ...process.env, EVENT: 'pull_request', BASE: base, HEAD: head, GITHUB_OUTPUT: '' } });
    return { groups: /^groups=(.*)$/m.exec(r.stdout)?.[1], out: r.stdout + r.stderr, status: r.status };
  };
  const reset = () => git('reset', '-q', '--hard', base);
  write('docs/a.md', 'edited\n');
  git('add', 'docs/a.md');
  git('commit', '-q', '-m', 'doc edit');
  check('control: a doc edit selects no group', select().groups === 'none', select());
  reset();
  git('update-index', '--add', '--cacheinfo', `120000,${blob('a.md')},docs/new-link`);
  git('commit', '-q', '-m', 'add a symlink');
  const added = select();
  check('a symlink added under docs/ selects every group', added.groups === ALL && /symlink, submodule or mode changes select every group: "docs\/new-link"/.test(added.out), added);
  reset();
  git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD')},docs/sub`);
  git('commit', '-q', '-m', 'add a submodule entry');
  check('a submodule added under docs/ selects every group', select().groups === ALL);
  reset();
  git('update-index', '--chmod=+x', 'docs/b.md');
  git('commit', '-q', '-m', 'make a doc executable');
  check('a mode change of a doc selects every group', select().groups === ALL);
  reset();
  git('update-index', '--force-remove', 'docs/old-link');
  git('commit', '-q', '-m', 'remove the symlink');
  check('a symlink removed under docs/ selects every group', select().groups === ALL);
  reset();
  git('update-index', '--add', '--cacheinfo', `120000,${blob('x')},docs/a.md`);
  git('commit', '-q', '-m', 'turn a doc into a symlink');
  check('a doc that becomes a symlink selects every group', select().groups === ALL);
} finally {
  fs.rmSync(typeDir, { recursive: true, force: true });
}

// --- no tracked symlink or submodule (a symlink from code into docs/ would let a docs edit change code)
{
  const ls = (mode, p) => `${mode} 0123456789abcdef0123456789abcdef01234567 0\t${p}\0`;
  check('a tracked symlink and a submodule are listed, files are not', parseLinkEntries(ls('100644', 'a.md') + ls('120000', 'docs/link') + ls('100755', 'b.sh') + ls('160000', 'vendor/sub')).join() === 'docs/link,vendor/sub');
  check('a path with spaces and an empty listing are read', parseLinkEntries(ls('120000', 'docs/my link')).join() === 'docs/my link' && parseLinkEntries('').length === 0);
  check('a malformed ls-files entry is a path map error', (() => { try { parseLinkEntries('garbage\0'); return false; } catch (e) { return /^path map: /.test(e.message); } })());
  const linkRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'path-map-links-'));
  try {
    const g = (...a) => execFileSync('git', ['-c', 'safe.directory=*', ...a], { cwd: linkRepo, encoding: 'utf8', input: a[0] === 'hash-object' ? 'target' : undefined, stdio: ['pipe', 'pipe', 'pipe'] });
    g('init', '-q');
    const blobId = g('hash-object', '-w', '--stdin').trim();
    check('a repository with no link lists none', trackedLinkEntries(linkRepo).length === 0);
    g('update-index', '--add', '--cacheinfo', `120000,${blobId},docs/link`);
    g('update-index', '--add', '--cacheinfo', `160000,0123456789abcdef0123456789abcdef01234567,vendor/sub`);
    g('update-index', '--add', '--cacheinfo', `100644,${blobId},docs/plain.md`);
    check('trackedLinkEntries finds a tracked symlink and a submodule in a real index', trackedLinkEntries(linkRepo).sort().join() === 'docs/link,vendor/sub', trackedLinkEntries(linkRepo));
  } finally {
    fs.rmSync(linkRepo, { recursive: true, force: true });
  }
  const links = trackedLinkEntries();
  check('the repository tracks no symlink or submodule', links.length === 0, links);
}

console.log(`path-map selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
