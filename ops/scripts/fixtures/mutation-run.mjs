#!/usr/bin/env node
// Mutation proof of a guard: break it on purpose and show that a self-test fails. Reproduces the "mutated guard" tables of the path map PRs.
//
//   node ops/scripts/fixtures/mutation-run.mjs <mutations.json> [--only <substring>]
//
// <mutations.json> is a list of { name, file, from, to, tests: ["council-status", ...] }: in a scratch copy of the committed
// tree (createScratch; never this checkout), `from` is replaced by `to` once in `file`, each named ops/scripts/<test>.selftest.mjs
// runs, and the mutation counts as caught when at least one of them reports a FAIL line. The copy is restored between mutations.
// Exit 0 when every mutation is caught, 1 when one survives (print it) or does not apply (the guard moved: update the list).
// A self-test that crashes without a FAIL line does not count as catching a mutation. Dependencies are linked into the copy (node_modules and packages/job-config/node_modules, as junctions on Windows).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScratch } from '../lib/scratch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
const onlyAt = argv.indexOf('--only');
const only = onlyAt >= 0 ? argv[onlyAt + 1] : null;
const listFile = argv.find((a, i) => !a.startsWith('--') && i !== (onlyAt >= 0 ? onlyAt + 1 : -1));
if (!listFile) {
  console.error('usage: node ops/scripts/fixtures/mutation-run.mjs <mutations.json> [--only <substring>]');
  process.exit(2);
}
const list = JSON.parse(fs.readFileSync(path.resolve(listFile), 'utf8')).filter((m) => !only || m.name.includes(only));

const scratch = createScratch('mutation-run');
let missed = 0;
try {
  const dir = path.join(scratch.dir, 'tree');
  fs.mkdirSync(dir, { recursive: true });
  // the committed tree (a mutation never starts from uncommitted edits), extracted into the scratch copy
  // relative names for tar: GNU tar reads `C:` in an absolute Windows path as a remote host
  execFileSync('git', ['archive', '--format=tar', '-o', path.join(scratch.dir, 'tree.tar'), 'HEAD'], { cwd: ROOT });
  execFileSync('tar', ['-xf', 'tree.tar', '-C', 'tree'], { cwd: scratch.dir });
  // some self-tests read `git ls-files`: the copy is a repository of its own (before the dependency links, which are not tracked)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=mutation', '-c', 'user.email=mutation', ...args], { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'tree');
  for (const rel of ['node_modules', 'packages/job-config/node_modules']) {
    const from = path.join(ROOT, rel);
    if (fs.existsSync(from) && !fs.existsSync(path.join(dir, rel))) fs.symlinkSync(from, path.join(dir, rel), 'junction');
  }
  for (const m of list) {
    const file = path.join(dir, m.file);
    const original = fs.readFileSync(file, 'utf8');
    if (!original.includes(m.from)) {
      console.log(`NOT APPLICABLE  ${m.name}: ${m.file} has no ${JSON.stringify(m.from.slice(0, 50))}`);
      missed++;
      continue;
    }
    fs.writeFileSync(file, original.replace(m.from, () => m.to));
    const rows = [];
    try {
      for (const t of m.tests) {
        const r = spawnSync(process.execPath, [path.join(dir, 'ops', 'scripts', `${t}.selftest.mjs`)], { cwd: dir, encoding: 'utf8', env: process.env, maxBuffer: 1 << 26 });
        const failed = ((r.stdout || '') + (r.stderr || '')).split('\n').filter((l) => l.startsWith('FAIL ')).length;
        rows.push({ t, failed, crashed: r.status !== 0 && !failed });
      }
    } finally {
      fs.writeFileSync(file, original);
    }
    const caught = rows.some((x) => x.failed > 0);
    if (!caught) missed++;
    console.log(`${caught ? 'caught' : 'SURVIVED'}  ${m.name}: ${rows.map((x) => `${x.t} ${x.failed} FAIL${x.crashed ? ' (crashed)' : ''}`).join('; ')}`);
  }
} finally {
  scratch.remove();
}
console.log(`mutations: ${list.length - missed} of ${list.length} caught`);
process.exit(missed ? 1 : 0);
