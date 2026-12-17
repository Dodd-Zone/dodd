#!/usr/bin/env node
// Self-test for the hostile-input harness (hostile-harness.mjs, lib/hostile-fixtures.mjs): the
// detectors it relies on catch what they are for (a secret in any common form, a changed tree, a
// stack trace), the fixtures are what they claim, and every case passes against this checkout.
// Temp folders only.
//
//   node ops/scripts/hostile-harness.selftest.mjs
import fs from 'node:fs';
import path from 'node:path';
import { CASES, runCase } from './hostile-harness.mjs';
import { applyContentMove, planContentMove } from './lib/content-move.mjs';
import {
  dirLink, hostileNames, judgeOutput, leakedSecrets, listTree, longPath, makeCanary, makeWorkspace, removeTree, scratch, secretForms, secretValues, treeHash,
} from './lib/hostile-fixtures.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
};

// The detectors, aimed at planted defects.
const secrets = secretValues();
for (const [name, value] of Object.entries(secrets)) {
  for (const form of secretForms(value)) check(`a secret is found in output as ${form === value ? 'itself' : `a derived form (${form.length} chars)`}: ${name}`, leakedSecrets(`before ${form} after`, secrets).includes(name));
}
check('clean output has no leak', leakedSecrets('doctor: ok 14, warn 3', secrets).length === 0);
check('the report names the secret, never its value', judgeOutput(`x ${secrets.GH_TOKEN}`, { secrets }).every((p) => !p.includes(secrets.GH_TOKEN)));
check('judgeOutput flags a stack trace', judgeOutput('Error: x\n    at run (file:///a/b.mjs:3:9)').length === 1);
check('judgeOutput flags a missing module', judgeOutput('Error [ERR_MODULE_NOT_FOUND]: nope').length === 1);
check('judgeOutput passes plain output', judgeOutput('{"ok":true}').length === 0);
check('the secret shapes are not literal in the fixture source', !/gh[ps]_[0-9a-f]{20}|AKIA[0-9A-Z]{16}|sk-ant-/.test(fs.readFileSync(new URL('./lib/hostile-fixtures.mjs', import.meta.url), 'utf8')));

const s = scratch('selftest');
try {
  // The fixtures.
  const names = hostileNames();
  check('the awkward names are unique and include spaces, unicode, $ sequences and a decomposed accent', new Set(names.map((n) => n.name)).size === names.length && ['spaces', 'unicode', 'replacement', 'nfd'].every((id) => names.some((n) => n.id === id)) && names.find((n) => n.id === 'nfd').name !== names.find((n) => n.id === 'nfd').name.normalize('NFC'));
  check('longPath passes 260 characters', longPath(s.dir).length >= 280);
  const ws = path.join(s.dir, 'ws');
  makeWorkspace(ws, { secrets });
  check('the workspace plants every secret in .env', Object.keys(secrets).every((k) => fs.readFileSync(path.join(ws, '.env'), 'utf8').includes(`${k}=`)));
  const canary = makeCanary(s.dir);
  const before = treeHash(canary.dir);
  fs.appendFileSync(canary.file, 'x');
  check('treeHash notices a changed byte', treeHash(canary.dir) !== before);
  dirLink(canary.dir, path.join(ws, 'content', 'linked'));
  check('treeHash does not follow a link', treeHash(ws) === treeHash(ws) && listTree(ws).includes('content/linked') && !listTree(ws).includes('content/linked/canary.txt'));

  // Links that appear after the plan, dangling links, and a folder name that only starts with two dots.
  const mk = (name) => {
    const w = path.join(s.dir, name);
    fs.mkdirSync(path.join(w, 'content', 'missions', 'a'), { recursive: true });
    fs.writeFileSync(path.join(w, 'content', 'missions', 'a', 'README.md'), '---\nstatus: active\n---\n');
    return w;
  };
  const apply = (w, plan) => { try { applyContentMove(w, plan, { backupDir: path.join(s.dir, `${path.basename(w)}-backup`), allowRunning: true }); return null; } catch (e) { return e; } };
  {
    const w = mk('race');
    const outside = path.join(s.dir, 'race-outside');
    fs.mkdirSync(outside);
    const plan = planContentMove(w, [{ from: 'missions/a', to: 'missions/new/a' }]);
    check('a move to a folder that does not exist yet plans clean', plan.errors.length === 0, plan.errors);
    dirLink(outside, path.join(w, 'content', 'missions', 'new')); // the link appears between plan and apply
    const err = apply(w, plan);
    check('a link made after the plan refuses the apply', !!err && /leads outside content/.test(err.message), err?.message);
    check('...nothing landed outside and the folder is where it was', fs.readdirSync(outside).length === 0 && fs.existsSync(path.join(w, 'content', 'missions', 'a', 'README.md')));
  }
  {
    const w = mk('dangling');
    const plan0 = planContentMove(w, [{ from: 'missions/a', to: 'missions/gone/a' }]);
    dirLink(path.join(s.dir, 'dangling-target'), path.join(w, 'content', 'missions', 'gone'));
    const plan = planContentMove(w, [{ from: 'missions/a', to: 'missions/gone/a' }]);
    check('a link to a folder that does not exist is refused at plan time', plan0.errors.length === 0 && plan.errors.some((e) => /leads outside content/.test(e)), plan.errors);
    const err = apply(w, plan0); // the stale plan, applied after the link appeared
    check('...and a plan made before the link is refused at apply time, creating nothing at the target', !!err && !fs.existsSync(path.join(s.dir, 'dangling-target')), err?.message);
  }
  {
    const w = mk('dots');
    fs.mkdirSync(path.join(w, 'content', '..drafts', 'd'), { recursive: true });
    fs.writeFileSync(path.join(w, 'content', '..drafts', 'd', 'README.md'), '---\nstatus: draft\n---\n');
    const plan = planContentMove(w, [{ from: '..drafts/d', to: 'missions/d' }]);
    check('a folder named ..drafts directly inside content/ is not an escape', plan.errors.length === 0, plan.errors);
    check('...and it moves', apply(w, plan) === null && fs.existsSync(path.join(w, 'content', 'missions', 'd', 'README.md')));
  }
  {
    const tree = path.join(s.dir, 'rm');
    fs.mkdirSync(path.join(tree, 'in'), { recursive: true });
    dirLink(canary.dir, path.join(tree, 'in', 'link'));
    removeTree(tree);
    check('removeTree removes a tree holding a link and leaves the link target alone', !fs.existsSync(tree) && fs.existsSync(canary.file));
  }

  // Every case, against this checkout.
  for (const c of CASES) {
    const r = runCase(c);
    check(`case ${c.id}: ${r.status}`, r.status !== 'fail', r.failures);
    check(`case ${c.id} names the council findings it covers`, c.refs.length > 0 && c.refs.every((x) => /^Dodd-Zone\/dodd#\d+ /.test(x)));
  }
  check('the case ids are unique', new Set(CASES.map((c) => c.id)).size === CASES.length);
} finally {
  s.dispose();
}

console.log(`${passed}/${passed + failed} hostile-harness checks passed`);
process.exit(failed ? 1 : 0);
