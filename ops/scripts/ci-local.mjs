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
//   node ops/scripts/ci-local.mjs [--changed [--base <ref>] [--pr-text <file>]] [--dir <checkout>] [--from <n>] [--skip <text>]...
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
// --changed       run typecheck and the CI steps selected by changed paths, then the always-run
//                 checks (leak scan, changelog, PR text). The paths are selected with the path map
//                 committed at --base, never the working tree's, so editing the map cannot narrow
//                 the run; a base with no map selects every group, and a change to a self-protected
//                 path (lib/path-map.mjs) selects every group.
// --base <ref>    compare staged, unstaged and untracked paths against this ref (default: origin/stage)
// --pr-text <file>  with --changed: leak-scan this file (the PR title and body), as pr-text.yml does
//
// With --changed the changelog check (`changelog-check.mjs --base <ref>`, committed changes only,
// as in the PR job; `SKIP=true` passes it like the skip-changelog label) and the PR text scan run
// after the steps, also when no group is selected. Without --pr-text the PR text scan is reported
// as not run. Not included: `pnpm install` (the checkout must be installed). Exit 0 when every command passed, 1 on a failure,
// 2 on a usage error.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ciSteps, runCiCommand } from './lib/ci-commands.mjs';
import { groupsFor, loadPathMapAt, parseRawDiff, resolveBase } from './lib/path-map.mjs';
import { loadRules } from './lib/leak-rules.mjs';

const SELF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);

function usage(msg) {
  console.error(`ci-local: ${msg}`);
  console.error('usage: node ops/scripts/ci-local.mjs [--changed [--base <ref>] [--pr-text <file>]] [--dir <checkout>] [--from <n>] [--skip <text>]... [--keep-going] [--no-leak-scan] [--require-denylist] [--list]');
  process.exit(2);
}

const KNOWN = new Set(['--list', '--keep-going', '--no-leak-scan', '--require-denylist', '--from', '--skip', '--dir', '--changed', '--base', '--pr-text', '--help', '-h']);
let dir = SELF;
let from = 1;
let base;
let prText;
const skips = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!KNOWN.has(a)) usage(`unknown argument ${a}`);
  if (a === '--help' || a === '-h') {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport ')[0].split('\n').slice(1).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(0);
  }
  if (a === '--from' || a === '--skip' || a === '--dir' || a === '--base' || a === '--pr-text') {
    const v = argv[++i];
    if (v === undefined || v.startsWith('--')) usage(`${a} needs a value`);
    if (a === '--from') {
      from = Number(v);
      if (!Number.isInteger(from) || from < 1) usage(`--from takes a command number (1 or more), not ${v}`);
    } else if (a === '--skip') skips.push(v);
    else if (a === '--base') base = v;
    else if (a === '--pr-text') prText = path.resolve(v);
    else dir = path.resolve(v);
  }
}
const flag = (n) => argv.includes(n);
const changed = flag('--changed');
if ((base || prText) && !changed) usage(`${base ? '--base' : '--pr-text'} needs --changed`);
base ??= 'origin/stage';
const spec = base; // what was asked for; `base` becomes the resolved commit

const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
/** { files, typeChanged }: staged and unstaged changes against `commit` (with their modes), and untracked paths. */
function changedPaths(commit) {
  const diff = ['diff', '--raw', '--no-renames', '-z'];
  const staged = parseRawDiff(git(...diff, '--cached', commit, '--'));
  const unstaged = parseRawDiff(git(...diff, '--'));
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean);
  // An untracked symlink, or a folder that is a repository of its own (listed with a trailing slash), is as unjudgeable as a tracked one.
  const linked = untracked.filter((file) => file.endsWith('/') || fs.lstatSync(path.join(dir, file)).isSymbolicLink());
  return {
    files: [...new Set([...staged.files, ...unstaged.files, ...untracked])],
    typeChanged: [...new Set([...staged.typeChanged, ...unstaged.typeChanged, ...linked])],
  };
}

const started = Date.now();
const elapsed = () => ((Date.now() - started) / 1000).toFixed(1);
let steps;
let selection;
try {
  steps = ciSteps(dir);
  if (changed) {
    // The map is read at the base tip, the changed paths come from the merge base, as for a pull request.
    const { sha, mergeBase } = resolveBase(dir, base);
    base = sha;
    console.log(`ci-local: base ${spec} is ${sha}; changed paths since the merge base ${mergeBase.slice(0, 12)}`);
    const { files, typeChanged } = changedPaths(mergeBase);
    // The base's map, never the working tree's: a change that edits the map must not narrow its own run.
    const map = loadPathMapAt(dir, sha);
    const groups = map?.groups ?? [...new Set(steps.map((step) => /^contains\(env\.CI_GROUPS, '(\w+)'\)$/.exec(step.condition ?? '')?.[1]).filter(Boolean))];
    selection = map ? { ...groupsFor(map, files, typeChanged), count: files.length } : { groups, unmapped: [], protectedPaths: [], typeChanged: [], count: files.length, noMap: true };
    selection.all = groups;
    for (const step of steps) {
      if (step.condition === undefined) continue;
      step.group = /^contains\(env\.CI_GROUPS, '(\w+)'\)$/.exec(step.condition)?.[1];
      if (!step.group) throw new Error(`unsupported CI gate for ${step.command}: ${step.condition}`);
    }
    // Typecheck first, followed by shared CI setup and the gated steps in workflow order.
    const typecheck = steps.findIndex(({ command }) => command === 'pnpm -r typecheck');
    if (typecheck > 0) steps.unshift(...steps.splice(typecheck, 1));
  }
} catch (e) {
  const context = changed ? ` could not select checks against ${spec}:` : '';
  console.error(`ci-local:${context} ${e.message}`);
  process.exit(1);
}

// A group the base's map does not declare (a PR adding one) is never skipped.
const selected = ({ group }) => !selection || !group || selection.groups.includes(group) || !selection.all.includes(group);
if (selection && !selection.groups.length && !steps.some(({ group }) => group && !selection.all.includes(group))) {
  const why = selection.count ? 'changed paths do not affect self-tests' : 'no changed paths';
  console.log(`ci-local: no CI commands selected against ${spec} (${why}); nothing to run (${elapsed()} s)`);
  if (flag('--list')) process.exit(0);
  steps = []; // the always-run checks below still run
}
if (flag('--list')) {
  for (const step of steps.filter(selected)) console.log(step.command);
  process.exit(0);
}
if (steps.length && from > steps.length) usage(`--from ${from}: ci.yml has ${steps.length} commands`);
if (selection && steps.length) {
  if (selection.noMap) console.log(`ci-local: ${spec} has no path map, so every group is selected`);
  if (selection.typeChanged.length) console.log(`ci-local: symlink, submodule or mode changes select every group: ${selection.typeChanged.slice(0, 10).map((file) => JSON.stringify(file)).join(', ')}${selection.typeChanged.length > 10 ? ', ...' : ''}`);
  if (selection.protectedPaths.length) console.log(`ci-local: self-protected paths select every group: ${selection.protectedPaths.slice(0, 10).map((file) => JSON.stringify(file)).join(', ')}${selection.protectedPaths.length > 10 ? ', ...' : ''}`);
  console.log(`ci-local: selected ${selection.groups.join(', ')} from ${selection.count} changed path(s) against ${spec}`);
  const omitted = selection.all.filter((group) => !selection.groups.includes(group));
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

// The always-run set of the path map, beside the leak scan: the changelog job and pr-text.yml.
let changelog = 'not run';
let prTextScan = 'not run';
if (changed && (!failed.length || flag('--keep-going'))) {
  const script = path.join(dir, 'ops', 'scripts', 'changelog-check.mjs');
  if (fs.existsSync(script)) {
    console.log(`$ changelog check --base ${base}`);
    const r = spawnSync(process.execPath, [script, '--base', base], { cwd: dir, stdio: 'inherit' });
    changelog = r.status === 0 ? 'ok' : `FAILED (exit ${r.status ?? 'none'})`;
    if (r.status !== 0) failed.push({ n: 'changelog', c: `changelog check --base ${base}`, status: r.status });
  } else changelog = 'skipped (no changelog-check.mjs in this checkout)';
  if (!prText) prTextScan = 'not run (pass --pr-text <file> with the PR title and body)';
  else {
    console.log('$ leak scan of the PR text');
    const r = spawnSync(process.execPath, [path.join(SELF, 'ops', 'scripts', 'leak-scan.mjs'), '--root', dir, ...(scanLeaks ? ['--require-denylist'] : []), '--text', prText], { cwd: dir, stdio: 'inherit' });
    prTextScan = r.status === 0 ? `clean${scanLeaks ? '' : ' (generic rules only, no org denylist found)'}` : `FAILED (exit ${r.status ?? 'none'})`;
    if (r.status !== 0) failed.push({ n: 'pr-text', c: 'leak scan of the PR text', status: r.status });
  }
} else if (changed) {
  changelog = 'not run (stopped at the first failure)';
  prTextScan = changelog;
}

const secs = changed ? elapsed() : ((Date.now() - started) / 1000).toFixed(0);
const isCommand = (f) => typeof f.n === 'number';
const passed = ran - failed.filter(isCommand).length;
console.log('');
console.log(`ci-local: ${steps.length} CI commands, ${ran} run, ${passed} passed, ${failed.filter(isCommand).length} failed, ${skipped} skipped; leak scan ${leak}${changed ? `; changelog ${changelog}; PR text ${prTextScan}` : ''} (${secs} s)`);
if (failed.length) {
  for (const f of failed) console.log(`  failed: ${isCommand(f) ? `[${f.n}] ` : ''}${f.c}`);
  const first = failed.find(isCommand);
  if (first && !flag('--keep-going')) {
    const rest = argv.filter((a, i) => a !== '--from' && argv[i - 1] !== '--from');
    console.log(`  resume: node ops/scripts/ci-local.mjs ${[...rest, '--from', String(first.n)].join(' ')}`);
  }
  process.exit(1);
}
