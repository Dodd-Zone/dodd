#!/usr/bin/env node
// Self-test for the entry-point smoke (entry-smoke.mjs, lib/entry-smoke-specs.mjs): every entry
// point has a spec or a stated reason to skip, a changed file selects the entry points that
// import it, the checks fail on a command that crashes, prints nothing or loses an import, and
// every spec passes against this checkout. Temp folders only.
//
//   node ops/scripts/entry-smoke.selftest.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { CORE, affectedEntries, changedFiles, runCase, runEntries } from './entry-smoke.mjs';
import { ENTRY_SPECS, SKIPPED } from './lib/entry-smoke-specs.mjs';
import { scratch } from './lib/hostile-fixtures.mjs';

// The caller's own DODD_* switches (a port, a workspace, a job) must not steer what is tested here.
for (const k of Object.keys(process.env)) if (k.startsWith('DODD_') && !k.startsWith('DODD_SELFTEST_')) delete process.env[k];

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
};

// 1. Every entry point is accounted for.
const registry = JSON.parse(fs.readFileSync(path.join(CORE, 'ops/scripts/lib/action-registry.json'), 'utf8'));
const scripts = fs.readdirSync(path.join(CORE, 'ops/scripts'))
  .filter((f) => f.endsWith('.mjs') && !/\.(selftest|acceptance)\.mjs$|^ci-parallel-/.test(f))
  .filter((f) => /isMainModule\(|^#!\/usr\/bin\/env node/m.test(fs.readFileSync(path.join(CORE, 'ops/scripts', f), 'utf8')))
  .map((f) => `ops/scripts/${f}`);
const hooks = [...new Set(Object.values(registry.hooks).flatMap((h) => Object.values(h)))].map((n) => `plugins/dodd/hooks/${n}.mjs`);
const servers = fs.readdirSync(path.join(CORE, 'services/mcp/bin')).map((f) => `services/mcp/bin/${f}`);
const discovered = [...new Set([...scripts, ...hooks, ...servers])];
const known = new Set([...Object.keys(ENTRY_SPECS), ...Object.keys(SKIPPED)]);
check('every CLI, hook and server entry point has a smoke spec or a reason to skip', discovered.every((e) => known.has(e)), discovered.filter((e) => !known.has(e)));
check('every spec and skip row names a file that exists', [...known].every((e) => fs.existsSync(path.join(CORE, e))), [...known].filter((e) => !fs.existsSync(path.join(CORE, e))));
check('no entry point is both specced and skipped', Object.keys(ENTRY_SPECS).every((e) => !(e in SKIPPED)));
check('every skip row gives a reason', Object.values(SKIPPED).every((r) => typeof r === 'string' && r.length > 10));
check('every dodd.mjs action in the registry has a plan case', registry.actions && Object.keys(registry.actions).every((a) => ENTRY_SPECS['ops/scripts/dodd.mjs'].cases.some((c) => c.name === `${a} --plan`)));

// 2. Changed files select the entry points that import them.
const hit = (files) => affectedEntries(files).entries.map((x) => x.entry);
check('a library selects the script that imports it', hit(['ops/scripts/lib/content-move.mjs']).includes('ops/scripts/move-content.mjs'));
check('a shared package file selects many entry points', hit(['packages/core-lib/src/is-main.mjs']).length >= 10, hit(['packages/core-lib/src/is-main.mjs']).length);
check('the action registry selects dodd.mjs', hit(['ops/scripts/lib/action-registry.json']).includes('ops/scripts/dodd.mjs'));
check('a script selects itself', hit(['ops/scripts/doctor.mjs']).includes('ops/scripts/doctor.mjs'));
check('docs and changelog fragments select nothing', hit(['docs/maintenance.md', 'changelog/unreleased/2026-12-18-x.md']).length === 0);
check('a change to the smoke spec selects every entry point', hit(['ops/scripts/lib/entry-smoke-specs.mjs']).length === known.size);
const orphan = affectedEntries(['ops/scripts/lib/no-such-module.mjs']);
check('a file no entry point reaches selects nothing and is reported', orphan.entries.length === 0 && orphan.unreached.length === 1);

// A deleted or renamed module selects whoever imported it (the base's edges count, not only the head's).
{
  const g = scratch('entry-smoke-graph');
  try {
    const git = (...a) => spawnSync('git', ['-C', g.dir, '-c', 'user.name=fixture', '-c', 'user.email=fixture@users.noreply.github.com', ...a], { encoding: 'utf8' });
    fs.mkdirSync(path.join(g.dir, 'ops', 'scripts', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(g.dir, 'ops', 'scripts', 'lib', 'content-move.mjs'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(g.dir, 'ops', 'scripts', 'move-content.mjs'), "import { x } from './lib/content-move.mjs';\nconsole.log(x);\n");
    git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'base');
    git('rm', '-q', 'ops/scripts/lib/content-move.mjs'); git('commit', '-q', '-m', 'delete the library');
    const entries = (opts) => affectedEntries(['ops/scripts/lib/content-move.mjs'], { root: g.dir, ...opts }).entries.map((x) => x.entry);
    check('a deleted library selects nothing when only the head is read (the gap)', entries({}).length === 0);
    check('a deleted library selects its former importer when the base is read', entries({ base: 'HEAD~1' }).includes('ops/scripts/move-content.mjs'), entries({ base: 'HEAD~1' }));
    fs.mkdirSync(path.join(g.dir, 'ops', 'scripts', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(g.dir, 'ops', 'scripts', 'lib', 'content-move2.mjs'), 'export const x = 1;\n');
    git('add', '-A'); git('commit', '-q', '-m', 'rename it');
    const renamed = affectedEntries(['ops/scripts/lib/content-move.mjs', 'ops/scripts/lib/content-move2.mjs'], { root: g.dir, base: 'HEAD~2' }).entries.map((x) => x.entry);
    check('a renamed library selects the importer through its old name', renamed.includes('ops/scripts/move-content.mjs'), renamed);
    // A staged `git mv` (not committed): status must list the old and the new path, not "old -> new" as one.
    git('mv', 'ops/scripts/lib/content-move2.mjs', 'ops/scripts/lib/content-move3.mjs');
    const staged = changedFiles('HEAD', g.dir);
    check('a staged git mv lists both paths', staged.includes('ops/scripts/lib/content-move2.mjs') && staged.includes('ops/scripts/lib/content-move3.mjs'), staged);
    git('reset', '-q', '--hard');
    fs.writeFileSync(path.join(g.dir, 'ops', 'scripts', 'move-content.mjs'), "import { x } from './lib/content-move2.mjs';\nconsole.log(x);\n");
    git('add', '-A'); git('commit', '-q', '-m', 'the importer uses content-move2');
    git('mv', 'ops/scripts/lib/content-move2.mjs', 'ops/scripts/lib/content-move4.mjs');
    const mv = changedFiles('HEAD', g.dir);
    check('a staged rename selects the former importer', affectedEntries(mv, { root: g.dir, base: 'HEAD' }).entries.some((x) => x.entry === 'ops/scripts/move-content.mjs'), mv);
  } finally { g.dispose(); }
}

// A deleted workspace package still reaches its importers: its folder is a package folder as of the base.
{
  const g = scratch('entry-smoke-pkg');
  try {
    const git = (...a) => spawnSync('git', ['-C', g.dir, '-c', 'user.name=fixture', '-c', 'user.email=fixture@users.noreply.github.com', ...a], { encoding: 'utf8' });
    fs.mkdirSync(path.join(g.dir, 'packages', 'foo', 'src'), { recursive: true });
    fs.mkdirSync(path.join(g.dir, 'ops', 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(g.dir, 'packages', 'foo', 'package.json'), JSON.stringify({ name: '@x/foo', version: '1.0.0' }));
    fs.writeFileSync(path.join(g.dir, 'packages', 'foo', 'src', 'a.mjs'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(g.dir, 'ops', 'scripts', 'move-content.mjs'), "import { a } from '@x/foo/src/a.mjs';\nconsole.log(a);\n");
    git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'base');
    git('rm', '-q', '-r', 'packages/foo'); git('commit', '-q', '-m', 'delete the package');
    const gone = ['packages/foo/src/a.mjs', 'packages/foo/package.json'];
    const without = affectedEntries(gone, { root: g.dir }).entries.map((x) => x.entry);
    const withBase = affectedEntries(gone, { root: g.dir, base: 'HEAD~1' }).entries.map((x) => x.entry);
    check('a deleted package selects nothing when only the head is read (the gap)', without.length === 0, without);
    check('a deleted package selects its importer when the base is read', withBase.includes('ops/scripts/move-content.mjs'), withBase);
  } finally { g.dispose(); }
}

// 3. The checks fail on a broken command.
const s = scratch('entry-smoke-selftest');
try {
  const mk = (name, body) => { const f = path.join(s.dir, name); fs.writeFileSync(f, body); return f; };
  const silent = mk('silent.mjs', '');
  const crash = mk('crash.mjs', 'throw new Error("boom");\n');
  const missing = mk('missing.mjs', 'import "./nope.mjs";\n');
  const noisy = mk('noisy.mjs', 'console.log("Cannot find module x");\n');
  const badJson = mk('badjson.mjs', 'console.log("hello");\n');
  const good = mk('good.mjs', 'console.log(JSON.stringify({ rows: [] }));\n');
  const problems = (file, c) => runCase(file, { name: 't', args: [], ...c }).problems.join('; ');
  check('a silent exit 0 fails', /printed nothing/.test(problems(silent, {})), problems(silent, {}));
  check('a crash fails on its exit code and its stack', /exit 1/.test(problems(crash, {})) && /stack trace/.test(problems(crash, {})), problems(crash, {}));
  check('a missing import fails', /missing-module|stack trace/.test(problems(missing, {})), problems(missing, {}));
  check('a clean exit that prints a missing-module error fails', /missing-module/.test(problems(noisy, {})), problems(noisy, {}));
  check('output that is not JSON fails when JSON is expected', /not JSON/.test(problems(badJson, { json: ['rows'] })), problems(badJson, { json: ['rows'] }));
  check('JSON without the key fails', /no "ok"/.test(problems(good, { json: ['ok'] })), problems(good, { json: ['ok'] }));
  const nul = mk('null.mjs', 'console.log("null");\n');
  check('JSON null is not an object when keys are expected', /null, not an object/.test(problems(nul, { json: ['rows'] })), problems(nul, { json: ['rows'] }));
  check('a JSON array is not an object when keys are expected', /not an object/.test(problems(mk('arr.mjs', 'console.log("[1]");\n'), { json: ['rows'] })));
  check('a good command passes', problems(good, { json: ['rows'] }) === '');
  check('an unexpected exit code fails', /exit 3/.test(problems(mk('three.mjs', 'console.log("x");process.exit(3)'), {})));
  check('an allowed exit code passes', problems(mk('one.mjs', 'console.log("x");process.exit(1)'), { exit: [0, 1] }) === '');
} finally {
  s.dispose();
}

// 4. Every spec, for real.
const results = runEntries(Object.keys(ENTRY_SPECS));
for (const r of results) check(`${r.entry} [${r.name}]`, r.ok, `${r.problems.join('; ')} :: ${r.tail ?? ''}`);

console.log(`${passed}/${passed + failed} entry-smoke checks passed`);
process.exit(failed ? 1 : 0);
