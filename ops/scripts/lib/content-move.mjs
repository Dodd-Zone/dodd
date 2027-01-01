// Move folders inside a workspace's content/ and keep every reference to them working.
// Used by move-content.mjs (a person's moves) and by migrations.
//
// A move is { from, to }, both content-relative ("missions/x" -> "missions/y").
// Applying a set of moves:
//   - renames the folders (fs.rename keeps mtimes, so the lesson and proposal intakes
//     and the Stop hook see nothing new), after checking each one can be renamed;
//   - rewrites references in the content's text files: relative Markdown links (in and
//     out of a moved folder, whose depth may change), content paths written out
//     ("missions/x/...", "content/missions/x/..."), and in frontmatter a session's
//     `mission:` when it changes parent. brain/ (derived) and ops-runs/ (job history)
//     keep their text;
//   - rewrites the path-keyed state: the lesson and proposal queues (seen keys, cids,
//     source paths, recurrence keys, mentions, outcome refs) and the next-step keys of
//     tasks made from a moved file's open steps;
//   - applies `edits` (whole-file writes the caller adds, e.g. a migration's index);
//   - backs up every file it changes and records a manifest, so rollback() puts the
//     folders and files back. A failure part-way rolls back what was done. A file that was
//     changed after the move is kept beside the one that comes back.
// A rewritten file keeps its mtime for the same reason the renames do, to within the
// microsecond or so utimes can set (it takes seconds as a double). A rolled-back file gets
// its exact time back where the copy from its backup keeps it (Windows), since the intakes
// compare mtimes exactly.
import { writeFileAtomic } from '../../../packages/core-lib/src/fs-atomic.mjs';
import { NotUtf8Error, readToWrite } from '../../../packages/core-lib/src/read-to-write.mjs';
import { trimTrailingSlashes } from '../../../packages/core-lib/src/trim-text.mjs';
import { isUtf8 } from 'node:buffer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import { windowsPowerShell } from '../../../packages/core-lib/src/program-paths.mjs';
import { rewriteJson } from './path-rewrite.mjs';
import { stateDirOf } from './legacy-names.mjs';
import { isManagedDir } from './managed.mjs';
import { markdownTargets, relativeMarkdownTarget, rewriteMarkdownTargets } from '../../../packages/core-lib/src/content-links.mjs';

const KEEP_TEXT = new Set(['brain', 'ops-runs']);
const TEXT_FILE = /\.(md|markdown|ya?ml|txt)$/i;
const STATE_FILES = [['lessons', 'queue.json'], ['proposals', 'queue.json']];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const posix = path.posix;

// A link or junction inside content/ may point anywhere: a move whose source folder or
// destination parent resolves outside the real content/ would rename someone else's files.
// The climb uses lstat, so a link whose target does not exist (yet) is found and counts as outside: existsSync would
// skip it and a folder made later at that target would take the move. It runs again in applyContentMove, after the
// plan, because a link can appear between the two.
function resolvesInside(content, rel) {
  const root = fs.realpathSync.native(content);
  let at = path.dirname(path.join(content, ...rel.split('/')));
  while (!fs.lstatSync(at, { throwIfNoEntry: false }) && at !== path.dirname(at)) at = path.dirname(at);
  let real;
  try { real = fs.realpathSync.native(at); } catch { return false; }
  const r = path.relative(root, real);
  return r === '' || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r));
}

const clean = (p) => trimTrailingSlashes(String(p).replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/^content\//, ''));

/** Moves as content-relative, "/"-separated paths, longest `from` first. */
export function normalizeMoves(moves) {
  return moves.map((m) => ({ from: clean(m.from), to: clean(m.to) })).sort((a, b) => b.from.length - a.from.length);
}

/** Where a content-relative path ends up after the moves, or null when no move covers it. */
export function mapPath(rel, moves) {
  for (const m of moves) {
    if (rel === m.from) return m.to;
    if (rel.startsWith(`${m.from}/`)) return m.to + rel.slice(m.from.length);
  }
  return null;
}

// Text files whose links a move rewrites. A folder another tool keeps checksums of
// (lib/managed.mjs: the Operating Brain) is skipped, so its links stay as they are.
function walk(dir, base, out) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  if (base && isManagedDir(entries)) return out;
  for (const e of entries) {
    if (e.name === '.git' || e.name === 'node_modules' || e.name === '.obsidian') continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (!base && KEEP_TEXT.has(e.name)) continue;
    if (e.isDirectory()) walk(path.join(dir, e.name), rel, out);
    else if (e.isFile() && TEXT_FILE.test(e.name)) out.push(rel);
  }
  return out;
}

// ------------------------------------------------------------------ text rewriting

/** Whether a link spelled so, inline and as a definition, is read as it stands and names `path`. */
function readsBack(spelled, path, angle) {
  const written = angle ? `<${spelled}>` : spelled;
  const read = [...markdownTargets(`[x](${written})\n[x]: ${written}`)];
  if (read.length !== 2 || read.some((t) => t !== spelled)) return false;
  const link = relativeMarkdownTarget(spelled, 'x.md');
  if (!link || link.tail) return false;
  let named = link.file;
  try { named = decodeURIComponent(named); } catch { /* read as written */ }
  return named === path;
}

// What ends or cuts a link, encoded when a name can't be written as it is.
const BREAKS = { plain: /[%#?:\s()<>[\]`]/g, angle: /[%#?:<>\]\r\n]/g };
const encoded = (c) => (c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c));

/** `path`, which a move computed, written as `file` was: a name that was there keeps its spelling, a new one
 *  is encoded so that it reads back as itself. Null when no spelling does. */
function spellAs(path, file, angle) {
  let decodes = true;
  try { decodeURIComponent(file); } catch { decodes = false; }
  const plain = (s) => (decodes ? decodeURIComponent(s) : s);
  const spelled = new Map(file.split('/').map((s) => [plain(s), s]));
  const kept = path.split('/').map((name) => {
    if (spelled.has(name)) return spelled.get(name);
    let out = decodes ? name.replace(/%/g, '%25').replace(/#/g, '%23').replace(/\?/g, '%3F') : name;
    if (!angle || /%20/.test(file)) out = out.replace(/ /g, '%20');
    if (/%2[89]/i.test(file)) out = out.replace(/\(/g, '%28').replace(/\)/g, '%29');
    return out;
  }).join('/');
  if (readsBack(kept, path, angle)) return kept;
  // All of it encoded, also the names that were there: one "%" that decodes to nothing keeps the whole from decoding.
  const all = path.split('/').map((name) => name.replace(angle ? BREAKS.angle : BREAKS.plain, encoded)).join('/');
  return readsBack(all, path, angle) ? all : null;
}

// A link that isn't updated shows up in Knowledge > Health; a damaged text shows up nowhere. When in doubt, a
// move leaves the text as it is.
function rewriteTarget(target, oldRel, newRel, moves, { angle }, exists) {
  // In <…>, quotes or "://" are a tag or a citation far more often than a file.
  if (angle && /"|:\/\//.test(target)) return target;
  const link = relativeMarkdownTarget(target, oldRel);
  if (!link) return target;
  const { file, tail, resolved } = link;
  // Words in <…> are a link only when they name something that is there.
  if (angle && /[\s'=]/.test(target) && !exists?.(resolved)) return target;
  const moved = mapPath(resolved, moves);
  if (oldRel === newRel && moved === null) return target;
  let rel = posix.relative(posix.dirname(newRel), moved ?? resolved) || '.';
  if (rel === (posix.relative(posix.dirname(oldRel), resolved) || '.')) return target;
  rel = spellAs(rel, file, angle);
  if (rel === null) return target;
  if (file.endsWith('/') && !rel.endsWith('/')) rel += '/';
  if (file.startsWith('./') && !rel.startsWith('.')) rel = `./${rel}`;
  return rel + tail;
}

function pathRegex(moves) {
  const alts = [];
  for (const m of moves) {
    alts.push(esc(m.from));
    if (m.from.includes('/')) alts.push(esc(m.from.replace(/\//g, '\\')));
  }
  alts.sort((a, b) => b.length - a.length);
  // A bare content path ("missions/x/..."), or one after "content/" (also inside an absolute path).
  const before = `((?<=[/\\\\])content[/\\\\]|(?<![\\w.\\-/\\\\])(?:content[/\\\\])?)`;
  return new RegExp(`${before}(${alts.join('|')})(?=$|[/\\\\\\s\`'"()\\]#|,;:*>]|\\.(?:\\s|$))`, 'g');
}

/**
 * Rewrite one file's text for the moves. `oldRel` is where the file was, `newRel` where
 * it is after the moves (the same when it did not move). `exists(rel)` says whether a
 * content-relative path is there before the moves. Returns { text, n }.
 */
export function rewriteText(text, oldRel, newRel, moves, re = pathRegex(moves), exists = null) {
  let n = 0;
  const target = (t, form) => {
    const next = rewriteTarget(t, oldRel, newRel, moves, form, exists);
    if (next !== t) n++;
    return next;
  };
  let out = rewriteMarkdownTargets(text, target);
  out = out.replace(re, (hit, prefix = '', from) => {
    const back = from.includes('\\');
    const key = back ? from.replace(/\\/g, '/') : from;
    const to = moves.find((m) => m.from === key)?.to;
    if (!to) return hit;
    n++;
    return (prefix || '') + (back ? to.replace(/\//g, '\\') : to);
  });
  // Frontmatter that names the parent.
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(out);
  if (fm && oldRel !== newRel) {
    let head = fm[1];
    const newSession = /^missions\/([^/]+)\/sessions\/[^/]+\/[^/]+$/.exec(newRel);
    if (newSession) {
      const parent = newSession[1];
      head = head.replace(/^mission:\s*(.*)$/m, (line, v) => (v.replace(/['"]/g, '').trim() === parent ? line : (n++, `mission: ${parent}`)));
    }
    if (head !== fm[1]) out = out.slice(0, fm.index) + fm[0].replace(fm[1], () => head) + out.slice(fm.index + fm[0].length);
  }
  return { text: out, n };
}

// ------------------------------------------------------------------ state rewriting

/** A rewriter for queue strings: a path, or a cid "log:<path>#...", "report:", "summary:". */
export function stateRewriter(moves) {
  const out = {
    count: 0,
    text(s) {
      if (typeof s !== 'string' || !s) return s;
      const m = /^((?:log|report|summary):)?(.*)$/s.exec(s);
      const prefix = m[1] || '';
      const rest = m[2];
      for (const mv of moves) {
        if (rest === mv.from || rest.startsWith(`${mv.from}/`) || rest.startsWith(`${mv.from}#`)) {
          out.count++;
          return prefix + mv.to + rest.slice(mv.from.length);
        }
      }
      return s;
    },
  };
  return out;
}

// The dashboard's next-step key of a task made on the old Next steps page:
// sha1 of "<content path>\n<step text>", 12 hex characters.
const STEP_RE = /^\s*[-*+]\s+\[ \]\s+(.+?)\s*$/gm;
const stepKey = (id, text) => crypto.createHash('sha1').update(`${id}\n${text.trim()}`).digest('hex').slice(0, 12);

// A file that isn't UTF-8, read as the encodings that it may have: read as UTF-8, a path in UTF-16 or one with an é is not found.
const otherReadings = (bytes) => (isUtf8(bytes) ? [] : ['windows-1252', 'utf-16le', 'utf-16be'].map((name) => new TextDecoder(name).decode(bytes)));

// ------------------------------------------------------------------ plan

/**
 * What applying the moves would do. Returns { moves, errors, files, state, steps } where
 * files are [{ oldRel, newRel, n }] of text files whose text changes, state the queue
 * files whose content changes, and steps the next-step keys that change.
 */
export function planContentMove(ws, rawMoves, { projectRenames = {}, aliases = [] } = {}) {
  const content = path.join(ws, 'content');
  const moves = normalizeMoves(rawMoves);
  // `aliases` rewrite references but move nothing: a folder whose contents go elsewhere
  // (a migration may point an old README at its new home). The real moves,
  // being longer, win where both match.
  const refs = normalizeMoves([...rawMoves, ...aliases]);
  const errors = [];
  for (const m of moves) {
    if (!m.from || !m.to || m.from.split('/').includes('..') || m.to.split('/').includes('..') || path.isAbsolute(m.from) || path.isAbsolute(m.to)) {
      errors.push(`${m.from} -> ${m.to}: both must be paths inside content/`);
      continue;
    }
    if (!fs.existsSync(path.join(content, m.from))) errors.push(`${m.from} does not exist`);
    else if (!resolvesInside(content, m.from) || !resolvesInside(content, m.to)) {
      errors.push(`${m.from} -> ${m.to}: a link or junction leads outside content/`);
      continue;
    }
    if (fs.existsSync(path.join(content, m.to))) errors.push(`${m.to} already exists`);
    if (m.to === m.from || m.to.startsWith(`${m.from}/`)) errors.push(`${m.from} -> ${m.to}: a folder cannot move into itself`);
    for (const o of moves) if (o !== m && (m.from.startsWith(`${o.from}/`) || m.to === o.to)) errors.push(`${m.from} and ${o.from} overlap: move them separately`);
  }
  const re = pathRegex(refs);
  // Only what stays in content/ is asked for.
  const exists = (rel) => {
    const at = path.resolve(content, rel);
    const inside = path.relative(content, at);
    return inside !== '..' && !inside.startsWith(`..${path.sep}`) && !path.isAbsolute(inside) && fs.existsSync(at);
  };
  // A file that is written back has to be UTF-8, or letters are lost. One that only moves may be anything.
  const canWrite = (rel) => {
    try { readToWrite(path.join(content, ...rel.split('/')), `content/${rel}`); } catch (e) { if (!(e instanceof NotUtf8Error)) throw e; errors.push(e.message); }
  };
  const rewrite = (text, oldRel, newRel) => {
    let { text: next, n } = rewriteText(text, oldRel, newRel, refs, re, exists);
    if (oldRel.startsWith('tasks/') && Object.keys(projectRenames).length) {
      next = next.replace(/^(project:\s*)(['"]?)([^'"\r\n]+)\2(\s*)$/m, (line, a, q, v, sp) => (projectRenames[v.trim()] ? (n++, `${a}${projectRenames[v.trim()]}${sp}`) : line));
    }
    return { next, n };
  };
  const files = [];
  const steps = new Map();
  for (const oldRel of walk(content, '', [])) {
    const newRel = mapPath(oldRel, moves) ?? oldRel;
    const bytes = fs.readFileSync(path.join(content, ...oldRel.split('/')));
    const text = bytes.toString('utf8');
    const { next, n } = rewrite(text, oldRel, newRel);
    if (oldRel !== newRel && oldRel.endsWith('.md')) {
      for (const s of text.matchAll(STEP_RE)) steps.set(stepKey(oldRel, s[1]), stepKey(newRel, s[1]));
    }
    if (!n) {
      if (otherReadings(bytes).some((t) => rewrite(t, oldRel, newRel).n)) canWrite(oldRel);
      continue;
    }
    canWrite(oldRel);
    files.push({ oldRel, newRel, n, text: next });
  }
  // Tasks made from a moved file's open step point at it by key.
  for (const f of walk(path.join(content, 'tasks'), 'tasks', [])) {
    const entry = files.find((x) => x.oldRel === f);
    const bytes = entry ? null : fs.readFileSync(path.join(content, ...f.split('/')));
    const text = entry ? entry.text : bytes.toString('utf8');
    const stepped = (t) => t.replace(/^(source:\s*['"]?next-step:)([0-9a-f]{12})/m, (line, a, k) => (steps.has(k) ? a + steps.get(k) : line));
    const next = stepped(text);
    if (next === text) {
      // One that the first loop has named already is not named twice.
      if (bytes && !errors.some((e) => e.startsWith(`content/${f} `)) && otherReadings(bytes).some((t) => stepped(t) !== t)) canWrite(f);
      continue;
    }
    if (entry) {
      entry.text = next;
      entry.n++;
    } else {
      canWrite(f);
      files.push({ oldRel: f, newRel: f, n: 1, text: next });
    }
  }
  const state = [];
  const stateDir = stateDirOf(ws);
  for (const parts of STATE_FILES) {
    const file = path.join(stateDir, ...parts);
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    const rw = stateRewriter(refs);
    const next = `${JSON.stringify(rewriteJson(JSON.parse(raw), rw, { keys: true }), null, 2)}\n`;
    if (rw.count) state.push({ file, n: rw.count, text: next });
  }
  return { moves, refs, errors, files, state, steps: [...steps].filter(([a, b]) => a !== b).length };
}

// ------------------------------------------------------------------ apply and roll back

/** Processes that write the queues or hold content open: the dashboard (it runs the jobs). Windows only. */
export function runningWriters() {
  if (process.platform !== 'win32') return '';
  const ps = [
    "$p = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'next dev|next start|control-plane|start-dashboard|supervisor-roles|jobs trigger' } | ForEach-Object { \"$($_.Name) $($_.ProcessId)\" })",
    '$l = Get-NetTCPConnection -LocalPort 38472 -State Listen -ErrorAction SilentlyContinue',
    'if ($l) { $p += "dashboard (port 38472) $($l[0].OwningProcess)" }',
    '$p -join "`n"',
  ].join('\n');
  const file = path.join(os.tmpdir(), `content-move-check-${process.pid}.ps1`);
  fs.writeFileSync(file, ps);
  try {
    return execFileSync(windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' }).trim();
  } finally {
    fs.rmSync(file, { force: true });
  }
}

const hash = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hashOf = (file) => hash(fs.readFileSync(file));
/** The number that the file system gave a folder, with its birth: a rename keeps both, another folder has others. */
const folderId = (dir) => {
  const st = fs.statSync(dir, { bigint: true, throwIfNoEntry: false });
  return st?.ino ? `${st.ino}-${st.birthtimeNs}` : undefined;
};
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/**
 * Apply a plan from planContentMove. `edits` are extra whole-file writes ({ file: absolute
 * path inside the workspace, text } or { file, remove: true } for an empty folder or a
 * file), applied after the moves and rolled back with them. Returns { manifest, backupDir }.
 */
export function applyContentMove(ws, plan, { edits = [], backupDir, allowRunning = false, failAfter = Number(process.env.DODD_MOVE_TEST_FAIL_STEP || 0) } = {}) {
  if (plan.errors.length) throw new Error(`the moves are not possible:\n- ${plan.errors.join('\n- ')}`);
  if (!allowRunning) {
    const busy = runningWriters();
    if (busy) throw new Error(`close the dashboard first (it runs the jobs that write the queues):\n${busy}`);
  }
  const content = path.join(ws, 'content');
  const abs = (rel) => path.join(content, ...rel.split('/'));
  // Every folder can be renamed (nothing holds it open), checked before anything changes.
  for (const m of plan.moves) {
    const src = abs(m.from);
    const probe = `${src}.move-check-${process.pid}`;
    try {
      fs.renameSync(src, probe);
      fs.renameSync(probe, src);
    } catch (e) {
      if (fs.existsSync(probe) && !fs.existsSync(src)) fs.renameSync(probe, src);
      throw new Error(`content/${m.from} cannot be renamed (${e.code || e.message}): a program has it open. Nothing was changed.`);
    }
  }
  backupDir = path.resolve(backupDir || path.join(stateDirOf(ws), 'content-moves', stamp()));
  fs.mkdirSync(path.join(backupDir, 'files'), { recursive: true });
  const manifest = { createdAt: new Date().toISOString(), workspace: ws, moves: plan.moves, renamed: [], files: [], created: [], removed: [], after: {} };
  const manifestFile = path.join(backupDir, 'manifest.json');
  const save = () => writeFileAtomic(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  let backups = 0;
  const backup = (file) => {
    const to = path.join(backupDir, 'files', String(++backups));
    fs.copyFileSync(file, to);
    const st = fs.statSync(file);
    // mtimeNs: the exact time (a bigint stat), as a string for the JSON manifest.
    return { backup: to, atimeMs: st.atimeMs, mtimeMs: st.mtimeMs, mtimeNs: String(fs.statSync(file, { bigint: true }).mtimeNs) };
  };
  let step = 0;
  const tick = () => {
    if (failAfter && ++step >= failAfter) throw new Error(`DODD_MOVE_TEST_FAIL_STEP=${failAfter}: a forced failure (test only)`);
  };
  save();
  try {
    // 1. Back up the files that will change, where they are now. `after` is what the move writes: a later rollback
    // keeps a copy of whatever differs from it.
    for (const f of plan.files) manifest.files.push({ rel: `content/${f.oldRel}`, after: hash(f.text), ...backup(abs(f.oldRel)) });
    for (const s of plan.state) manifest.files.push({ rel: path.relative(ws, s.file).split(path.sep).join('/'), after: hash(s.text), ...backup(s.file) });
    for (const e of edits) {
      const rel = path.relative(ws, e.file).split(path.sep).join('/');
      if (rel.startsWith('..')) throw new Error(`${e.file} is outside the workspace`);
      if (fs.existsSync(e.file) && fs.statSync(e.file).isFile()) manifest.files.push({ rel, ...(e.remove ? {} : { after: hash(e.text) }), ...backup(e.file) });
    }
    save();
    // 2. The folder moves.
    for (const m of plan.moves) {
      tick();
      // A link made since the plan must not take the move: check before the folder is made and again before the rename.
      const leaves = () => { if (!resolvesInside(content, m.from) || !resolvesInside(content, m.to)) throw new Error(`${m.from} -> ${m.to}: a link or junction leads outside content/`); };
      leaves();
      // Recorded first: a move that is cut off here must not leave a folder that its undo doesn't know of.
      manifest.renamed.push({ ...m, id: folderId(abs(m.from)) });
      save();
      try {
        fs.mkdirSync(path.dirname(abs(m.to)), { recursive: true });
        leaves();
        fs.renameSync(abs(m.from), abs(m.to));
      } catch (e) {
        manifest.renamed.pop();
        save();
        throw e;
      }
    }
    // 3. The rewrites, each keeping its file's times.
    const write = (file, text, times) => {
      fs.writeFileSync(file, text);
      if (times) fs.utimesSync(file, times.atimeMs / 1000, times.mtimeMs / 1000);
    };
    for (const f of plan.files) {
      tick();
      write(abs(f.newRel), f.text, manifest.files.find((x) => x.rel === `content/${f.oldRel}`));
    }
    for (const s of plan.state) write(s.file, s.text);
    // 4. The caller's edits.
    for (const e of edits) {
      tick();
      const rel = path.relative(ws, e.file).split(path.sep).join('/');
      if (e.remove) {
        if (!fs.existsSync(e.file)) continue;
        if (fs.statSync(e.file).isDirectory()) {
          if (fs.readdirSync(e.file).length) throw new Error(`${rel} is not empty, so it was not removed`);
          fs.rmdirSync(e.file);
        } else fs.rmSync(e.file);
        manifest.removed.push(rel);
      } else {
        const existed = fs.existsSync(e.file);
        fs.mkdirSync(path.dirname(e.file), { recursive: true });
        fs.writeFileSync(e.file, e.text);
        if (!existed) {
          manifest.created.push(rel);
          manifest.after[rel] = hash(e.text);
        }
      }
      save();
    }
    manifest.completedAt = new Date().toISOString();
    save();
    return { manifest: manifestFile, backupDir };
  } catch (e) {
    let undone = '';
    try {
      rollbackContentMove(manifestFile, { allowRunning: true });
      undone = 'Everything done so far was put back.';
    } catch (r) {
      undone = `Putting it back failed too (${r.message}); run move-content.mjs --rollback "${manifestFile}".`;
    }
    throw new Error(`${e.message}\n${undone}`);
  }
}

/** Does the file hold something that neither the move nor the time before it left there? A manifest of an older
 *  core has no `after`, so each file that the move rewrote counts as changed and is kept once. */
function changedSince(f, file) {
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  const now = hashOf(file);
  if (now === hashOf(f.backup)) return false;
  return now !== f.after;
}

/**
 * Undo an applied (or half-applied) move from its manifest. Returns the manifest, and in `kept` the copies of the
 * files that were changed after the move: each stands beside its file.
 */
export function rollbackContentMove(manifestFile, { allowRunning = false } = {}) {
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  if (manifest.rolledBackAt) throw new Error(`this move was rolled back already (${manifest.rolledBackAt}). Nothing was changed.`);
  const ws = manifest.workspace;
  const content = path.join(ws, 'content');
  const abs = (rel) => path.join(content, ...rel.split('/'));
  if (!allowRunning) {
    const busy = runningWriters();
    if (busy) throw new Error(`close the dashboard first (it writes the files this puts back):\n${busy}\nNothing was changed.`);
  }
  // Is the folder at its old place already, after an undo or a move that was cut off, or by hand? Only its number tells: what
  // stands there can be another one.
  const isBack = (m) => Boolean(m.id) && !fs.existsSync(abs(m.to)) && folderId(abs(m.from)) === m.id;
  const find = (id) => fs.readdirSync(content, { recursive: true, withFileTypes: true }).filter((e) => e.isDirectory())
    .map((e) => path.join(e.parentPath, e.name)).find((dir) => folderId(dir) === id);
  // Where a move's folder is now: a later move of the same call can have taken it along (`b=a/b` with `a=c`).
  const place = (m) => manifest.renamed.slice(manifest.renamed.indexOf(m) + 1).filter((o) => !isBack(o)).reduce((rel, o) => mapPath(rel, [o]) ?? rel, m.to);
  // Looked at before anything changes: a rename that fails halfway would leave the rest undone. The old place of such
  // moves comes free only on the way back.
  const crosses = (m) => manifest.renamed.some((o) => o !== m && (`${o.to}/`.startsWith(`${m.from}/`) || `${m.to}/`.startsWith(`${o.from}/`)));
  const away = manifest.renamed.filter((m) => !isBack(m));
  const blocked = away.flatMap((m) => {
    if (!fs.existsSync(abs(place(m)))) return [`content/${place(m)} is gone; put the folder back there first (undo a later move of it)`];
    // Another number alone can be a copied workspace. That the folder itself stands somewhere else can't.
    const moved = m.id && folderId(abs(place(m))) !== m.id && find(m.id);
    if (moved) return [`content/${place(m)} is another folder now; move it somewhere else (the one that this move put there is ${path.relative(ws, moved).split(path.sep).join('/')})`];
    return fs.existsSync(abs(m.from)) && !crosses(m) ? [`content/${m.from} is there again; move it somewhere else`] : [];
  });
  if (blocked.length) throw new Error(`the move cannot be undone:\n- ${blocked.join('\n- ')}\nNothing was changed.`);
  const ids = away.map((m) => folderId(abs(place(m)))); // an older record has none, and a copied workspace has others
  away.forEach((m, i) => (m.id = ids[i]));
  writeFileAtomic(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  const kept = [];
  const time = stamp();
  // Where a path inside a moved folder is once the folder is back.
  const back = manifest.renamed.map((m) => ({ from: m.to, to: m.from }));
  const home = (file) => {
    const rel = mapPath(path.relative(content, file).split(path.sep).join('/'), back);
    return rel === null ? file : abs(rel);
  };
  // A name has at most 255 characters (Windows) or bytes: a long one is cut, so that the copy can be made.
  const copyName = (file) => {
    let name = path.basename(file);
    while (Buffer.byteLength(name) > 200) name = [...name].slice(0, -1).join('');
    for (let n = 1; ; n++) {
      const copy = path.join(path.dirname(file), `${name}.changed-since-move-${time}${n > 1 ? `-${n}` : ''}`);
      if (!fs.existsSync(copy)) return copy;
    }
  };
  const pruneEmpty = (start) => {
    let dir = start;
    while (dir.startsWith(content + path.sep) && !(fs.existsSync(dir) && fs.readdirSync(dir).length)) {
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
      dir = path.dirname(dir);
    }
  };
  for (const rel of [...manifest.created].reverse()) {
    const p = path.join(ws, ...rel.split('/'));
    if (fs.statSync(p, { throwIfNoEntry: false })?.isFile() && hashOf(p) !== manifest.after?.[rel]) {
      const copy = copyName(p);
      fs.renameSync(p, copy);
      kept.push(home(copy));
    }
    fs.rmSync(p, { force: true });
    pruneEmpty(path.dirname(p));
  }
  for (const m of [...manifest.renamed].reverse()) {
    if (!isBack(m)) {
      fs.mkdirSync(path.dirname(abs(m.from)), { recursive: true });
      fs.renameSync(abs(m.to), abs(m.from));
    }
    pruneEmpty(path.dirname(abs(m.to))); // the folders the move created
  }
  // After the renames: a folder made at the new place again would stand in the way of the next try.
  for (const rel of manifest.removed) {
    // A removed folder was empty; a removed file is restored from its backup below.
    if (!manifest.files.some((f) => f.rel === rel)) fs.mkdirSync(home(path.join(ws, ...rel.split('/'))), { recursive: true });
  }
  for (const f of manifest.files) {
    const target = path.join(ws, ...f.rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (changedSince(f, target)) {
      const copy = copyName(target);
      fs.copyFileSync(target, copy, fs.constants.COPYFILE_EXCL);
      kept.push(copy);
    }
    fs.copyFileSync(f.backup, target);
    // On Windows the copy already puts back the exact mtime, and utimes (seconds as a double)
    // would move it by up to a microsecond, which the intakes' exact `seen` check reads as
    // an edit. utimes only where the copy did not keep the time, or for a manifest without
    // mtimeNs (written by an older core).
    if (!f.mtimeNs || fs.statSync(target, { bigint: true }).mtimeNs !== BigInt(f.mtimeNs)) fs.utimesSync(target, f.atimeMs / 1000, f.mtimeMs / 1000);
  }
  manifest.rolledBackAt = new Date().toISOString();
  writeFileAtomic(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  return { ...manifest, kept };
}
