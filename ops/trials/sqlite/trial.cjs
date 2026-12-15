const assert = require('node:assert/strict');
const { fork, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const driver = require('better-sqlite3');
const Database = driver.default ?? driver;
const { openRunStore } = require('../../../packages/run-state/src/store.ts');
const { rebuildContentIndex } = require('../../../packages/content-index/src/index.ts');

const [mode, file] = process.argv.slice(2);
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
function subprocess(role, path) {
  const result = spawnSync(process.execPath, [__filename, role, path], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  return result.stdout;
}

// The old run-state self-test schema predates cost, denied tools and session IDs.
function seed(path) {
  const db = new Database(path);
  try {
    db.exec(`CREATE TABLE job_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, job_name TEXT NOT NULL, trigger TEXT NOT NULL,
      started_at TEXT NOT NULL, ended_at TEXT, status TEXT NOT NULL, exit_code INTEGER, duration_ms INTEGER, log_path TEXT,
      tokens_estimate INTEGER, error TEXT, degraded INTEGER NOT NULL DEFAULT 0);
      INSERT INTO job_runs(job_name, trigger, started_at, ended_at, status)
      VALUES ('legacy','cron','2020-01-01','2020-01-02','success')`);
  } finally { db.close(); }
}

function seedIndex(root) {
  mkdirSync(join(root, 'content/missions'), { recursive: true });
  writeFileSync(join(root, 'content/missions/sample.md'), '# Sample\nCopper bird\n');
  assert.equal(rebuildContentIndex(root).indexed, 1);
}

// Isolate the SQL check from platform-specific filesystem scanning.
function copiedIndex(root) {
  const dir = mkdtempSync(join(tmpdir(), 'sqlite-index-'));
  const source = join(root, '.dodd/index/content.db');
  const before = hash(source);
  try {
    const path = join(dir, 'index.db');
    copyFileSync(source, path);
    const db = new Database(path);
    try {
      const row = db.prepare(`SELECT rowid, snippet(docs_fts, 3, '[', ']', ' … ', 40) AS excerpt
        FROM docs_fts WHERE docs_fts MATCH ? ORDER BY bm25(docs_fts,0,2,4,1)`).get('"copper" AND "bird"');
      assert.match(row.excerpt, /\[Copper\] \[bird\]/i);
      const terms = db.prepare('SELECT rowid FROM knowledge_terms WHERE knowledge_terms MATCH ?');
      assert.equal(terms.get('"opp"').rowid, row.rowid);
      db.prepare('DELETE FROM knowledge_terms WHERE rowid=?').run(row.rowid);
      assert.equal(terms.get('"opp"'), undefined);
    } finally { db.close(); }
    assert.equal(hash(source), before);
    console.log('PASS copied index, ranked FTS5 query, snippet, trigram and contentless delete');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function record(store, name) {
  return store.db.transaction(() => {
    const id = store.startRun({ jobName: name, trigger: 'manual' });
    store.finishRun(id, { status: 'success', costUsd: 0.25 });
    return id;
  }, { behavior: 'immediate' });
}

function hold(path) {
  const store = openRunStore(path);
  store.raw.exec('BEGIN IMMEDIATE');
  store.upsertJobState('locked', { enabled: true });
  process.once('disconnect', () => store.close());
  process.once('message', () => setTimeout(() => {
    store.raw.exec('COMMIT');
    process.disconnect();
  }, 100));
  process.send('locked');
}

async function contention(store, path) {
  const holder = fork(__filename, ['hold', path], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('writer lock timeout')), 15000);
      holder.once('message', message => {
        clearTimeout(timer);
        if (message === 'locked') resolve();
        else reject(Error('unexpected writer message'));
      });
      holder.once('error', reject);
      holder.once('exit', code => { clearTimeout(timer); reject(Error('writer exited ' + code)); });
    });
    // This third process reads the committed view and attempts a competing write.
    subprocess('busy', path);
    const exited = new Promise((resolve, reject) => holder.once('exit', code =>
      code === 0 ? resolve() : reject(Error('writer exited ' + code))));
    holder.send('release');
    // SQLite's busy handler must wait for the holder, then acquire the lock.
    record(store, 'retried');
    await exited;
    assert.equal(store.getJobState('locked').enabled, true);
  } finally { if (holder.exitCode === null) holder.kill(); }
}

function busy(path) {
  const db = new Database(path);
  try {
    assert.equal(db.prepare("SELECT * FROM jobs_state WHERE job_name='locked'").get(), undefined);
    db.exec('PRAGMA busy_timeout=0');
    assert.throws(() => db.exec('BEGIN IMMEDIATE'), e => e.code === 'SQLITE_BUSY' || e.errcode === 5);
  } finally { db.close(); }
}

function verifySnapshot(store) {
  assert.equal(store.raw.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(store.getRun(1).jobName, 'legacy');
  assert.equal(store.getRun(1).costUsd, null);
  assert.equal(store.getLastRun('retried').status, 'success');
  assert.equal(store.getJobState('locked').enabled, true);
  assert.equal(store.getLastRun('padding').logPath, 'x'.repeat(256 * 1024));
  const rows = store.raw.prepare('SELECT job_name FROM job_runs ORDER BY id').all().map(row => row.job_name);
  const expected = ['legacy', 'retried', 'padding'];
  if (rows.includes('during-backup')) expected.push('during-backup');
  assert.deepEqual(rows, expected);
  for (const name of expected.slice(1)) assert.equal(store.getLastRun(name).status, 'success');
}

async function run(source) {
  const dir = mkdtempSync(join(tmpdir(), 'sqlite-trial-'));
  const path = join(dir, 'runs.db');
  const before = hash(source);
  try {
    copyFileSync(source, path);
    const store = openRunStore(path);
    try {
      console.log(process.version, process.platform, process.arch, 'SQLite', store.raw.prepare('SELECT sqlite_version() AS v').get().v);
      assert.equal(store.getRun(1).jobName, 'legacy');
      assert.equal(store.getRun(1).costUsd, null);
      assert.throws(() => store.db.transaction(() => {
        store.startRun({ jobName: 'rollback', trigger: 'manual' });
        throw Error('trial rollback');
      }), /trial rollback/);
      assert.equal(store.getJobState('rollback'), null);
      assert.equal(store.recentRuns('rollback').length, 0);
      await contention(store, path);
      const id = record(store, 'padding');
      store.raw.prepare('UPDATE job_runs SET log_path=? WHERE id=?').run('x'.repeat(256 * 1024), id);
      let wroteDuringCopy = false;
      const backup = join(dir, 'backup.db');
      await store.raw.backup(backup, { progress({ remainingPages, totalPages }) {
        if (!wroteDuringCopy && remainingPages > 0 && remainingPages < totalPages) {
          subprocess('write', path);
          wroteDuringCopy = true;
        }
        return 1;
      } });
      assert(wroteDuringCopy, 'no committed writer between backup steps');
      assert.equal(store.getLastRun('during-backup').status, 'success');
      // Hold a new source write transaction while restoring to a separate destination.
      store.raw.exec('BEGIN IMMEDIATE');
      try {
        store.startRun({ jobName: 'after-backup', trigger: 'manual' });
        const restored = join(dir, 'restored.db');
        copyFileSync(backup, restored);
        subprocess('verify', restored);
      } finally { store.raw.exec('ROLLBACK'); }
      console.log('PASS legacy migration, Drizzle commit/rollback, three-process WAL contention, online backup and restore');
    } finally { store.close(); }
    assert.equal(hash(source), before);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function main() {
  if (mode === 'seed') {
    // Allocate a new directory to guarantee the seed is synthetic.
    mkdirSync(file);
    seed(join(file, 'old.db'));
    seedIndex(file);
  } else if (mode === 'index') {
    copiedIndex(file);
  } else if (mode === 'hold') hold(file);
  else if (mode === 'busy') busy(file);
  else if (mode === 'verify' || mode === 'write') {
    const store = openRunStore(file);
    try {
      if (mode === 'verify') verifySnapshot(store);
      else record(store, 'during-backup');
    } finally { store.close(); }
  } else if (mode === 'run') await run(file);
  else throw Error('Use seed NEW_DIRECTORY, index SEED_DIRECTORY or run SEED_DATABASE');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
