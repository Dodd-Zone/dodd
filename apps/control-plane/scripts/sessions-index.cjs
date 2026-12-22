#!/usr/bin/env node
// Builds the search index over what was said in the sessions, as a child process
// of the dashboard (lib/data/session-index.ts starts it and reads the index).
//
// One JSON line on stdin says what to do:
//   dir    the folder of the index (<workspace>/.dodd/cache/sessions-index)
//   files  every session and subagent to index, newest first:
//          { key: "claude:<id>", tool, file, home, child }
//   keep   the homes that cannot be read in full right now: what the index
//          holds of them stays although `files` does not name it
//   rebuild  start from nothing (the reader found the index damaged)
//   version  INDEX_VERSION of the reader; an index of another version is built again
// (batchBytes, stopAt, maxPages and waitMs are for the self-test.)
// It ends with one word on stdout: done, uncleaned (all is indexed, but a deleted
// text is still in the journal), busy (another builder is at work), full (the
// disk), unsupported (no SQLite or no FTS5) or failed. Never a path or
// a text. It also ends when stdin closes, so it does not outlive the dashboard.
//
// The index is private text: a copy of what was said, nothing else, with
// secrets masked before they are stored. It can be deleted at any time and is
// built again. Each session is read from where the
// last run stopped; text and position are saved in one transaction, so a run
// stopped at any point goes on without gaps or doubles.

const os = require('os');
// First of all, so that nothing of this process competes with the dashboard or
// with the owner's work: "below normal" on Windows, nice 10 on Linux and macOS.
try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed here: it runs as it is */ }

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { maskSecrets } = require('../lib/mask-secrets.mjs');
const { claudeSaid, codexSaid } = require('./sessions-said.cjs');

/** Message ids are <session number> * SEQ + <place in the session>: a hit names its session without a join. */
const SEQ = 2 ** 24;
const READ_BYTES = 1 << 20;
const BATCH_BYTES = 16 << 20;
const BATCH_MESSAGES = 2000;
/** A longer line is a picture or a tool result, never something said. */
const MAX_LINE_BYTES = 64 << 20;
/** A longer pause between two messages is not time spent in the session. */
const PAUSE_MS = 30 * 60_000;

const SCHEMA = `
  CREATE TABLE sessions (
    no INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, home TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0, mtime REAL NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
    offset INTEGER NOT NULL DEFAULT 0, mark TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL DEFAULT 0,
    own INTEGER NOT NULL DEFAULT 0, last_at INTEGER, active_ms INTEGER);
  CREATE TABLE messages (id INTEGER PRIMARY KEY, text TEXT NOT NULL);
  CREATE VIRTUAL TABLE words USING fts5(text, content='messages', content_rowid='id', prefix='1 2 3',
    tokenize="unicode61 remove_diacritics 2 categories 'L* N* Co So'");
  CREATE TABLE cleanup (pending INTEGER NOT NULL);
  INSERT INTO words(words, rank) VALUES ('secure-delete', 1);`;

const problem = (error) => (error && typeof error.errcode === 'number' ? error.errcode & 0xff : 0);
const isBusy = (e) => problem(e) === 5;
const isFull = (e) => problem(e) === 13 || (e && e.code === 'ENOSPC');
const isDamaged = (e) => [11, 26].includes(problem(e)) || (e && e.stale === true);

/** Lets the end of stdin through: the work itself is synchronous. */
const breathe = () => new Promise((resolve) => setImmediate(resolve));

function openIndex(DatabaseSync, job) {
  const file = path.join(job.dir, 'index.db');
  if (job.rebuild) removeIndex(file);
  const db = new DatabaseSync(file);
  try {
    // secure_delete: a deleted text is overwritten, not left in a free page.
    db.exec(`PRAGMA busy_timeout = ${Number(job.waitMs) || 5000}; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON`);
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const empty = !db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get();
    if (empty) db.exec(`BEGIN; ${SCHEMA} PRAGMA user_version = ${Number(job.version)}; COMMIT`);
    else if (version !== job.version) throw Object.assign(new Error('another version'), { stale: true });
    if (job.maxPages) db.exec(`PRAGMA max_page_count = ${Number(job.maxPages)}`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function removeIndex(file) {
  for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true, maxRetries: 20, retryDelay: 100 });
}

/** Tells whether the part of the file already read is still the same: its beginning and the piece before `offset`. */
function markOf(fd, offset) {
  const hash = createHash('sha1');
  for (const [from, to] of [[0, Math.min(4096, offset)], [Math.max(0, offset - 1024), offset]]) {
    const buf = Buffer.alloc(to - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    hash.update(buf);
  }
  return hash.digest('hex');
}

/** The journal holds a deleted text until it is written back and emptied, which has to wait for whoever reads the index. */
function emptied(db) {
  if (!db.prepare('SELECT 1 FROM cleanup').get()) {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return true;
  }
  if (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) return false;
  db.exec('DELETE FROM cleanup');
  return true;
}

/** Brings the index up to date. False when a deleted text is still in its files. */
async function fill(db, job) {
  const all = db.prepare('SELECT * FROM sessions');
  const add = db.prepare('INSERT INTO sessions (key, home) VALUES (?, ?)');
  const save = db.prepare('UPDATE sessions SET home = ?, size = ?, mtime = ?, done = ?, offset = ?, mark = ?, seq = ?, own = ?, last_at = ?, active_ms = ? WHERE no = ?');
  const say = db.prepare('INSERT INTO messages (id, text) VALUES (?, ?)');
  const index = db.prepare('INSERT INTO words (rowid, text) VALUES (?, ?)');
  const unindex = db.prepare("INSERT INTO words (words, rowid, text) SELECT 'delete', id, text FROM messages WHERE id >= ? AND id < ?");
  const unsay = db.prepare('DELETE FROM messages WHERE id >= ? AND id < ?');
  const drop = db.prepare('DELETE FROM sessions WHERE no = ?');
  const rows = new Map(all.all().map((r) => [r.key, r]));

  const clear = (row) => {
    // Saved together with the removal, so that a run which ends before the journal is empty is not forgotten.
    db.exec('INSERT INTO cleanup SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM cleanup)');
    unindex.run(row.no * SEQ, (row.no + 1) * SEQ);
    unsay.run(row.no * SEQ, (row.no + 1) * SEQ);
  };
  const forget = (row) => {
    db.exec('BEGIN');
    clear(row);
    drop.run(row.no);
    db.exec('COMMIT');
    rows.delete(row.key);
  };

  // What is gone leaves first: the rest can take a while.
  const listed = new Set(job.files.map((f) => f.key));
  const keep = new Set(job.keep || []);
  for (const row of [...rows.values()]) if (!listed.has(row.key) && !keep.has(row.home)) forget(row);

  let commits = 0;
  const buffer = Buffer.allocUnsafe(READ_BYTES);
  for (const f of job.files) {
    await breathe();
    const known = rows.get(f.key);
    let fd;
    try {
      fd = fs.openSync(f.file, 'r');
    } catch (error) {
      if (error.code === 'ENOENT' && known) forget(known);
      continue;
    }
    try {
      const stat = fs.fstatSync(fd);
      if (known && known.done && known.size === stat.size && known.mtime === stat.mtimeMs) continue;
      // Goes on only where the part read before is unchanged. A finished file that changed and did not grow was written again.
      const goesOn = known && stat.size >= known.offset && !(known.done && known.size === stat.size) && markOf(fd, known.offset) === known.mark;
      db.exec('BEGIN');
      const no = known ? known.no : Number(add.run(f.key, f.home).lastInsertRowid);
      if (known && !goesOn) clear(known);
      let { offset, seq, own, last_at: last, active_ms: active } = goesOn ? known : { offset: 0, seq: 0, own: 0, last_at: null, active_ms: null };

      const line = (text) => {
        let obj;
        try { obj = JSON.parse(text); } catch { return; }
        if (!obj || typeof obj !== 'object') return;
        if (f.tool === 'codex') {
          // A subagent's file starts with a copy of its parent's history.
          if (obj.type === 'session_meta' && !own && obj.payload) own = Number(obj.payload.subagent_history_start_ordinal) || 0;
          if (typeof obj.ordinal === 'number' && obj.ordinal < own) return;
          if (obj.type !== 'response_item' && obj.type !== 'event_msg') return;
        } else if (obj.type !== 'user' && obj.type !== 'assistant') return;
        const at = Date.parse(obj.timestamp);
        if (at) {
          if (active === null) active = 0;
          if (last !== null && at > last && at - last <= PAUSE_MS) active += at - last;
          if (last === null || at > last) last = at;
        }
        // Masked as a whole message, before anything of it is stored: a secret must not lie in a second
        // file, and a search for the beginnings of words must not find it letter by letter.
        const said = maskSecrets((f.tool === 'codex' ? codexSaid(obj) : claudeSaid(obj, f.child)).replaceAll('\0', ' '));
        if (!said) return;
        const id = no * SEQ + seq++;
        say.run(id, said);
        index.run(id, said);
      };
      const commit = (done) => {
        save.run(f.home, stat.size, stat.mtimeMs, done ? 1 : 0, offset, markOf(fd, offset), seq, own, last, active, no);
        // Right before this commit, with its texts already written.
        if (job.stopAt && ++commits >= job.stopAt) process.exit(9);
        db.exec('COMMIT');
      };

      let at = offset, saved = offset, savedSeq = seq, rest = [], restBytes = 0;
      while (at < stat.size) {
        const n = fs.readSync(fd, buffer, 0, Math.min(READ_BYTES, job.batchBytes || READ_BYTES, stat.size - at), at);
        if (!n) break;
        const data = buffer.subarray(0, n);
        let from = 0;
        for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, from)) {
          restBytes += end - from;
          if (restBytes <= MAX_LINE_BYTES) line(rest.length ? Buffer.concat([...rest, data.subarray(from, end)]).toString('utf8') : data.toString('utf8', from, end));
          rest = [];
          restBytes = 0;
          from = end + 1;
          offset = at + from;
        }
        if (from < n) {
          restBytes += n - from;
          // The buffer is used again, so the piece is copied. A line too long to matter is not kept.
          rest = restBytes <= MAX_LINE_BYTES ? [...rest, Buffer.from(data.subarray(from))] : [];
        }
        at += n;
        if (at < stat.size && (offset - saved >= (job.batchBytes || BATCH_BYTES) || seq - savedSeq >= BATCH_MESSAGES)) {
          commit(false);
          saved = offset;
          savedSeq = seq;
          db.exec('BEGIN');
        }
        await breathe();
      }
      commit(true);
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      // A file that cannot be read now is left for the next run; the index itself must work.
      if (typeof error.errcode === 'number') throw error;
    } finally {
      fs.closeSync(fd);
    }
  }
  return emptied(db);
}

async function build(job) {
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch { return 'unsupported'; }
  fs.mkdirSync(job.dir, { recursive: true });
  // One builder at a time, also with two dashboards: the lock is the system's own, so it ends with the process.
  const lock = new DatabaseSync(path.join(job.dir, 'builder.db'));
  try {
    lock.exec('PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE');
  } catch (error) {
    if (isBusy(error)) return 'busy';
    throw error;
  }
  for (let again = false; ; again = true) {
    let db;
    try {
      db = openIndex(DatabaseSync, { ...job, rebuild: job.rebuild || again });
      return (await fill(db, job)) ? 'done' : 'uncleaned';
    } catch (error) {
      if (/no such module: fts5/i.test(error.message)) return 'unsupported';
      if (again || !isDamaged(error)) throw error;
    } finally {
      if (db) db.close();
    }
  }
}

let input = '';
let started = false;
process.stdin.setEncoding('utf8');
process.stdin.on('end', () => process.exit(0));
process.stdin.on('data', (chunk) => {
  if (started) return;
  input += chunk;
  const end = input.indexOf('\n');
  if (end === -1) return;
  started = true;
  build(JSON.parse(input.slice(0, end)))
    .catch((error) => (isFull(error) ? 'full' : 'failed'))
    .then((result) => process.stdout.write(result + '\n', () => process.exit(0)));
});
