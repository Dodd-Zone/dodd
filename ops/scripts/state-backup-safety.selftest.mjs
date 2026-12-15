// Safety self-test for state-backup: strict command line, refusal to restore into
// existing state, SQLite side files and drivers, links, destinations inside the
// workspace and manifest path checks. Disposable fixtures only.
//   node ops/scripts/state-backup-safety.selftest.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createStateBackup, planStateBackup, restoreState, verifyStateBackup } from '../../packages/core-lib/src/state-backup.mjs';
import { sqliteBackup } from './lib/staging.mjs';
import { run } from './state-backup.mjs';

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const Database = createRequire(path.join(core, 'packages', 'run-state', 'package.json'))('better-sqlite3');
const backupDb = sqliteBackup(core);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-state-backup-safety-'));
let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const tree = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((p) => p.split(path.sep).join('/')).sort().join() : '');
const rejects = async (p, m) => { try { await p; } catch (e) { return m.test(e.message); } return false; };
const dbs = [];
const links = [];
const junction = (to, at) => { fs.symlinkSync(to, at, 'junction'); links.push(at); };
const walDb = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('wal_autocheckpoint = 0');
  db.exec('create table t (v text)');
  db.prepare('insert into t values (?)').run('row');
  dbs.push(db);
  return db;
};

try {
  const ws = path.join(tmp, 'ws');
  const st = path.join(ws, '.dodd');
  put(path.join(ws, 'dodd.config.yaml'), 'instance: {}\n');
  put(path.join(st, 'decisions', 'Q-1.json'), '{"q":1}');
  put(path.join(st, 'lessons', 'queue.json'), '[]');
  put(path.join(st, 'lessons', 'queue.json.lock'), '{"pid":1}');
  put(path.join(st, 'sessions', 'dismissed', 'S-1'), '');
  put(path.join(st, 'packs', 'demo', 'notes.db'), 'not a database');
  walDb(path.join(st, 'packs', 'demo', 'cache.db'));
  const bak = path.join(tmp, 'bak');

  // 1. Strict command line: nothing is read or written on a usage error.
  const target = path.join(tmp, 'target');
  const tst = path.join(target, '.dodd');
  fs.mkdirSync(target);
  put(path.join(target, 'dodd.config.yaml'), 'instance: {}\n');
  const usage = async (argv, env = {}) => (await run(argv, { ...env }, tmp)).code === 2;
  ok(await usage(['create', bak, '--dry-run', '--ws', ws]) && !fs.existsSync(bak), 'create --dry-run is refused, not run');
  ok(/--ws=<value> is not accepted: write --ws <value>/.test((await run(['create', bak, `--ws=${ws}`], {}, tmp)).out) && !fs.existsSync(bak), '--ws=<folder> is refused with its own message');
  ok(await usage(['create', bak], { DODD_HOME: ws }) && !fs.existsSync(bak), 'create ignores DODD_HOME and needs --ws');
  ok((await run(['create', bak, '--ws', ws], {}, tmp)).code === 0, (await run(['verify', bak])).out);
  ok(await usage(['restore', bak, '--dry-run', '--ws', target]) && !fs.existsSync(tst), 'restore --dry-run is refused, not run');
  ok(await usage(['restore', bak, `--ws=${target}`], { DODD_HOME: target }) && !fs.existsSync(tst), 'restore --ws=<folder> is refused');
  ok(await usage(['restore', bak], { DODD_HOME: target }) && !fs.existsSync(tst), 'restore ignores DODD_HOME and needs --ws');
  for (const argv of [['restore', bak, 'extra', '--ws', target], ['restore', bak, '--ws'], ['restore', bak, '--ws', target, '--ws', target],
    ['verify', bak, '--ws', target], ['status', '-x'], ['backup', bak], [], ['plan', '--merge']]) ok(await usage(argv), `usage error: ${argv.join(' ')}`);
  ok(!fs.existsSync(tst));
  ok(await usage(['create', '', '--ws', ws]) && await usage(['restore', '  ', '--ws', target]), 'an empty folder argument is a usage error');
  const typo = path.join(tmp, 'typo-ws');
  {
    const r = await run(['restore', bak, '--ws', typo]);
    ok(r.code === 1 && /not a Dodd workspace/.test(r.out) && !fs.existsSync(typo), 'restore into a mistyped --ws creates nothing');
    ok((await run(['create', path.join(tmp, 'bk-typo'), '--ws', typo])).code === 1 && !fs.existsSync(path.join(tmp, 'bk-typo')), 'create needs a workspace too');
  }
  ok((await run(['status', '--json'], { DODD_HOME: ws }, tmp)).code === 0 && JSON.parse((await run(['status', '--json'], { DODD_HOME: ws }, tmp)).out).state === 'present', 'status keeps the DODD_HOME fallback');

  // 3 and 5. Side files are skipped for every SQLite database; a .db that is not SQLite is carried as a file.
  const plan = planStateBackup(st);
  const carried = plan.files.map((f) => f.path);
  ok(!carried.some((p) => /-(wal|shm)$/.test(p)) && plan.skipped.some((s) => s.path === 'packs/demo/cache.db-wal'), 'pack database side files are skipped');
  ok(plan.notSqlite.join() === 'packs/demo/notes.db' && carried.includes('packs/demo/notes.db'));
  ok(carried.includes('lessons/queue.json') && !carried.includes('lessons/queue.json.lock'), 'the lessons queue lock is never backed up');
  const v = verifyStateBackup(bak);
  ok(v.files.find((f) => f.path === 'packs/demo/cache.db')?.method === 'sqlite-online-backup' && !v.files.find((f) => f.path === 'packs/demo/notes.db').method);
  const copy = new Database(path.join(bak, 'state', 'packs', 'demo', 'cache.db'), { readonly: true });
  ok(copy.prepare('select count(*) as c from t').get().c === 1, 'the WAL row is in the online copy');
  copy.close();
  const sides = fs.readdirSync(path.join(bak, 'state', 'packs', 'demo')).filter((x) => /-(wal|shm)$/.test(x));
  const after = verifyStateBackup(bak);
  ok(after.ok && after.notes.length === sides.length, `opening a database in the backup does not invalidate it: ${after.problems}`);

  // 4. Without a driver, a database with write-ahead data fails instead of losing rows.
  ok(await rejects(createStateBackup(st, path.join(tmp, 'nodriver')), /No SQLite driver.*packs\/demo\/cache\.db-wal/), 'no driver with WAL data fails');
  ok(!fs.existsSync(path.join(tmp, 'nodriver')) && !fs.readdirSync(tmp).some((x) => x.includes('.partial-')));

  // A backup that would not verify is never published (here a driver that leaves an extra file).
  const sneaky = async (src, dest) => { await backupDb(src, dest); fs.writeFileSync(`${dest}.extra`, 'x'); };
  ok(await rejects(createStateBackup(st, path.join(tmp, 'unverified'), { backupDb: sneaky }), /does not verify.*not in the manifest: packs\/demo\/cache\.db\.extra/), 'create verifies before publishing');
  ok(!fs.existsSync(path.join(tmp, 'unverified')) && !fs.readdirSync(tmp).some((x) => x.startsWith('unverified.partial-')));

  // An existing destination is never written into.
  fs.mkdirSync(path.join(tmp, 'exists'));
  put(path.join(tmp, 'exists', 'mine.txt'), 'keep');
  { const r = await run(['create', path.join(tmp, 'exists'), '--ws', ws]); ok(r.code === 1 && /already exists/.test(r.out) && tree(path.join(tmp, 'exists')) === 'mine.txt', 'an existing folder is refused up front'); }

  // Without a driver, a rollback journal holding data also fails the backup.
  const st8 = path.join(tmp, 'ws8', '.dodd');
  fs.mkdirSync(path.join(st8, 'jobs'), { recursive: true });
  { const d8 = new Database(path.join(st8, 'jobs', 'run-state.db')); d8.exec('create table t (v text)'); d8.close(); }
  put(path.join(st8, 'jobs', 'run-state.db-journal'), 'hot journal');
  ok(await rejects(createStateBackup(st8, path.join(tmp, 'nodriver8')), /No SQLite driver.*jobs\/run-state\.db-journal/), 'no driver with a hot journal fails');

  // A half-restored state folder is never backed up: it would verify yet lack state.
  const wsr = path.join(tmp, 'wsr');
  put(path.join(wsr, 'dodd.config.yaml'), 'instance: {}\n');
  put(path.join(wsr, '.dodd', 'decisions', 'Q-1.json'), '{}');
  put(path.join(wsr, '.dodd', 'restore-incomplete.json'), '{"backup":"x"}');
  {
    const r = await run(['create', path.join(tmp, 'bk-half'), '--ws', wsr]);
    ok(r.code === 1 && /restore into this state folder is incomplete.*Rerun the restore/.test(r.out) && !fs.existsSync(path.join(tmp, 'bk-half')) && !fs.readdirSync(tmp).some((x) => x.startsWith('bk-half.partial-')), 'create refuses while a restore is incomplete');
  }

  // 7. A destination inside the workspace is refused.
  ok((await run(['create', path.join(ws, 'content', 'bk'), '--ws', ws])).code === 1 && !fs.existsSync(path.join(ws, 'content')), 'inside the workspace is refused');
  // ... also through a junction into it, and (on Windows) under a different letter case.
  junction(ws, path.join(tmp, 'ws-link'));
  ok((await run(['create', path.join(tmp, 'ws-link', 'content', 'bk'), '--ws', ws])).code === 1 && !fs.existsSync(path.join(ws, 'content')), 'inside the workspace through a junction is refused');
  if (process.platform === 'win32') ok((await run(['create', path.join(ws.toUpperCase(), 'content', 'bk'), '--ws', ws])).code === 1 && !fs.existsSync(path.join(ws, 'content')), 'inside the workspace in another letter case is refused');

  // 2. Restore refuses a target that holds private state; --merge adds only missing files.
  put(path.join(tst, 'decisions', 'Q-0.json'), '{"q":0}');
  let r = await run(['restore', bak, '--ws', target, '--json']);
  ok(r.code === 1 && JSON.parse(r.out).reason === 'target-not-empty' && tree(tst) === 'decisions,decisions/Q-0.json', 'existing state is not added to without --merge');
  r = await run(['restore', bak, '--ws', target, '--merge', '--json']);
  ok(r.code === 0 && fs.existsSync(path.join(tst, 'decisions', 'Q-0.json')) && fs.existsSync(path.join(tst, 'decisions', 'Q-1.json')), 'merge adds the missing files and keeps the rest');

  // An incomplete restore from another backup blocks this one.
  const t6 = path.join(tmp, 't6', '.dodd');
  put(path.join(t6, 'restore-incomplete.json'), '{"backup":"another"}');
  ok(restoreState(bak, t6).reason === 'other-restore-incomplete' && tree(t6) === 'restore-incomplete.json', 'another backup is refused while a restore is incomplete');

  // The final check catches a file that changed after it was written; the marker stays.
  const t7 = path.join(tmp, 't7', '.dodd');
  const late = restoreState(bak, t7, { afterFile: (i, rel) => { if (i === 1) fs.appendFileSync(path.join(t7, ...rel.split('/')), 'x'); } });
  ok(!late.ok && late.reason === 'verify-failed' && fs.existsSync(path.join(t7, 'restore-incomplete.json')), `a file changed after writing fails the restore: ${late.reason}`);

  // A file where a folder should be is a conflict, not a crash.
  const t9 = path.join(tmp, 't9', '.dodd');
  put(path.join(t9, 'decisions'), 'a file');
  const blocked = restoreState(bak, t9, { merge: true });
  ok(!blocked.ok && blocked.conflicts.includes('decisions/Q-1.json'), 'a file on the path is a conflict');

  // A stale side file beside a database the restore would create is a conflict.
  const t2 = path.join(tmp, 't2', '.dodd');
  put(path.join(t2, 'packs', 'demo', 'cache.db-wal'), 'stale');
  const stale = restoreState(bak, t2, { merge: true });
  ok(!stale.ok && stale.conflicts.includes('packs/demo/cache.db-wal') && !fs.existsSync(path.join(t2, 'packs', 'demo', 'cache.db')), 'a stale WAL blocks the database restore');

  // 6. A junction standing in for a restore location fails the backup; restore does not write through one.
  const outside = path.join(tmp, 'outside');
  fs.mkdirSync(outside);
  const ws2 = path.join(tmp, 'ws2');
  put(path.join(ws2, 'dodd.config.yaml'), 'instance: {}\n');
  put(path.join(ws2, '.dodd', 'tasks', 'ids', 'T-1'), '1');
  junction(outside, path.join(ws2, '.dodd', 'decisions'));
  put(path.join(outside, 'Q-9.json'), '{}');
  r = await run(['create', path.join(tmp, 'bak2'), '--ws', ws2]);
  ok(r.code === 1 && /link or junction.*decisions/.test(r.out) && !fs.existsSync(path.join(tmp, 'bak2')), 'a linked restore location fails create');
  ok((await run(['create', path.join(tmp, 'bak2'), '--ws', ws2, '--allow-links'])).code === 0, '--allow-links backs up without it');
  fs.rmSync(path.join(outside, 'Q-9.json'));
  const t3 = path.join(tmp, 't3');
  fs.mkdirSync(path.join(t3, '.dodd'), { recursive: true });
  put(path.join(t3, 'dodd.config.yaml'), 'instance: {}\n');
  junction(outside, path.join(t3, '.dodd', 'decisions'));
  r = await run(['restore', bak, '--ws', t3, '--merge']);
  ok(r.code === 1 && /does not write through links: decisions\/Q-1\.json/.test(r.out) && fs.readdirSync(outside).length === 0, 'restore refuses to write through a junction');
  // A target file that is itself a link is reported as a link.
  const t10 = path.join(tmp, 't10', '.dodd');
  fs.mkdirSync(path.join(t10, 'decisions'), { recursive: true });
  junction(outside, path.join(t10, 'decisions', 'Q-1.json'));
  const asLink = restoreState(bak, t10, { merge: true });
  ok(!asLink.ok && asLink.links.includes('decisions/Q-1.json') && !asLink.conflicts.includes('decisions/Q-1.json'), 'a linked target file is reported as a link');
  // A link inside a backup is a verify problem.
  const bk14 = path.join(tmp, 'bk14');
  fs.cpSync(bak, bk14, { recursive: true });
  junction(outside, path.join(bk14, 'state', 'linked'));
  ok(verifyStateBackup(bk14).problems.includes('not in the manifest: linked'), 'a link inside a backup fails verify');
  // The state folder itself as a junction: refused for restore and create.
  const t5 = path.join(tmp, 't5');
  put(path.join(t5, 'dodd.config.yaml'), 'instance: {}\n');
  junction(outside, path.join(t5, '.dodd'));
  r = await run(['restore', bak, '--ws', t5]);
  ok(r.code === 1 && /state folder itself is a link or junction/.test(r.out) && fs.readdirSync(outside).length === 0, 'restore refuses a linked state folder');
  ok(await rejects(createStateBackup(path.join(t5, '.dodd'), path.join(tmp, 'bk5')), /state folder is a link or junction/), 'create refuses a linked state folder');

  // 12. Manifest paths: reserved names, trailing dots and spaces, the marker and case collisions are rejected.
  const edited = (paths) => {
    const dir = path.join(tmp, `m${n}`);
    fs.cpSync(bak, dir, { recursive: true });
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    for (const p of paths) m.files.push({ ...m.files[0], path: p });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
    return dir;
  };
  for (const bad of ['CON', 'CONIN$', 'decisions/conout$.txt', `decisions/${'x'.repeat(256)}`, 'decisions/aux.json', 'decisions/com1', 'decisions/x.', 'decisions/x ', 'Restore-Incomplete.json', 'a\\b', 'a:b', '../x', '/x', 'a//b', 'decisions/Q-1.JSON']) {
    const dir = edited([bad]);
    const check = verifyStateBackup(dir);
    ok(!check.ok && check.problems.includes(`unsafe or repeated path ${JSON.stringify(bad)}`), `manifest path ${JSON.stringify(bad)}: ${check.problems}`);
    ok(restoreState(dir, path.join(tmp, 'never', '.dodd')).reason === 'invalid-backup' && !fs.existsSync(path.join(tmp, 'never')));
  }
  if (process.platform !== 'win32') {
    put(path.join(st, 'decisions', 'aux.json'), '{}');
    ok(await rejects(createStateBackup(st, path.join(tmp, 'unportable'), { backupDb }), /cannot be restored on every platform.*: decisions\/aux\.json/));
    fs.rmSync(path.join(st, 'decisions', 'aux.json'));
    put(path.join(st, 'decisions', 'Q-1.JSON'), '{}');
    ok(await rejects(createStateBackup(st, path.join(tmp, 'collide'), { backupDb }), /differing only in case.*decisions\/Q-1\.JSON, decisions\/Q-1\.json/), 'case collisions are refused before copying');
  }
} finally {
  for (const db of dbs) db.close();
  // Remove the links themselves first, so the tree removal below never meets one.
  for (const l of links) { try { fs.unlinkSync(l); } catch { fs.rmdirSync(l); } }
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`state-backup safety selftest: ${n} checks passed`);
