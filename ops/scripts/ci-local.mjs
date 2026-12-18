#!/usr/bin/env node
// Run, in this checkout, exactly the commands CI runs: every `- run:` step of
// .github/workflows/ci.yml except `pnpm install` (lib/ci-commands.mjs, the list
// release.mjs --prepare replays too), then the leak scan with --require-denylist
// (CI's leak-scan job on a push). A profile's verify.full calls it so that
// `wt verify --full` passing means CI's checks pass (docs/worktrees.md).
//
// The org denylist behind that scan is private and only exists in the owner's layout
// (leak-scan.mjs, "denylist"). With none found, and none asked for, the scan is
// SKIPPED with a warning, so a clone elsewhere can run the commands. It still FAILS
// when LEAK_SCAN_DENYLIST or LEAK_SCAN_DENYLIST_FILE is set but gives no terms
// (an unreadable file, an empty list), or when --require-denylist is passed.
//
//   node ops/scripts/ci-local.mjs [--changed [--base <ref>]] [--dir <checkout>] [--from <n>] [--skip <text>]...
//                                 [--keep-going] [--no-leak-scan] [--require-denylist] [--list]
//
// --list          print the CI commands, one per line, and exit (nothing runs)
// --from <n>      start at command n (1-based, as numbered in the output), to resume
// --skip <text>   leave out every command containing <text> (repeatable), for what
//                 the caller already ran (verify.quick: `--skip typecheck`)
// --no-leak-scan  leave out the leak scan (verify.quick already runs one)
// --require-denylist  fail the leak scan when no org denylist is found (default: skip it, with a warning)
// --keep-going    run every command and report all failures (default: stop at the first)
// --dir <path>    the checkout to run in (default: this script's)
// --changed       run typecheck and the CI steps selected by changed paths
// --base <ref>    compare staged, unstaged and untracked paths against this ref (default: origin/stage)
//
// Not included: the changelog job (a PR-only check against the PR's base; run
// changelog-check.mjs --base origin/stage beside it) and `pnpm install` (the
// checkout must be installed). Exit 0 when every command passed, 1 on a failure,
// 2 on a usage error.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ciSteps, runCiCommand } from './lib/ci-commands.mjs';
import { CI_GROUPS, selectGroups } from './lib/ci-paths.mjs';
import { loadRules } from './lib/leak-rules.mjs';

const SELF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);

function usage(msg) {
  console.error(`ci-local: ${msg}`);
  console.error('usage: node ops/scripts/ci-local.mjs [--changed [--base <ref>]] [--dir <checkout>] [--from <n>] [--skip <text>]... [--keep-going] [--no-leak-scan] [--require-denylist] [--list]');
  process.exit(2);
}

const KNOWN = new Set(['--list', '--keep-going', '--no-leak-scan', '--require-denylist', '--from', '--skip', '--dir', '--changed', '--base', '--help', '-h']);
let dir = SELF;
let from = 1;
let base;
const skips = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!KNOWN.has(a)) usage(`unknown argument ${a}`);
  if (a === '--help' || a === '-h') {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport ')[0].split('\n').slice(1).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(0);
  }
  if (a === '--from' || a === '--skip' || a === '--dir' || a === '--base') {
    const v = argv[++i];
    if (v === undefined || v.startsWith('--')) usage(`${a} needs a value`);
    if (a === '--from') {
      from = Number(v);
      if (!Number.isInteger(from) || from < 1) usage(`--from takes a command number (1 or more), not ${v}`);
    } else if (a === '--skip') skips.push(v);
    else if (a === '--base') base = v;
    else dir = path.resolve(v);
  }
}
const flag = (n) => argv.includes(n);
const changed = flag('--changed');
if (base && !changed) usage('--base needs --changed');
base ??= 'origin/stage';

function changedPaths() {
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
  const commit = git('rev-parse', '--verify', '--end-of-options', `${base}^{commit}`).trim();
  const diff = ['diff', '--name-only', '--no-renames', '-z'];
  return [...new Set([
    ...git(...diff, '--cached', commit, '--').split('\0'),
    ...git(...diff, '--').split('\0'),
    ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0'),
  ].filter(Boolean))];
}

const started = Date.now();
const elapsed = () => ((Date.now() - started) / 1000).toFixed(1);
let steps;
let selection;
try {
  steps = ciSteps(dir);
  if (changed) {
    const files = changedPaths();
    selection = { ...selectGroups(files), count: files.length };
    for (const step of steps) {
      if (step.condition === undefined) continue;
      step.group = /^contains\(env\.CI_GROUPS, '(\w+)'\)$/.exec(step.condition)?.[1];
      if (!CI_GROUPS.includes(step.group)) throw new Error(`unsupported CI gate for ${step.command}: ${step.condition}`);
    }
    // Typecheck first, followed by shared CI setup and the gated steps in workflow order.
    const typecheck = steps.findIndex(({ command }) => command === 'pnpm -r typecheck');
    if (typecheck > 0) steps.unshift(...steps.splice(typecheck, 1));
  }
} catch (e) {
  const context = changed ? ` could not select checks against ${base}:` : '';
  console.error(`ci-local:${context} ${e.message}`);
  process.exit(1);
}

if (selection && !selection.groups.length) {
  const why = selection.count ? 'changed paths do not affect self-tests' : 'no changed paths';
  console.log(`ci-local: no CI commands selected against ${base} (${why}); nothing to run (${elapsed()} s)`);
  process.exit(0);
}
const selected = ({ group }) => !selection || !group || selection.groups.includes(group);
if (flag('--list')) {
  for (const step of steps.filter(selected)) console.log(step.command);
  process.exit(0);
}
if (from > steps.length) usage(`--from ${from}: ci.yml has ${steps.length} commands`);
if (selection) {
  console.log(`ci-local: selected ${selection.groups.join(', ')} from ${selection.count} changed path(s) against ${base}`);
  const omitted = CI_GROUPS.filter((group) => !selection.groups.includes(group));
  if (omitted.length) console.log(`ci-local: skipped groups ${omitted.join(', ')} (no changed path selects them)`);
  if (selection.unmapped.length) console.log(`ci-local: unmapped paths select every group: ${selection.unmapped.slice(0, 10).map((file) => JSON.stringify(file)).join(', ')}${selection.unmapped.length > 10 ? ', ...' : ''}`);
}

const failed = [];
let ran = 0;
let skipped = 0;
console.log(`ci-local: ${steps.length} CI commands from ${path.join(dir, '.github', 'workflows', 'ci.yml')}`);
for (let i = 0; i < steps.length; i++) {
  const n = i + 1;
  const step = steps[i];
  const c = step.command;
  const skip = !selected(step) ? `${step.group} group not selected`
    : n < from ? 'before --from'
    : skips.some((s) => c.includes(s)) ? 'matches --skip' : '';
  if (skip) {
    console.log(`[${n}/${steps.length}] skip  ${c}${changed ? ` (${skip})` : ''}`);
    skipped++;
    continue;
  }
  console.log(`[${n}/${steps.length}] $ ${c}`);
  const t = Date.now();
  // DODD_NO_BROWSER=1: no self-test may open a browser tab or start a dashboard here.
  const status = runCiCommand(c, { cwd: dir, env: { ...process.env, DODD_NO_BROWSER: "1" } });
  ran++;
  if (status !== 0) {
    failed.push({ n, c, status });
    console.log(`[${n}/${steps.length}] FAILED (exit ${status}, ${((Date.now() - t) / 1000).toFixed(1)} s): ${c}`);
    if (!flag('--keep-going')) break;
  }
}

let leak = 'not run (--no-leak-scan)';
// Skip only when nothing asked for a denylist and none exists here: the owner's layout has one, a clone elsewhere does not.
let haveDenylist = false;
try {
  haveDenylist = loadRules(dir).deny.length > 0;
} catch { /* an unreadable denylist file: leave it to the scan to fail */ }
const askedForDenylist = flag('--require-denylist') || Boolean(process.env.LEAK_SCAN_DENYLIST || process.env.LEAK_SCAN_DENYLIST_FILE);
const scanLeaks = haveDenylist || askedForDenylist;
if (!flag('--no-leak-scan') && !scanLeaks && (!failed.length || flag('--keep-going'))) {
  console.log('ci-local: WARNING: no org denylist found, so the leak scan is skipped (CI runs it with the org denylist).');
  console.log("ci-local:   set LEAK_SCAN_DENYLIST_FILE=<path to a pack's leak-denylist.txt> to run it, or pass --require-denylist to fail instead.");
  leak = 'skipped (no org denylist found)';
} else if (!flag('--no-leak-scan') && (!failed.length || flag('--keep-going'))) {
  console.log('$ leak scan --require-denylist');
  const r = spawnSync(process.execPath, [path.join(SELF, 'ops', 'scripts', 'leak-scan.mjs'), '--root', dir, '--require-denylist'], { cwd: dir, stdio: 'inherit' });
  leak = r.status === 0 ? 'clean' : `FAILED (exit ${r.status ?? 'none'})`;
  if (r.status !== 0) failed.push({ n: 'leak', c: 'leak scan --require-denylist', status: r.status });
} else if (!flag('--no-leak-scan')) leak = 'not run (stopped at the first failure)';

const secs = changed ? elapsed() : ((Date.now() - started) / 1000).toFixed(0);
const passed = ran - failed.filter((f) => f.n !== 'leak').length;
console.log('');
console.log(`ci-local: ${steps.length} CI commands, ${ran} run, ${passed} passed, ${failed.filter((f) => f.n !== 'leak').length} failed, ${skipped} skipped; leak scan ${leak} (${secs} s)`);
if (failed.length) {
  for (const f of failed) console.log(`  failed: ${f.n === 'leak' ? '' : `[${f.n}] `}${f.c}`);
  const first = failed.find((f) => f.n !== 'leak');
  if (first && !flag('--keep-going')) {
    const rest = argv.filter((a, i) => a !== '--from' && argv[i - 1] !== '--from');
    console.log(`  resume: node ops/scripts/ci-local.mjs ${[...rest, '--from', String(first.n)].join(' ')}`);
  }
  process.exit(1);
}
