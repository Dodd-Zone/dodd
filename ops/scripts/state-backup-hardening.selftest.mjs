// Recovery hardening self-test for state-backup: temp files and a kill before
// rename, abandoning an interrupted restore, partial backups, machine-created
// empty databases, databases held open, and nested workspace copies.
// Disposable fixtures only.
//   node ops/scripts/state-backup-hardening.selftest.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { abandonRestore, createStateBackup, planStateBackup, processStart, recoveryStatus, restoreState, verifyStateBackup } from '../../packages/core-lib/src/state-backup.mjs';
import { sqliteBackup, sqliteRowCount } from './lib/staging.mjs';
import { run } from './state-backup.mjs';

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const Database = createRequire(path.join(core, 'packages', 'run-state', 'package.json'))('better-sqlite3');
const backupDb = sqliteBackup(core);
const countRows = sqliteRowCount(core);
const driver = path.join(core, 'packages', 'core-lib', 'src', 'fixtures', 'state-restore-interrupt.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-state-backup-hardening-'));
const WIN = process.platform === 'win32';
let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const workspace = (name) => { const w = path.join(tmp, name); put(path.join(w, 'dodd.config.yaml'), 'instance: {}\n'); return w; };
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((p) => p.split(path.sep).join('/')).filter((p) => fs.statSync(path.join(dir, p)).isFile()).sort() : []);
const json = async (argv) => { const r = await run([...argv, '--json']); return { code: r.code, doc: JSON.parse(r.out) }; };
const killed = (args) => { const r = spawnSync(process.execPath, [driver, ...args], { encoding: 'utf8', timeout: 60_000 }); return r.status !== 0 && r.status !== 3; };
const deadPid = () => spawnSync(process.execPath, ['-e', '0']).pid;
const open = [];
const links = [];
const db = (file, rows, { wal = false, keepOpen = false } = {}) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const d = new Database(file);
  if (wal) { d.pragma('journal_mode = WAL'); d.pragma('wal_autocheckpoint = 0'); } // as run-state.db
  d.exec('create table t (v text)');
  for (let i = 0; i < rows; i++) d.prepare('insert into t values (?)').run(`r${i}`);
  if (keepOpen) open.push(d); else d.close();
  return d;
};
const rowsIn = (file) => { const d = new Database(file, { readonly: true }); try { return d.prepare('select count(*) as c from t').get().c; } finally { d.close(); } };
const record = (ws) => JSON.parse(fs.readFileSync(path.join(ws, '.dodd', 'state-backup.json'), 'utf8'));

try {
  const ws = workspace('ws');
  const st = path.join(ws, '.dodd');
  put(path.join(st, 'decisions', 'Q-1.json'), '{"q":1}');
  put(path.join(st, 'decisions', 'Q-2.json'), '{"q":2}');
  put(path.join(st, 'tasks', 'ids', 'T-0001'), '');
  db(path.join(st, 'packs', 'demo', 'cache.db'), 1);
  // 8. Temp files from interrupted atomic writes (core's and this module's) are never carried.
  put(path.join(st, 'decisions', 'Q-1.json.1234.1700000000000.tmp'), 'half');
  put(path.join(st, 'decisions', 'Q-2.json.99.0a1b2c3d.tmp'), 'half');
  const plan = planStateBackup(st);
  ok(!plan.files.some((f) => f.path.endsWith('.tmp')) && plan.skipped.filter((s) => s.reason === 'temp file from an interrupted write').length === 2, 'temp files are skipped');
  const bak = path.join(tmp, 'bak');
  await createStateBackup(st, bak, { backupDb });
  ok(verifyStateBackup(bak).ok);

  // 8. A temp file alone is not private state.
  const t1 = workspace('t1');
  put(path.join(t1, '.dodd', 'decisions', 'Q-9.json.5.0a1b2c3d.tmp'), 'someone else');
  ok(recoveryStatus(path.join(t1, '.dodd')).state === 'absent', 'a temp file alone reads as absent');
  // 8. A restore killed between writing a temp file and renaming it: the rerun removes its own temp file only.
  ok(killed(['before-rename', bak, path.join(t1, '.dodd'), '2']), 'restore killed before a rename');
  const tagged = files(path.join(t1, '.dodd')).filter((p) => /\.\d+\.[0-9a-f]{8}\.tmp$/.test(p) && !p.includes('Q-9'));
  ok(tagged.length === 1 && recoveryStatus(path.join(t1, '.dodd')).state === 'restore-incomplete', `the kill left one temp file: ${tagged}`);
  ok(!planStateBackup(path.join(t1, '.dodd')).files.some((f) => f.path.endsWith('.tmp')), 'a backup of the half-restored folder would not carry it');
  { const c = await run(['create', path.join(tmp, 'bk-half'), '--ws', t1]); ok(c.code === 1 && /abandon-restore/.test(c.out) && !fs.existsSync(path.join(tmp, 'bk-half')), 'create refuses a half-restored folder and names the way out'); }
  let r = await json(['restore', bak, '--ws', t1]);
  ok(r.code === 0 && r.doc.cleaned === 1 && !fs.existsSync(path.join(t1, '.dodd', ...tagged[0].split('/'))), `the rerun removes it: ${JSON.stringify(r.doc)}`);
  ok(fs.existsSync(path.join(t1, '.dodd', 'decisions', 'Q-9.json.5.0a1b2c3d.tmp')), 'a temp file of another writer is left alone');

  // 8. Abandoning an interrupted restore whose backup is lost: only its own temp files go.
  const t2 = workspace('t2');
  const lostId = `deadbeef${'0'.repeat(56)}`;
  put(path.join(t2, '.dodd', 'restore-incomplete.json'), JSON.stringify({ backup: lostId }));
  put(path.join(t2, '.dodd', 'decisions', 'Q-1.json.7.deadbeef.tmp'), 'half');
  put(path.join(t2, '.dodd', 'decisions', 'Q-2.json.8.0a1b2c3d.tmp'), 'not this restore');
  ok((await json(['restore', bak, '--ws', t2])).doc.reason === 'other-restore-incomplete', 'another backup is refused while a restore is incomplete');
  ok((await run(['abandon-restore'])).code === 2 && (await run(['abandon-restore', bak, '--ws', t2])).code === 2, 'abandon-restore needs --ws and takes no folder');
  r = await json(['abandon-restore', '--ws', t2]);
  ok(r.code === 0 && r.doc.removedTemp === 1 && files(path.join(t2, '.dodd')).join() === 'decisions/Q-2.json.8.0a1b2c3d.tmp', `abandon removes the marker and its own temp file only: ${files(path.join(t2, '.dodd'))}`);
  ok((await json(['abandon-restore', '--ws', t2])).code === 1, 'nothing to abandon');
  // A marker id that is not a backup id (hand-edited, or a pattern) names no temp file.
  const t2b = workspace('t2b');
  put(path.join(t2b, '.dodd', 'restore-incomplete.json'), JSON.stringify({ backup: '.*' }));
  put(path.join(t2b, '.dodd', 'decisions', 'Q-1.json.7.deadbeef.tmp'), 'not ours');
  r = await json(['abandon-restore', '--ws', t2b]);
  ok(r.code === 0 && r.doc.removedTemp === 0 && files(path.join(t2b, '.dodd')).join() === 'decisions/Q-1.json.7.deadbeef.tmp', 'a non-hex marker id removes the marker and no temp file');
  // The state folder itself as a junction: abandon-restore does not delete through it.
  const wsj = workspace('wsj');
  const outsideJ = path.join(tmp, 'outside-j');
  put(path.join(outsideJ, 'restore-incomplete.json'), JSON.stringify({ backup: 'deadbeef'.padEnd(64, '0') }));
  put(path.join(outsideJ, 'decisions', 'Q-1.json.7.deadbeef.tmp'), 'half');
  fs.symlinkSync(outsideJ, path.join(wsj, '.dodd'), 'junction');
  links.push(path.join(wsj, '.dodd'));
  r = await run(['abandon-restore', '--ws', wsj]);
  ok(r.code === 1 && /link or junction/.test(r.out) && files(outsideJ).length === 2, 'abandon-restore refuses a linked state folder and deletes nothing');
  ok(abandonRestore(path.join(wsj, '.dodd')).reason === 'linked-state-folder');
  ok((await json(['restore', bak, '--ws', t2])).code === 0, 'a restore from another backup then works');

  // 9. Interrupted creates: only recorded partials, with their own marker, of an ended process, without links, are removed.
  const bak3 = path.join(tmp, 'bak3');
  const notes = path.join(tmp, 'bak3.partial-notes-2025');
  put(path.join(notes, 'my-notes.txt'), 'mine');
  ok(killed(['create', st, bak3]), 'create killed while copying the database');
  const killedPartial = fs.readdirSync(tmp).filter((x) => x.startsWith('bak3.partial-') && x !== 'bak3.partial-notes-2025');
  ok(killedPartial.length === 1 && !fs.existsSync(bak3));
  let s = await json(['status', '--ws', ws]);
  ok(s.doc.leftoverPartials.length === 1 && s.doc.leftoverPartials[0].endsWith(killedPartial[0]), `status reports the recorded leftover only: ${s.doc.leftoverPartials}`);
  ok(/interrupted backup left these folders/.test((await run(['status', '--ws', ws])).out));
  // A recorded partial of a live process (a concurrent create) and one holding a link are kept.
  const fake = (name, pid, { marker = true, pidStart, markerPidStart } = {}) => {
    const p = path.join(tmp, name);
    const entry = { path: p, dest: path.join(tmp, 'elsewhere'), pid, ...(pidStart ? { pidStart } : {}), startedAt: new Date().toISOString() };
    if (marker) put(path.join(p, 'partial.json'), JSON.stringify(markerPidStart ? { ...entry, pidStart: markerPidStart } : entry)); else put(path.join(p, 'data.txt'), 'not a partial of ours');
    const rec = record(ws);
    fs.writeFileSync(path.join(st, 'state-backup.json'), JSON.stringify({ ...rec, partials: [...rec.partials, entry] }));
    return p;
  };
  const live = fake('live.partial-1', process.pid, { pidStart: processStart(process.pid) });
  const reused = fake('reused.partial-1', process.pid, { pidStart: 'a process that has since exited' });
  const unknown = fake('unknown.partial-1', process.pid);
  const stale = fake('stale.partial-1', deadPid(), { pidStart: 'recorded start', markerPidStart: 'another start' });
  const linked = fake('linked.partial-1', deadPid());
  const unmarked = fake('unmarked.partial-1', deadPid(), { marker: false });
  const foreign = fake('foreign.partial-1', deadPid());
  fs.writeFileSync(path.join(foreign, 'partial.json'), JSON.stringify({ path: foreign, pid: 1, startedAt: 'another create' }));
  fs.mkdirSync(path.join(tmp, 'link-target'));
  put(path.join(tmp, 'link-target', 'keep.txt'), 'keep');
  fs.symlinkSync(path.join(tmp, 'link-target'), path.join(linked, 'inside'), 'junction');
  links.push(path.join(linked, 'inside'));
  s = await json(['status', '--ws', ws]);
  ok(!s.doc.leftoverPartials.includes(live) && s.doc.leftoverPartials.includes(reused) && s.doc.leftoverPartials.includes(unknown), `a reused pid is not a running create; an unconfirmable one is still reported: ${s.doc.leftoverPartials}`);
  r = await json(['create', path.join(tmp, 'bak4'), '--ws', ws]);
  ok(r.code === 0 && r.doc.cleaned.length === 2 && r.doc.cleaned.some((c) => c.endsWith(killedPartial[0])) && r.doc.cleaned.includes(reused) && !fs.existsSync(reused), `the next create removes the recorded partials whose creator ended, including a reused pid: ${JSON.stringify(r.doc.cleaned)}`);
  ok(fs.existsSync(unknown) && fs.existsSync(stale), 'a partial whose creator cannot be confirmed ended, or whose marker disagrees with the record, is kept');
  ok(fs.existsSync(path.join(notes, 'my-notes.txt')), 'a folder that merely looks like a partial is never removed');
  ok(fs.existsSync(live) && fs.existsSync(path.join(tmp, 'link-target', 'keep.txt')) && fs.existsSync(linked), 'a live create\'s partial and a partial with a link are kept');
  ok(fs.existsSync(path.join(unmarked, 'data.txt')) && fs.existsSync(path.join(foreign, 'partial.json')), 'a recorded folder without its own matching marker is kept');
  s = await json(['status', '--ws', ws]);
  ok(s.doc.leftoverPartials.join() === [foreign, linked, unmarked, unknown, stale].sort().join(), `kept leftovers stay reported after another create: ${s.doc.leftoverPartials}`);
  ok(!fs.readdirSync(path.join(tmp, 'bak4')).includes('partial.json') && verifyStateBackup(path.join(tmp, 'bak4')).ok, 'the finished backup holds no partial marker');

  // 10. A database with no rows (a dashboard's first start) is not private state, and restore replaces it.
  const t3 = workspace('t3');
  db(path.join(t3, '.dodd', 'packs', 'demo', 'cache.db'), 0, { wal: true });
  put(path.join(t3, '.dodd', 'packs', 'demo', 'cache.db-wal'), 'stale garbage');
  const before = files(path.join(t3, '.dodd')).join();
  s = await json(['status', '--ws', t3]);
  ok(s.doc.state === 'absent' && s.doc.empties.join() === 'packs/demo/cache.db', `an empty database reads as absent: ${JSON.stringify(s.doc)}`);
  ok(files(path.join(t3, '.dodd')).join() === before, 'status writes nothing into the state folder');
  ok(recoveryStatus(path.join(t3, '.dodd')).state === 'present', 'without a SQLite reader every database counts');
  r = await json(['restore', bak, '--ws', t3]);
  ok(r.code === 0 && r.doc.replaced.join() === 'packs/demo/cache.db' && rowsIn(path.join(t3, '.dodd', 'packs', 'demo', 'cache.db')) === 1, `restore replaces it: ${JSON.stringify(r.doc)}`);
  ok(!fs.existsSync(path.join(t3, '.dodd', 'packs', 'demo', 'cache.db-wal')), 'the replaced database\'s stale side files are gone');
  const t4 = workspace('t4');
  put(path.join(t4, '.dodd', 'tasks', 'ids', 'T-0001'), '');
  ok((await json(['status', '--ws', t4])).doc.state === 'present', 'a zero-byte task id reservation is state');
  // Rows that are only in the write-ahead log still count.
  const t11 = workspace('t11');
  const walOnly = db(path.join(t11, '.dodd', 'jobs', 'run-state.db'), 1, { wal: true, keepOpen: true });
  s = await json(['status', '--ws', t11]);
  ok(s.doc.state === 'present' && s.doc.empties.length === 0, `rows only in the WAL are state: ${JSON.stringify(s.doc)}`);
  walOnly.close();
  // A database in a location that already shows state is not opened.
  const t13 = workspace('t13');
  put(path.join(t13, '.dodd', 'jobs', 'prompts', 'x.md'), 'prompt');
  db(path.join(t13, '.dodd', 'jobs', 'run-state.db'), 0);
  s = await json(['status', '--ws', t13]);
  ok(s.doc.state === 'present' && s.doc.empties.length === 0, 'databases are counted only where nothing else shows state');

  // 5. A database the restore would replace, held open by a running process: stop before writing.
  const t12 = workspace('t12');
  const held = db(path.join(t12, '.dodd', 'packs', 'demo', 'cache.db'), 0, { wal: true, keepOpen: true });
  if (WIN) {
    r = await run(['restore', bak, '--ws', t12, '--json']);
    const d = JSON.parse(r.out);
    ok(r.code === 1 && d.reason === 'in-use' && /cache\.db.* is open in another process/.test(d.problems[0]) && !fs.existsSync(path.join(t12, '.dodd', 'restore-incomplete.json')), `an open database stops the restore: ${r.out}`);
  }
  held.close();
  // A write error mid-restore stops it with a result, not a crash; the marker stays for a rerun.
  const t14 = path.join(tmp, 't14', '.dodd');
  const failed = restoreState(bak, t14, { afterFile: () => { throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); } });
  ok(!failed.ok && failed.reason === 'write-failed' && /ENOSPC while writing/.test(failed.problems[0]) && fs.existsSync(path.join(t14, 'restore-incomplete.json')), 'a write error is a result');
  ok(restoreState(bak, t14).ok, 'and the rerun finishes');
  ok((await json(['restore', bak, '--ws', t12])).code === 0, 'once it is closed the restore works');
  // The open-file check puts the file back; when that fails it is a result and no probe file is left.
  if (countRows) {
    const t15 = workspace('t15');
    db(path.join(t15, '.dodd', 'packs', 'demo', 'cache.db'), 0);
    const failBack = (from, to) => { if (!to.endsWith('.in-use-check')) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); fs.renameSync(from, to); };
    const stuck = restoreState(bak, path.join(t15, '.dodd'), { countRows, rename: failBack });
    ok(!stuck.ok && stuck.reason === 'write-failed' && /could not be put back/.test(stuck.problems[0]) && !files(path.join(t15, '.dodd')).some((p) => p.includes('in-use-check')) && !fs.existsSync(path.join(t15, '.dodd', 'restore-incomplete.json')), `a failed put-back is a result: ${JSON.stringify(stuck)}`);
  }

  // 11. Nested workspace copies: unknown or under a known folder, outermost only, an explicit choice, output that matches the manifest.
  const ws5 = workspace('ws5');
  const st5 = path.join(ws5, '.dodd');
  put(path.join(st5, 'decisions', 'Q-1.json'), '{}');
  put(path.join(st5, 'upgrade-backups', 'old', '.dodd', 'decisions', 'Q.json'), '{}');
  put(path.join(st5, 'upgrade-backups', 'old', 'content', 'x.md'), 'x');
  put(path.join(st5, 'upgrade-backups', 'old', 'sub', 'dodd.config.yaml'), 'b: 1\n');
  put(path.join(st5, 'preview', 'dodd.config.yaml'), 'a: 1\n');
  put(path.join(st5, 'backups', '2026-12-01', '.jarvis', 'tasks', 'T.json'), '{}');
  put(path.join(st5, 'loose', 'notes.txt'), 'note');
  const p5 = planStateBackup(st5);
  ok(p5.nestedCopies.map((t) => `${t.folder}:${t.files}`).join() === 'backups/2026-12-01:1,preview:1,upgrade-backups/old:3', `outermost copies, known folders included: ${JSON.stringify(p5.nestedCopies)}`);
  ok(p5.unknownSummary.map((t) => `${t.folder}:${t.files}:${t.bytes}`).join() === 'loose:1:4,preview:1:5,upgrade-backups:3:8', JSON.stringify(p5.unknownSummary));
  const text = (await run(['plan', '--ws', ws5])).out;
  ok(text.includes('  upgrade-backups/old/: 3 file(s)') && text.includes('  loose/: 1 file(s), 4 bytes') && !text.includes('old/content/x.md'), text);
  r = await run(['create', path.join(tmp, 'b5'), '--ws', ws5]);
  ok(r.code === 1 && /Nested workspace copies.*backups\/2026-12-01\/.*preview\/.*upgrade-backups\/old\//.test(r.out) && !fs.existsSync(path.join(tmp, 'b5')), 'a nested copy needs an explicit choice');
  ok((await run(['create', path.join(tmp, 'b5'), '--ws', ws5, '--include-nested-copies', '--exclude-nested-copies'])).code === 2);
  r = await json(['create', path.join(tmp, 'b5'), '--ws', ws5, '--exclude-nested-copies']);
  const m5 = JSON.parse(fs.readFileSync(path.join(tmp, 'b5', 'manifest.json'), 'utf8'));
  ok(m5.files.map((f) => f.path).join() === 'decisions/Q-1.json,loose/notes.txt' && m5.skipped.some((x) => x.path === 'upgrade-backups/old/' && /nested workspace copy left out \(3 files/.test(x.reason)), 'excluded copies are recorded, not silent');
  ok(r.doc.excluded.map((t) => t.folder).join() === 'backups/2026-12-01,preview,upgrade-backups/old' && r.doc.unknownSummary.map((t) => t.folder).join() === 'loose' && r.doc.unknown.join() === 'loose/notes.txt', `the output matches the manifest: ${JSON.stringify(r.doc)}`);
  const t5text = (await run(['create', path.join(tmp, 'b5b'), '--ws', ws5, '--exclude-nested-copies'])).out;
  ok(/left out \(nested workspace copies/.test(t5text) && !/unknown, carried[\s\S]*upgrade-backups/.test(t5text), t5text);
  ok((await run(['create', path.join(tmp, 'b6'), '--ws', ws5, '--include-nested-copies'])).code === 0
    && verifyStateBackup(path.join(tmp, 'b6')).files.some((f) => f.path === 'upgrade-backups/old/.dodd/decisions/Q.json'), 'included copies are carried');
} finally {
  for (const d of open) { try { d.close(); } catch { /* closed */ } }
  // Remove the links themselves first, so the tree removal below never meets one.
  for (const l of links) { try { fs.unlinkSync(l); } catch { try { fs.rmdirSync(l); } catch { /* already gone */ } } }
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`state-backup hardening selftest: ${n} checks passed`);
