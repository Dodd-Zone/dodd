#!/usr/bin/env node
// Self-test for council-report.mjs: which review merged pull requests needed, over real merges in a small git repository in a temporary folder.
//
//   node ops/scripts/council-report.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { lastMerges, reportLines, reviewOfMerge } from './council-report.mjs';
import { inSample, parseReviewRule } from './lib/review-gate.mjs';
import { RULE_TEXT } from './fixtures/council-pr-world.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail)}` : ''}`);
  }
};
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'council-report-selftest-'));
process.on('exit', () => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }));
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};
const commit = (files, message) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true });
    fs.writeFileSync(path.join(cwd, f), text);
  }
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
};
const manifest = (over = {}) => JSON.stringify({ name: '@x/ui', private: true, exports: { '.': './src/a.ts' }, ...over }, null, 2) + '\n';
git('init', '-q', '-b', 'stage');
commit({ 'docs/a.md': 'one\ntwo\n', 'docs/old.md': 'a\nb\nc\nd\ne\n', 'packages/ui/package.json': manifest(), 'packages/ui/src/a.ts': 'export const a = 1;\n' }, 'root');
let n = 0;
const land = (files, before = () => {}) => {
  git('checkout', '-q', '-b', `pr-${++n}`);
  before();
  commit(files, 'work');
  git('checkout', '-q', 'stage');
  git('merge', '-q', '--no-ff', '-m', 'Merge pull request', `pr-${n}`);
  return { number: n, merged_at: `2026-01-0${n}T00:00:00Z`, updated_at: `2026-01-0${n}T00:00:00Z`, merge_commit_sha: git('rev-parse', 'HEAD'), user: { id: 53573740 } };
};
const pulls = [
  land({ 'docs/a.md': 'one\n2\n' }),
  land({ 'packages/ui/package.json': manifest({ exports: { '.': './src/a.ts', './b': './src/b.ts' } }), 'packages/ui/src/b.ts': 'export const b = 1;\n' }),
  land({ 'packages/ui/package.json': manifest({ exports: { '.': './src/a.ts', './b': './src/b.ts' }, scripts: { postinstall: 'x' } }) }),
  land({ 'docs/new.md': 'a\nb\nc\nd\nE\n', 'docs/long.md': `${'line\n'.repeat(200)}` }, () => git('mv', 'docs/old.md', 'docs/new.md')),
  land({ 'docs/pic.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]) }),
];

// --- the list
const closed = { number: 99, merged_at: null, updated_at: '2026-02-01T00:00:00Z' };
let merges = lastMerges({ cwd, count: 60, page: () => [closed, ...pulls] });
check('the merged pull requests, newest first, each with the commits it merged', merges.map((m) => m.number).join() === '5,4,3,2,1' && merges.every((m) => m.head === git('rev-parse', `pr-${m.number}`) && git('rev-parse', `${m.merge}^1`) === m.base) && merges[0].author === 53573740, merges);
const full = Array.from({ length: 99 }, () => closed);
let asked = 0;
const pages = [[pulls[0], ...full], [pulls[4], ...full], []];
merges = lastMerges({ cwd, count: 2, page: (i) => { asked++; return pages[i - 1]; } });
check('a full page is followed by the next one until nothing newer can come', merges.map((m) => m.number).join() === '5,1' && asked === 3, { merges, asked });
check('a pull request that did not land as a merge, or an unreadable list, throws', [() => lastMerges({ cwd, count: 1, page: () => [{ ...pulls[0], merge_commit_sha: git('rev-parse', 'pr-1') }] }), () => lastMerges({ cwd, count: 1, page: () => ({}) })].every((f) => { try { f(); } catch { return true; } return false; }));

// --- the review each needed
const rule = parseReviewRule(RULE_TEXT);
const of = (number, people = () => null) => reviewOfMerge({ cwd, merge: lastMerges({ cwd, count: 9, page: () => pulls }).find((m) => m.number === number), rule, people });
const is = (r, before, after, why) => r.before === before && r.after === after && why.test(r.reason);
check('a line of documentation: one before, none now', is(of(1), 'one', 'none', /a small change/), of(1));
check('unless its authors rule it out', is(of(1, () => 'somebody else'), 'one', 'one', /somebody else/));
check('a new export of a private package: full before, one now', is(of(2), 'full', 'one', /without a new check/), of(2));
check('another key of that manifest stays full', is(of(3), 'full', 'full', /package\.json/), of(3));
check('a long change with a moved file: its lines are counted', is(of(4), 'one', 'one', /^202 changed lines/), of(4));
check('a picture: its lines cannot be read', is(of(5), 'one', 'one', /cannot be read/), of(5));

// --- the text
const sha = (first) => first.padEnd(40, '0');
const lines = reportLines([{ number: 1, merge: sha('00000005'), before: 'one', after: 'none', reason: 'a' }, { number: 2, merge: sha('00000006'), before: 'one', after: 'none', reason: 'b' }, { number: 3, merge: sha('00000005'), before: 'full', after: 'one', reason: 'c' }, { number: 4, merge: sha('1'), before: 'full', after: 'full', reason: 'd' }], 5).join('\n');
check('the shares, each change that leaves the full review, and the sample of the small ones', lines === ['4 merged pull requests', 'before: full 2 (50%), one 2 (50%)', 'now:    full 1 (25%), one 1 (25%), none 2 (50%)', 'no longer a full review:', '  #3: c', 'no review needed:', '  #1: a', '  #2: b', 'to look at later (one in 5):', '  #1: a'].join('\n'), lines);
check('about one in five commits is in the sample', Math.abs(Array.from({ length: 5000 }, (_, i) => inSample(sha((i * 7919).toString(16).padStart(8, '0')), 5)).filter(Boolean).length - 1000) < 100);

console.log(`council-report selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
