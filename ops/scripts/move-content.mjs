#!/usr/bin/env node
// Move folders inside a workspace's content/ (a session to another mission, a mission
// to a new name, ...) and keep every reference to them working: links, content paths
// written in other files, the lesson and proposal queues, task sources. Moves that need
// judgement go through this script; a layout change from the core is a migration, which
// can use the same library (lib/content-move.mjs).
//
//   node ops/scripts/move-content.mjs --ws <workspace> --move <from>=<to> [--move ...] [--apply]
//   node ops/scripts/move-content.mjs --rollback <backup folder>/manifest.json
//
// Paths are content-relative: --move "missions/2026-01-01-x/sessions/s=missions/2026-02-01-y/sessions/s".
// Without --apply it prints what it would change. With --apply it refuses while the
// dashboard runs (its jobs write the queues), backs up every file it changes to
// <state>/content-moves/<time>/ (or --backup <dir>) and writes a manifest there, which
// --rollback replays (it refuses while the dashboard runs, too, and keeps a file that was
// changed since the move beside the one that comes back). Folder names stay the same unless the move renames them, so
// wiki-links and session ids keep working.
//
// Options: --project <old>=<new> also renames a task's project: field; --allow-running
// skips the dashboard check (tests only).
import path from 'node:path';
import { applyContentMove, planContentMove, rollbackContentMove } from './lib/content-move.mjs';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const opts = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []));
const fail = (msg) => {
  console.error(`move-content: ${msg}`);
  process.exit(2);
};
const pair = (s, what) => {
  const i = String(s ?? '').indexOf('=');
  if (i <= 0) fail(`${what} takes <from>=<to>, got "${s}"`);
  return { from: s.slice(0, i).trim(), to: s.slice(i + 1).trim() };
};

if (opt('--rollback')) {
  let m;
  try {
    m = rollbackContentMove(path.resolve(opt('--rollback')), { allowRunning: flag('--allow-running') });
  } catch (e) {
    fail(e.message);
  }
  for (const copy of m.kept) console.log(`changed since the move, kept: ${copy}`);
  console.log(`rolled back ${m.renamed.length} move(s) and ${m.files.length} file(s) in ${m.workspace}`);
  process.exit(0);
}

const WS = opt('--ws') ? path.resolve(opt('--ws')) : process.env.DODD_HOME;
if (!WS) fail('--ws <workspace> is required (or DODD_HOME)');
const moves = opts('--move').map((m) => pair(m, '--move'));
if (!moves.length) fail('nothing to move: give one or more --move <from>=<to>');
const projectRenames = Object.fromEntries(opts('--project').map((p) => pair(p, '--project')).map((p) => [p.from, p.to]));

const plan = planContentMove(WS, moves, { projectRenames });
console.log(`Workspace: ${WS}\n`);
for (const m of plan.moves) console.log(`  move  content/${m.from}\n     -> content/${m.to}`);
console.log(`\n  ${plan.files.length} file(s) to rewrite (${plan.files.reduce((n, f) => n + f.n, 0)} references)`);
for (const f of plan.files.slice(0, 40)) console.log(`    ${f.newRel}${f.newRel !== f.oldRel ? `  (was ${f.oldRel})` : ''}: ${f.n}`);
if (plan.files.length > 40) console.log(`    ... and ${plan.files.length - 40} more`);
for (const s of plan.state) console.log(`  ${path.relative(WS, s.file)}: ${s.n} key(s) or value(s)`);
if (plan.steps) console.log(`  ${plan.steps} next-step key(s) change`);
if (plan.errors.length) fail(`cannot move:\n- ${plan.errors.join('\n- ')}`);
if (!flag('--apply')) {
  console.log('\nDry run: nothing changed. Close the dashboard and add --apply to move.');
  process.exit(0);
}
try {
  const r = applyContentMove(WS, plan, { backupDir: opt('--backup'), allowRunning: flag('--allow-running') });
  console.log(`\nDone. To undo: node ops/scripts/move-content.mjs --rollback "${r.manifest}"`);
} catch (e) {
  fail(e.message);
}
