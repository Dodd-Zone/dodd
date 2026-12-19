#!/usr/bin/env node
// Mutation proof of a guard: break it on purpose and show that a self-test fails. Reproduces the "mutated guard" tables of the path map PRs.
//
//   node ops/scripts/fixtures/mutation-run.mjs <mutations.json> [--only <substring>] [--jobs <n>]
//
// <mutations.json> is a list of { name, file, from, to, tests: ["council-status", ...] }: in a scratch copy of the committed
// tree (createScratch; never this checkout), `from` is replaced by `to` once in `file`, each named ops/scripts/<test>.selftest.mjs
// runs, and the mutation counts as caught when at least one of them reports a FAIL line. The copy is restored between mutations; --jobs <n> (default up to 4) runs mutations in parallel, each in a copy of its own.
// Exit 0 when every mutation is caught, 1 when one survives (print it) or does not apply (the guard moved: update the list).
// A self-test that crashes without a FAIL line does not count as catching a mutation. Dependencies are linked into the copy (node_modules and packages/job-config/node_modules, as junctions on Windows).
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScratch } from '../lib/scratch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
const valueOf = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
const only = valueOf('--only');
const jobs = Math.max(1, Math.min(Number(valueOf('--jobs') ?? Math.min(4, os.availableParallelism())) || 1, 8));
const flagValues = new Set(['--only', '--jobs'].flatMap((fl) => (argv.includes(fl) ? [argv.indexOf(fl) + 1] : [])));
const listFile = argv.find((x, i) => !x.startsWith('--') && !flagValues.has(i));
if (!listFile) {
  console.error('usage: node ops/scripts/fixtures/mutation-run.mjs <mutations.json> [--only <substring>] [--jobs <n>]');
  process.exit(2);
}
const list = JSON.parse(fs.readFileSync(path.resolve(listFile), 'utf8')).filter((m) => !only || m.name.includes(only));

const TIMEOUT_MS = 15 * 60 * 1000;
const run = (file, cwd) => new Promise((resolve) => {
  // a self-test that hangs is killed (counted as a crash, which never catches a mutation) instead of stalling the run
  const child = spawn(process.execPath, [file], { cwd, env: process.env, windowsHide: true, timeout: TIMEOUT_MS });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('error', () => resolve({ status: 1, out }));
  child.on('close', (status) => resolve({ status, out }));
});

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
  // one copy of the tree per worker: a mutation edits its worker's copy only, and the copy is restored after each one
  const trees = [dir];
  for (let w = 1; w < Math.min(jobs, list.length); w++) {
    const copy = path.join(scratch.dir, `tree${w}`);
    fs.cpSync(dir, copy, { recursive: true });
    trees.push(copy);
  }
  for (const t of trees) {
    for (const rel of ['node_modules', 'packages/job-config/node_modules']) {
      const from = path.join(ROOT, rel);
      if (fs.existsSync(from) && !fs.existsSync(path.join(t, rel))) fs.symlinkSync(from, path.join(t, rel), 'junction');
    }
  }
  const lines = new Array(list.length);
  let next = 0;
  await Promise.all(trees.map(async (tree) => {
    for (let i = next++; i < list.length; i = next++) {
      const m = list[i];
      const file = path.join(tree, m.file);
      const original = fs.readFileSync(file, 'utf8');
      if (!original.includes(m.from)) {
        lines[i] = { missed: true, text: `NOT APPLICABLE  ${m.name}: ${m.file} has no ${JSON.stringify(m.from.slice(0, 50))}` };
        continue;
      }
      fs.writeFileSync(file, original.replace(m.from, () => m.to));
      const rows = [];
      try {
        for (const t of m.tests) {
          const r = await run(path.join(tree, 'ops', 'scripts', `${t}.selftest.mjs`), tree);
          const failed = r.out.split('\n').filter((l) => l.startsWith('FAIL ')).length;
          rows.push({ t, failed, crashed: r.status !== 0 && !failed });
        }
      } finally {
        fs.writeFileSync(file, original);
      }
      const caught = rows.some((x) => x.failed > 0);
      lines[i] = { missed: !caught, text: `${caught ? 'caught' : 'SURVIVED'}  ${m.name}: ${rows.map((x) => `${x.t} ${x.failed} FAIL${x.crashed ? ' (crashed)' : ''}`).join('; ')}` };
    }
  }));
  for (const l of lines) {
    console.log(l.text);
    if (l.missed) missed++;
  }
} finally {
  scratch.remove();
}
console.log(`mutations: ${list.length - missed} of ${list.length} caught`);
process.exit(missed ? 1 : 0);
