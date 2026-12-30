#!/usr/bin/env node
// Bring a workspace up to date with this core: the workspace changes a release
// needs (config keys, content.yaml kinds, renames). upgrade.mjs runs it after an
// upgrade; run it by hand on a stale workspace. docs/shipping.md, "Workspace migrations".
//
//   node ops/scripts/migrate.mjs [--ws <workspace>]            # status: what each migration would do
//   node ops/scripts/migrate.mjs --apply [--yes]               # apply the pending automatic ones
//   node ops/scripts/migrate.mjs --apply <id> [--yes]          # one migration, including one that needs consent
//   node ops/scripts/migrate.mjs --skip <id>                   # decline one, so status and doctor stop asking
//   node ops/scripts/migrate.mjs --json                        # status as JSON (doctor, the dashboard)
//   node ops/scripts/migrate.mjs --plan --json                 # the dry run: each pending migration's plan and declared writes
//   node ops/scripts/migrate.mjs --revert <run id> [--yes]     # undo one --apply run (its journaled writes), newest first
//
// The workspace is --ws, else DODD_HOME. Status changes nothing.
// --apply shows the plan and asks first (unless --yes) and makes one run: every write
// is journaled in <state>/migrations/runs/<run id>/ (lib/migration-runs.mjs), a failed
// run is reverted, and <state>/migrations.json records what ran with its run id.
// --txn <id> names the update transaction a run belongs to, and --rules-later leaves the lines about Dodd's rules
// (lib/core-rules-said.mjs) to the caller (upgrade.mjs passes both). Migrations that need consent (they change user-level
// settings, or need a dry run read first) only run when named with --apply <id>.
// --home, --allow-running and --migrations <dir> are for tests (a fake home, no process check, a folder of
// fixture migrations instead of <core>/migrations).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { rulesTwice, rulesWritten } from './lib/core-rules-said.mjs';
import { JOURNALED_FROM, applyRun, loadMigrations, makeContext, migrationStatus, revertMigrationRun, skipMigration } from './lib/migrations.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const fail = (msg) => {
  console.error(`migrate: ${msg}`);
  process.exit(2);
};

const wsArg = opt('--ws') || process.env.DODD_HOME;
if (!wsArg) fail('pass --ws <workspace> (or set DODD_HOME)');
const WS = path.resolve(wsArg);
if (!fs.existsSync(path.join(WS, 'content'))) fail(`${WS} has no content/ folder; is it a workspace?`);
const version = JSON.parse(fs.readFileSync(path.join(CORE, 'package.json'), 'utf8')).version;

const migrations = await loadMigrations(CORE, opt('--migrations') ? path.resolve(opt('--migrations')) : undefined);
const ctx = makeContext({ ws: WS, core: CORE, home: opt('--home') ? path.resolve(opt('--home')) : undefined, allowRunning: flag('--allow-running') });
const byId = (x) => migrations.find((m) => m.id === x || m.id.startsWith(`${x}-`)) || fail(`no migration '${x}' (known: ${migrations.map((m) => m.id).join(', ')})`);

const LABEL = { done: 'done', pending: 'PENDING', consent: 'NEEDS YES', manual: 'NEEDS YOU', skipped: 'skipped', error: 'ERROR' };
const print = (rows) => {
  for (const r of rows) console.log(`  ${LABEL[r.state].padEnd(9)}  ${r.id}  ${r.title}${r.detail && r.state !== 'done' ? `\n             ${r.detail}` : r.detail ? `  (${r.detail})` : ''}`);
};

async function confirm(question) {
  if (flag('--yes')) return true;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
  rl.close();
  return a === 'y';
}

async function run(list) {
  const r = await applyRun(ctx, list, { coreVersion: version, txn: opt('--txn') ?? null });
  for (const x of r.results) console.log(`\n== ${x.id}\n  done${x.changed.length ? `: ${x.changed.join(', ')}` : ''}`);
  if (r.ok) {
    console.log(`\nRun ${r.run} (undo: migrate.mjs --revert ${r.run})`);
    // upgrade.mjs says it itself, at the end: until then its update can still go back.
    if (!flag('--rules-later')) for (const line of rulesWritten(WS, r.run)) console.log(line);
    return;
  }
  console.log(`\n== ${r.failed}`);
  const undone = r.revert.state === 'reverted' ? 'every write of this run was undone' : `these files changed since and were left alone: ${r.revert.conflicts.join(', ')}`;
  fail(`${r.failed} failed${r.error.code ? ` (${r.error.code})` : ''}: ${r.error.message}\nRun ${r.run} was reverted (${r.revert.state}): ${undone}. Nothing after it ran.`);
}

if (opt('--revert')) {
  const id = opt('--revert');
  if (!(await confirm(`Revert migration run ${id}?`))) {
    console.log('Nothing changed.');
    process.exit(0);
  }
  let r;
  try { r = revertMigrationRun(WS, id); } catch (e) { fail(e.message); }
  if (r.state === 'reverted') console.log(`Run ${id} reverted; its migrations are pending again.`);
  else {
    console.error([`Run ${id} is partial: changed since the run, left alone:\n  ${r.conflicts.join('\n  ')}`, rulesTwice(WS, CORE)].filter(Boolean).join('\n'));
    process.exit(1);
  }
  process.exit(0);
}

const rows = await migrationStatus(ctx, migrations);

if (flag('--plan')) {
  const plan = rows.filter((r) => ['pending', 'consent'].includes(r.state)).map((r) => ({ id: r.id, title: r.title, consent: r.consent, state: r.state, plan: r.detail, writes: r.writes }));
  console.log(JSON.stringify({ workspace: WS, core: version, journaledFrom: JOURNALED_FROM, migrations: plan }, null, 2));
  process.exit(0);
}

if (flag('--json')) {
  console.log(JSON.stringify({ workspace: WS, core: version, migrations: rows }, null, 2));
  process.exit(0);
}

if (opt('--skip')) {
  const m = byId(opt('--skip'));
  const r = rows.find((x) => x.id === m.id);
  if (!['consent', 'manual'].includes(r.state)) fail(`${m.id} is ${r.state}: only a migration that needs a yes or a person can be skipped`);
  skipMigration(WS, m.id);
  console.log(`Recorded ${m.id} as skipped. migrate.mjs --apply ${m.id} still runs it.`);
  process.exit(0);
}

console.log(`Workspace ${WS}, core ${version}:`);
print(rows);

if (rows.some((r) => r.state === 'error')) fail('a migration could not check this workspace (ERROR above)');

if (!flag('--apply')) {
  const pending = rows.filter((r) => r.state === 'pending').length;
  const asks = rows.filter((r) => ['consent', 'manual'].includes(r.state));
  if (pending) console.log(`\n${pending} pending: run with --apply to apply them.`);
  for (const r of asks) console.log(r.state === 'consent' ? `\n${r.id} needs your yes: migrate.mjs --apply ${r.id} (or --skip ${r.id}).` : `\n${r.id} needs a decision: see above.`);
  if (!pending && !asks.length) console.log('\nUp to date.');
  process.exit(0);
}

const named = opt('--apply');
if (named) {
  const m = byId(named);
  const r = rows.find((x) => x.id === m.id);
  if (r.state === 'done') {
    console.log(`\n${m.id} is not needed here.`);
    process.exit(0);
  }
  if (r.state === 'manual') fail(`${m.id} needs a decision first: ${r.detail}`);
  if (!(await confirm(`\nApply ${m.id}?`))) {
    console.log('Nothing changed.');
    process.exit(0);
  }
  await run([m]);
} else {
  const list = migrations.filter((m) => rows.find((r) => r.id === m.id).state === 'pending');
  if (!list.length) {
    console.log('\nNothing to apply automatically.');
  } else if (await confirm(`\nApply ${list.length} pending migration(s)?`)) {
    await run(list);
  } else {
    console.log('Nothing changed.');
    process.exit(0);
  }
  const later = rows.filter((r) => r.state === 'consent');
  for (const r of later) console.log(`\n${r.id} needs your yes: migrate.mjs --apply ${r.id} (or --skip ${r.id}).`);
}
