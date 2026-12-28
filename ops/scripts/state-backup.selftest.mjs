// Recovery self-test for package 2.2: a fresh Git clone reads the shareable
// records and reports private state as absent; a private backup restores pending
// items and receipts; an interrupted restore can be rerun. Disposable fixtures only.
//   cd packages/tasks && node --import tsx ../../ops/scripts/state-backup.selftest.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { answerAndDeliver, askDecision, listDecisions, openTaskStore } from '../../packages/tasks/src/index.ts';
import { RESTORE_MARKER, planStateBackup, recoveryStatus, restoreState, verifyStateBackup } from '../../packages/core-lib/src/state-backup.mjs';
import { run } from './state-backup.mjs';

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const Database = createRequire(path.join(core, 'packages', 'run-state', 'package.json'))('better-sqlite3');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-state-backup-'));
let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=selftest', '-c', 'user.email=selftest@example.com',
  '-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${path.join(tmp, 'no-hooks')}`, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const files = (dir) => fs.readdirSync(dir, { recursive: true }).map((p) => p.split(path.sep).join('/')).filter((p) => fs.statSync(path.join(dir, p)).isFile()).sort();
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const json = async (argv) => { const r = await run([...argv, '--json']); return { code: r.code, doc: JSON.parse(r.out) }; };

let db;
try {
  // A workspace with tracked content and private state, written through the real entry points.
  const ws = path.join(tmp, 'ws');
  const st = path.join(ws, '.dodd');
  put(path.join(ws, '.gitignore'), '.env\n.dodd/\n');
  put(path.join(ws, 'dodd.config.yaml'), 'instance: {}\n');
  const store = openTaskStore({ contentDir: path.join(ws, 'content'), stateDir: st });
  const task = store.create({ title: 'Pick a backup folder' });
  const asked = askDecision(st, { question: 'Which folder holds the backup?', options: ['Local disk', 'Network share'], asked_by: { kind: 'task', ref: task.id } });
  answerAndDeliver(store, st, asked.id, 'Local disk');
  const pending = askDecision(st, { question: 'Keep job logs in the backup?', options: ['Yes', 'No'], asked_by: { kind: 'job', ref: 'nightly' } });
  put(path.join(st, 'knowledge-updates', 'KU-1.json'), '{"id":"KU-1"}');
  put(path.join(st, 'knowledge-updates', 'KU-1.receipt.json'), '{"status":"applied"}');
  // Files no layout entry names (as #233 adds) are covered by their private directory.
  put(path.join(st, 'knowledge-updates', 'related', 'R-1.json'), '{"receipt":"related"}');
  put(path.join(st, 'lessons', 'activations.json'), '{"activations":[]}');
  put(path.join(st, 'knowledge-updates', '0a1b.lock'), 'stale');
  put(path.join(st, 'lessons', 'index.json'), '{}');
  put(path.join(st, 'packs', 'demo', 'queue', 'p.json'), '{"pending":1}');
  put(path.join(st, 'cache', 'ci', 'x.json'), '{}');
  put(path.join(st, 'presence', 's1.json'), '{}');
  put(path.join(st, 'mystery', 'note.txt'), 'keep me');
  // A run-state row still only in the WAL: a plain file copy would lose it.
  fs.mkdirSync(path.join(st, 'jobs'), { recursive: true });
  db = new Database(path.join(st, 'jobs', 'run-state.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('wal_autocheckpoint = 0');
  db.exec('create table runs (id text)');
  db.prepare('insert into runs values (?)').run('r1');
  ok(fs.statSync(path.join(st, 'jobs', 'run-state.db-wal')).size > 0, 'the writer keeps its row in the WAL');

  // Fresh clone: only what Git carries.
  git(ws, 'init', '-q');
  git(ws, 'add', '-A');
  git(ws, 'commit', '-q', '-m', 'workspace');
  const clone = path.join(tmp, 'clone');
  const cst = path.join(clone, '.dodd');
  git(tmp, 'clone', '-q', ws, clone);
  ok(!fs.existsSync(cst), 'Git carries no private state');
  const cloned = openTaskStore({ contentDir: path.join(clone, 'content'), stateDir: cst }).get(task.id);
  ok(cloned?.body.includes(`(${asked.id}):** Which folder holds the backup? -> Local disk`), 'the delivered answer is readable from the clone through the task store');
  let s = await json(['status', '--ws', clone]);
  ok(s.code === 0 && s.doc.state === 'absent' && s.doc.present.length === 0, 'private state is reported absent, not as an error');
  ok(['decisions/', 'knowledge-updates/', 'jobs/', 'tasks/', 'packs/'].every((p) => s.doc.absent.includes(p)), `absent locations: ${s.doc.absent}`);
  ok(/^private state: absent: .*restore/.test((await run(['status', '--ws', clone])).out));
  ok((await json(['status', '--ws', ws])).doc.state === 'present');

  // Plan: classification by directory rule.
  const plan = planStateBackup(st);
  const carried = plan.files.map((f) => f.path);
  ok(carried.includes('knowledge-updates/related/R-1.json') && carried.includes('lessons/activations.json'), 'unnamed files in private folders are carried');
  ok(carried.includes(`decisions/${pending.id}.json`) && carried.includes('knowledge-updates/KU-1.receipt.json') && carried.includes('packs/demo/queue/p.json'));
  ok(!carried.includes('lessons/index.json') && !carried.includes('jobs/run-state.db-wal') && !carried.includes('knowledge-updates/0a1b.lock')
    && !carried.some((p) => /^(cache|presence)\//.test(p)), 'never-backup paths are skipped');
  ok(plan.unknown.join() === 'mystery/note.txt', `unknown paths are carried and listed: ${plan.unknown}`);
  ok(planStateBackup(st, { optional: false }).skipped.some((x) => x.path.startsWith('activity/')), '--required-only skips optional logs');

  // Create and verify.
  const bak = path.join(tmp, 'backup');
  // While Dodd still runs for the workspace the backup says so; a lease whose process is gone does not count.
  const lease = path.join(st, 'run', 'scheduler.lease.json');
  const held = (pid) => put(lease, JSON.stringify({ version: 1, pid, instanceId: 'x', startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString() }));
  held(process.pid);
  const live = await run(['create', path.join(tmp, 'live'), '--ws', ws]);
  ok(live.code === 0 && /WARNING: Dodd still runs for this workspace \(scheduler pid \d+\).*dodd stop/.test(live.out), live.out);
  held(spawnSync(process.execPath, ['-e', '']).pid);
  ok(!/WARNING/.test((await run(['create', path.join(tmp, 'gone'), '--ws', ws])).out), 'a lock whose owner is gone is no running writer');
  fs.rmSync(path.join(st, 'run'), { recursive: true });
  ok((await run(['create', bak, '--ws', ws])).code === 0);
  ok(!fs.readdirSync(tmp).some((x) => x.includes('.partial-')), 'no partial backup folder is left');
  ok((await run(['create', bak, '--ws', ws])).code === 1, 'an existing backup folder is never overwritten');
  ok((await run(['create', path.join(st, 'b'), '--ws', ws])).code === 1 && (await run(['create', path.join(st, '..b'), '--ws', ws])).code === 1, 'a backup inside the state folder is refused');
  const v = verifyStateBackup(bak);
  ok(v.ok && v.files.find((f) => f.path === 'jobs/run-state.db')?.method === 'sqlite-online-backup', 'databases go through the online backup');
  ok((await run(['verify', bak])).code === 0);
  if (process.platform !== 'win32') ok((fs.statSync(bak).mode & 0o077) === 0 && (fs.statSync(path.join(bak, 'state', 'knowledge-updates', 'KU-1.receipt.json')).mode & 0o077) === 0, 'backup is owner-only');
  db.close();
  db = null;

  // A changed or extra file fails verification and restores nothing.
  const bad = path.join(tmp, 'tampered');
  fs.cpSync(bak, bad, { recursive: true });
  put(path.join(bad, 'state', 'decisions', `${pending.id}.json`), '{}');
  put(path.join(bad, 'state', 'extra.txt'), 'x');
  const tv = verifyStateBackup(bad);
  ok(!tv.ok && tv.problems.includes(`changed: decisions/${pending.id}.json`) && tv.problems.includes('not in the manifest: extra.txt'), `${tv.problems}`);
  ok((await run(['restore', bad, '--ws', clone])).code === 1 && !fs.existsSync(cst), 'an invalid backup writes nothing');

  // A differing local file stops the restore before any write.
  put(path.join(cst, 'decisions', `${pending.id}.json`), '{"local":true}');
  const c = restoreState(bak, cst, { merge: true });
  ok(!c.ok && c.reason === 'conflicts' && c.conflicts.join() === `decisions/${pending.id}.json`);
  ok(files(cst).join() === `decisions/${pending.id}.json`, 'a conflict writes nothing');
  fs.rmSync(cst, { recursive: true });

  // Hard-kill the restore after 3 files, then rerun it.
  const total = v.files.length;
  const killed = spawnSync(process.execPath, [path.join(core, 'packages', 'core-lib', 'src', 'fixtures', 'state-restore-interrupt.mjs'), 'after-file', bak, cst, '3'], { encoding: 'utf8', timeout: 60_000 });
  ok(killed.status !== 0 && killed.status !== 3, `restore was killed (status ${killed.status}, signal ${killed.signal})`);
  ok(recoveryStatus(cst).state === 'restore-incomplete' && (await json(['status', '--ws', clone])).doc.state === 'restore-incomplete');
  ok(files(cst).filter((p) => p !== RESTORE_MARKER).length === 3 && !files(cst).some((p) => p.endsWith('.tmp')), 'whole files only');
  const r1 = await json(['restore', bak, '--ws', clone]);
  ok(r1.code === 0 && r1.doc.restored === total - 3 && r1.doc.already === 3, JSON.stringify(r1.doc));
  ok((await json(['restore', bak, '--ws', clone])).doc.reason === 'target-not-empty', 'a finished restore is not added to again without --merge');
  const r2 = await json(['restore', bak, '--ws', clone, '--merge']);
  ok(r2.code === 0 && r2.doc.restored === 0 && r2.doc.already === total, 'a merge after a finished restore writes nothing');
  ok(recoveryStatus(cst).state === 'present' && !fs.existsSync(path.join(cst, RESTORE_MARKER)));
  ok(files(cst).join() === v.files.map((f) => f.path).sort().join(), 'the restored tree is exactly the backup');

  // Pending items and receipts come back through their entry points, once each.
  const open = listDecisions(cst, { open: true });
  ok(open.length === 1 && open[0].id === pending.id && listDecisions(cst).length === 2, 'pending decision restored once');
  ok(read(cst, 'knowledge-updates', 'KU-1.receipt.json') === '{"status":"applied"}' && read(cst, 'knowledge-updates', 'related', 'R-1.json') === '{"receipt":"related"}');
  ok(read(cst, 'lessons', 'activations.json') === '{"activations":[]}' && read(cst, 'packs', 'demo', 'queue', 'p.json') === '{"pending":1}' && read(cst, 'mystery', 'note.txt') === 'keep me');
  const rdb = new Database(path.join(cst, 'jobs', 'run-state.db'), { readonly: true });
  ok(rdb.prepare('select count(*) as c from runs').get().c === 1, 'the WAL-only run is restored');
  rdb.close();
  ok(git(clone, 'status', '--porcelain') === '', 'restored state stays untracked');
} finally {
  db?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`state-backup selftest: ${n} checks passed`);
