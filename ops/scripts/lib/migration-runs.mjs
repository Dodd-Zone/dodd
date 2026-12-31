// The migration run record (the v0.52 E+F contract, section 5): every write a migration
// makes through its context is journaled write-ahead, so a run can be reverted.
//
//   <state>/migrations/runs/<run id>/run.json     dodd.migration-run/1
//                                    <seq>.before the bytes a write or remove replaced
//
// An entry and its before-image are written and flushed before the workspace changes;
// `after` is filled in afterwards, so a crash leaves at most one entry without it.
// Revert walks the entries backwards: a path still holding `after` gets its before
// state back, one already holding `before` is skipped, anything else is a conflict and
// is left alone (the run ends `partial`).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeReceiptAtomic as writeAtomic } from './update-receipts.mjs';

export const RUN_SCHEMA = 'dodd.migration-run/1';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const coded = (code, message) => Object.assign(new Error(message), { code });
const runsDir = (stateDir) => path.join(stateDir, 'migrations', 'runs');
const posix = (p) => p.split(path.sep).join('/');
function readBytes(file) {
  try { return fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT' || e.code === 'EISDIR') return null; throw e; }
}
const hashOf = (file) => { const b = readBytes(file); return b ? sha256(b) : null; };
const isDir = (p) => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
function real(p) {
  // The real path of the deepest part that exists, with the rest appended.
  const rest = [];
  let cur = path.resolve(p);
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest.reverse()); } catch { /* not there yet */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    rest.push(path.basename(cur));
    cur = up;
  }
}

/**
 * Start a run in state `applying`. `stateDir` is asked again at each save: a migration may move
 * the state folder (0004), and the run's folder moves with it. Nothing is written before the
 * first entry. `txn` is the update transaction the run belongs to, or null.
 */
export function startRun({ ws, stateDir, core, txn = null, now = new Date() }) {
  const id = `${now.toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const at = typeof stateDir === 'function' ? stateDir : () => stateDir;
  return { get dir() { return path.join(runsDir(at()), id); }, ws, record: { schema: RUN_SCHEMA, run: id, core, txn, state: 'applying', entries: [] } };
}
const save = (run) => writeAtomic(path.join(run.dir, 'run.json'), run.record);
export const finishRun = (run, state) => { run.record.state = state; save(run); };

export function readRun(stateDir, id) {
  if (!/^[\w.-]+$/.test(id)) throw coded('run-unknown', `'${id}' is not a run id`);
  const dir = path.join(runsDir(stateDir), id);
  try { return { dir, record: JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8')) }; } catch { throw coded('run-unknown', `no migration run '${id}'`); }
}


const modeOf = (abs) => { try { return fs.statSync(abs).mode & 0o7777; } catch { return null; } };
const isLink = (abs) => { try { return fs.lstatSync(abs).isSymbolicLink(); } catch { return false; } };

/**
 * The journaled operations a context exposes, for one migration in one run. `declared` is the
 * migration's declared writes ([{ op, path }], or null when it predates JOURNALED_FROM): any other
 * write is refused with `undeclared-write` before it happens. Paths are journaled and written at
 * their real location: a write through a symlink changes the file it points at and keeps the
 * link; remove and move refuse a link (`link-at-path`). A rewritten file keeps its mode.
 * `fault(point)` lets tests stop between the journal entry and the change (`journaled`) and
 * between the change and its `after` record (`changed`).
 */
export function journal(run, migration, { declared = null, fault = () => {} } = {}) {
  const ws = real(run.ws);
  const relOf = (p, { link = 'follow' } = {}) => {
    const given = path.resolve(run.ws, p);
    if (isLink(given) && (link === 'refuse' || !fs.existsSync(given))) throw coded('link-at-path', `${p} is a link: a migration changes the file, not the link`);
    const r = path.relative(ws, real(given));
    if (!r || r.startsWith('..') || path.isAbsolute(r)) throw coded('outside-workspace', `${p} is outside the workspace: a migration writes only inside it`);
    // `via`: the name the migration used, when a link inside the workspace makes it differ.
    const named = posix(path.relative(path.resolve(run.ws), given));
    return { abs: path.join(ws, r), rel: posix(r), via: named !== posix(r) ? named : undefined };
  };
  // A parent folder of a declared path may be created; a declared write covers a create.
  const allowed = (op, rel, to) => !declared || declared.some((d) => d.path === rel && (d.op === op || (d.op === 'write' && op === 'create')) && (op !== 'move' || d.to === to))
    || (op === 'mkdir' && declared.some((d) => [d.path, d.to].some((p) => p?.startsWith(`${rel}/`))));
  function step(op, rel, before, change, result, extra = {}) {
    if (!allowed(op, rel, extra.to) && !(extra.via && allowed(op, extra.via, extra.viaTo ?? extra.to))) throw coded('undeclared-write', `${migration} did not declare ${op} ${rel}${extra.to ? ` to ${extra.to}` : ''}`);
    // `expect` is the result, known before the change: a crash before `after` is recorded can still be undone.
    const entry = { seq: run.record.entries.length + 1, migration, op, path: rel, ...extra, before, expect: result };
    if (before?.bytes) {
      entry.before = { sha256: before.sha256, file: `${entry.seq}.before`, ...(before.mode != null ? { mode: before.mode } : {}) };
      writeAtomic(path.join(run.dir, entry.before.file), before.bytes);
    }
    run.record.entries.push(entry);
    save(run); // write-ahead: the entry and its before-image are on disk first
    fault('journaled');
    change();
    fault('changed');
    entry.after = result;
    save(run);
  }
  const snapshot = (abs) => { const b = readBytes(abs); return b ? { sha256: sha256(b), bytes: b, mode: modeOf(abs) } : null; };
  const ops = {
    mkdir(dir) {
      if (isDir(path.resolve(run.ws, dir))) return; // the workspace root included
      const { abs, rel } = relOf(dir);
      if (isDir(abs)) return; // a link to a folder that exists: nothing to create
      ops.mkdir(path.dirname(abs));
      step('mkdir', rel, null, () => fs.mkdirSync(abs), { dir: true });
    },
    writeFile(file, data) {
      const { abs, rel, via } = relOf(file);
      const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
      const before = snapshot(abs);
      if (before?.sha256 === sha256(bytes)) return; // already these bytes: no entry
      ops.mkdir(path.dirname(abs));
      step(before ? 'write' : 'create', rel, before, () => {
        writeAtomic(abs, bytes);
        if (before?.mode != null) fs.chmodSync(abs, before.mode);
      }, { sha256: sha256(bytes) }, via ? { via } : {});
    },
    remove(file) {
      const { abs, rel, via } = relOf(file, { link: 'refuse' });
      const before = snapshot(abs);
      if (!before) return;
      step('remove', rel, before, () => fs.rmSync(abs), null, via ? { via } : {});
    },
    move(from, to) {
      const src = relOf(from, { link: 'refuse' }), dst = relOf(to, { link: 'refuse' });
      const before = snapshot(src.abs);
      if (!before) throw coded('move-source-missing', `${src.rel} is not a file`);
      if (fs.existsSync(dst.abs)) throw coded('move-target-exists', `${dst.rel} exists`);
      const declaredMove = allowed('move', src.rel, dst.rel) || allowed('move', src.via ?? src.rel, dst.via ?? dst.rel);
      if (!declaredMove) throw coded('undeclared-write', `${migration} did not declare move ${src.rel} to ${dst.rel}`);
      ops.mkdir(path.dirname(dst.abs));
      const named = src.via || dst.via ? { via: src.via ?? src.rel, viaTo: dst.via ?? dst.rel } : {};
      step('move', src.rel, { sha256: before.sha256 }, () => fs.renameSync(src.abs, dst.abs), { sha256: before.sha256 }, { to: dst.rel, ...named });
    },
  };
  return ops;
}

/**
 * Revert a run, entries in reverse. Returns { ok, state: 'reverted' | 'partial', conflicts: [paths],
 * migrations: ids whose every entry is undone }. A path holding its `after` (or, with none recorded,
 * its `expect`) gets its before state back, mode included; one holding `before` is skipped; anything
 * else is a conflict, left alone. A before-image is used only after its sha256 matches the record.
 * The run record is updated; the caller updates migrations.json.
 */
export function revertRun(ws, runDir) {
  const file = path.join(runDir, 'run.json');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  const conflicts = [];
  const root = real(ws);
  const at = (rel) => path.join(root, ...rel.split('/'));
  // A new file where another one was moved away from: this run was taken back before, and that one stands here again.
  const backBefore = (e, now) => e.op === 'create' && now !== null && record.entries.some((m) => m.op === 'move' && m.path === e.path && m.seq < e.seq && m.before.sha256 === now && !isLink(at(e.path)) && inside(m.to) && !fs.existsSync(at(m.to)) && !isLink(at(m.to)));
  // run.json is data: an entry whose path leaves the workspace is a conflict, never touched.
  const inside = (rel) => typeof rel === 'string' && !path.isAbsolute(rel) && !/^[a-zA-Z]:/.test(rel) && !rel.split(/[\\/]/).includes('..') && rel !== '';
  for (const e of [...record.entries].reverse()) {
    const within = (rel) => { if (!inside(rel)) return false; const r = path.relative(root, real(at(rel))); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
    if (!within(e.path) || (e.op === 'move' && !within(e.to))) { conflicts.push(String(e.path)); continue; }
    const cur = at(e.path);
    const now = hashOf(cur);
    const after = 'after' in e ? e.after : e.expect;
    const image = () => {
      const b = readBytes(path.join(runDir, e.before.file));
      if (!b || sha256(b) !== e.before.sha256) throw coded('before-image-damaged', `the saved copy of ${e.path} does not match its record`);
      return b;
    };
    const restore = () => {
      writeAtomic(cur, image());
      if (e.before.mode != null) fs.chmodSync(cur, e.before.mode);
    };
    let undo = null;
    if (e.op === 'mkdir') {
      if (!isDir(cur)) continue;
      // Only a recorded `after`: with none, the folder may have existed already (mkdir failed with EEXIST).
      if (e.after && fs.readdirSync(cur).length === 0) undo = () => fs.rmdirSync(cur);
    } else if (e.op === 'move') {
      const dst = at(e.to);
      if (now === e.before.sha256 && !fs.existsSync(dst)) continue;
      if (after && now === null && hashOf(dst) === after.sha256) undo = () => fs.renameSync(dst, cur);
    } else {
      const before = e.before?.sha256 ?? null;
      if (now === before || backBefore(e, now)) continue; // already as before (or the change never happened)
      if (after !== undefined && now === (after?.sha256 ?? null)) undo = () => (e.before ? restore() : fs.rmSync(cur));
    }
    if (!undo) { conflicts.push(e.path); continue; }
    try { undo(); } catch (err) { if (err.code !== 'before-image-damaged') throw err; conflicts.push(e.path); }
  }
  const touched = new Set(record.entries.map((e) => e.migration));
  const blocked = new Set(record.entries.filter((e) => conflicts.includes(e.path)).map((e) => e.migration));
  record.state = conflicts.length ? 'partial' : 'reverted';
  record.conflicts = conflicts;
  writeAtomic(file, record);
  return { ok: !conflicts.length, state: record.state, conflicts, migrations: [...touched].filter((m) => !blocked.has(m)), message: conflicts.length ? `changed since the run, left alone: ${conflicts.join(', ')}` : undefined };
}

/**
 * For the JOURNALED_FROM self-test: what in a migration's source bypasses the context. Direct fs
 * writes, renames or removes (under any name fs is imported as), fs/promises, require(), any
 * child_process use, and ctx.runScript in a migration that does not declare consent.
 */
export function scanMigrationSource(text) {
  const found = [];
  const names = new Set(['fs']);
  for (const m of text.matchAll(/import\s+(?:\*\s+as\s+)?(\w+)\s+from\s+['"](?:node:)?fs['"]/g)) names.add(m[1]);
  const write = '(writeFile|appendFile|rename|rm|rmdir|unlink|mkdir|copyFile|cp|symlink|link|truncate|chmod|createWriteStream|open)(Sync)?';
  for (const n of names) for (const m of text.matchAll(new RegExp(`\\b${n}(?:\\.promises)?\\.${write}\\s*\\(`, 'g'))) found.push(`${n}.${m[1]}${m[2] ?? ''}`);
  if (/['"](node:)?child_process['"]/.test(text)) found.push('child_process');
  if (/['"](node:)?fs\/promises['"]/.test(text)) found.push('fs/promises');
  if (/\brequire\s*\(/.test(text)) found.push('require()');
  if (/\{[^}]*\b(writeFile|appendFile|rename|rm|rmdir|unlink|mkdir|copyFile|cp)\w*\b[^}]*\}\s*from\s+['"](node:)?fs/.test(text)) found.push('a write function imported from fs');
  if (/\bctx\.runScript\s*\(/.test(text) && !/export\s+const\s+consent\s*=\s*true/.test(text)) found.push('ctx.runScript in an automatic migration');
  return found;
}
