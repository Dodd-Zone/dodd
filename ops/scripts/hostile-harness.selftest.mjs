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
import {
  dirLink, hostileNames, judgeOutput, leakedSecrets, listTree, longPath, makeCanary, makeWorkspace, scratch, secretForms, secretValues, treeHash,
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
