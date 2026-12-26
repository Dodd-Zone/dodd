// The "working now" feed (design 2026-11-08-agent-coordination, section 4): one
// file per session, <workspace>/.dodd/presence/<session>.json, rewritten
// atomically by that session only (its hooks, or presence_set), so nobody
// contends for it. Plain ESM so the dodd plugin hooks run it under bare node;
// types in presence.d.mts.
//
// Privacy: never the prompt, the last assistant message, the session title or
// transcript text. A record holds ids, paths, the branch, a task id and the note
// the agent writes on purpose (presence_set, capped and leak-scanned there).
//
// States (decision C-N1), from lastSeen:
//   working   seen < 10 min ago and the last event is not a stop
//   idle      stopped, or seen < 2 h ago
//   stale     seen 2-24 h ago (listed only on request)
//   gone      > 24 h: the next reader deletes the file (lazy pruning, no job)
import fs from 'node:fs';
import path from 'node:path';
import { repoFromRemoteUrl } from './gh-accounts.mjs';

export const WORKING_MS = 10 * 60_000;
export const IDLE_MS = 2 * 3_600_000;
export const STALE_MS = 24 * 3_600_000;
/** prompt and tool events rewrite the file at most this often (by its mtime). */
export const THROTTLE_MS = 60_000;
export const NOTE_MAX = 200;
export const EVENTS = ['start', 'prompt', 'tool', 'stop'];

const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/;
export const isSessionId = (s) => typeof s === 'string' && SESSION_RE.test(s);

export const presenceDir = (stateDir) => path.join(stateDir, 'presence');
export function presenceFile(stateDir, session) {
  if (!isSessionId(session)) throw new Error(`not a session id: ${String(session).slice(0, 40)}`);
  return path.join(presenceDir(stateDir), `${session}.json`);
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e?.code) || attempt >= 3) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (attempt + 1));
    }
  }
}

/** One session's record, or null (missing or unreadable). */
export function readPresence(stateDir, session) {
  try {
    const rec = JSON.parse(fs.readFileSync(presenceFile(stateDir, session), 'utf8'));
    return rec && typeof rec === 'object' && rec.session === session ? rec : null;
  } catch {
    return null;
  }
}

/**
 * Where a folder is in git, from files only (no git process): the checkout root,
 * the repo's common git dir (the same for a base clone and all its worktrees),
 * the branch, and owner/name of its origin remote. Nulls outside a repo. The address of the remote
 * can hold a password, so it is never returned: a caller that reads it differently passes `readRepo`.
 */
export function gitInfo(cwd, readRepo = repoFromRemoteUrl) {
  const none = { worktree: null, gitDir: null, branch: null, repo: null };
  let dir = cwd ? path.resolve(cwd) : null;
  while (dir) {
    const dotGit = path.join(dir, '.git');
    let st = null;
    try {
      st = fs.statSync(dotGit);
    } catch {
      /* not here */
    }
    if (st) {
      try {
        let ownGitDir = dotGit;
        if (st.isFile()) {
          const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
          if (!m) return none;
          ownGitDir = path.resolve(dir, m[1].trim());
        }
        let common = ownGitDir;
        try {
          common = path.resolve(ownGitDir, fs.readFileSync(path.join(ownGitDir, 'commondir'), 'utf8').trim());
        } catch {
          /* a main checkout: its own git dir is the common one */
        }
        let branch = null;
        try {
          const head = fs.readFileSync(path.join(ownGitDir, 'HEAD'), 'utf8').trim();
          const hm = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
          branch = hm ? hm[1] : null;
        } catch {
          /* no HEAD */
        }
        let repo = null;
        try {
          const cfg = fs.readFileSync(path.join(common, 'config'), 'utf8');
          const rm = /\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/.exec(cfg);
          repo = rm ? readRepo(rm[1]) : null;
        } catch {
          /* no config */
        }
        // One spelling per folder (8.3 short names, case, junctions), so two
        // sessions on the same repo compare equal.
        const real = (p) => {
          try {
            return fs.realpathSync.native(p);
          } catch {
            return p;
          }
        };
        return { worktree: real(dir), gitDir: real(common), branch, repo };
      } catch {
        return none;
      }
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return none;
}

/** working | idle | stale | gone, from the record's lastSeen and lastEvent. */
export function presenceState(rec, now = Date.now()) {
  const seen = Date.parse(rec?.lastSeen ?? '');
  if (!Number.isFinite(seen)) return 'gone';
  const age = now - seen;
  if (age > STALE_MS) return 'gone';
  if (age > IDLE_MS) return 'stale';
  if (rec.lastEvent !== 'stop' && age < WORKING_MS) return 'working';
  return 'idle';
}

/**
 * Record a hook event for a session. prompt and tool events are throttled by the
 * file's mtime (one stat, no read, when nothing is due); start and stop always
 * write. Keeps everything the record already has (the note, task, parent, the
 * notice cursor). Returns { written, record, created }.
 */
export function touchPresence(stateDir, { session, event, cwd, harness = 'claude-code', instance = null, now = Date.now(), throttleMs = THROTTLE_MS }) {
  const file = presenceFile(stateDir, session);
  if (event === 'prompt' || event === 'tool') {
    try {
      if (now - fs.statSync(file).mtimeMs < throttleMs) return { written: false, record: null, created: false };
    } catch {
      /* no file yet: write it */
    }
  }
  const prev = readPresence(stateDir, session);
  const at = new Date(now).toISOString();
  const git = cwd ? gitInfo(cwd) : null;
  const record = {
    ...(prev ?? {}),
    session,
    harness: prev?.harness ?? harness,
    instance: instance ?? prev?.instance ?? null,
    startedAt: prev?.startedAt ?? at,
    lastSeen: at,
    lastEvent: EVENTS.includes(event) ? event : 'tool',
    ...(cwd ? { cwd: path.resolve(cwd), repo: git.repo, gitDir: git.gitDir, worktree: git.worktree, branch: git.branch } : {}),
  };
  writeAtomic(file, record);
  return { written: true, record, created: !prev };
}

/** Merge fields into an existing record (the notice cursor, for one); false when the session has none. */
export function patchPresence(stateDir, session, patch) {
  const prev = readPresence(stateDir, session);
  if (!prev) return false;
  writeAtomic(presenceFile(stateDir, session), { ...prev, ...patch, session });
  return true;
}

/** Cap a note field: one line, at most NOTE_MAX characters. */
export function capNote(s) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > NOTE_MAX ? `${t.slice(0, NOTE_MAX - 1)}…` : t;
}

/**
 * Set the agent-written part of a session's record: note {doing, committed, next},
 * task, parent. A field given as null or '' clears it; one left out is kept.
 * Creates the record when the session has none yet (a Codex session, or hooks
 * off). The caller has already leak-scanned the text.
 */
export function setPresenceNote(stateDir, session, fields, { harness = 'claude-code', now = Date.now() } = {}) {
  const prev = readPresence(stateDir, session);
  const at = new Date(now).toISOString();
  const note = { ...(prev?.note ?? {}) };
  for (const k of ['doing', 'committed', 'next']) {
    if (fields[k] === undefined) continue;
    if (fields[k] === null || fields[k] === '') delete note[k];
    else note[k] = capNote(fields[k]);
  }
  const record = {
    ...(prev ?? { session, harness, startedAt: at, lastSeen: at, lastEvent: 'prompt' }),
    session,
    note: Object.keys(note).filter((k) => k !== 'at').length ? { ...note, at } : undefined,
  };
  if (!record.note) delete record.note;
  for (const k of ['task', 'parent']) {
    if (fields[k] === undefined) continue;
    if (fields[k] === null || fields[k] === '') delete record[k];
    else record[k] = capNote(fields[k]).slice(0, 80);
  }
  writeAtomic(presenceFile(stateDir, session), record);
  return record;
}

/**
 * Every session's record with its state, newest first. Gone records (> 24 h) are
 * deleted on the way (lazy pruning). Options: includeIdle (default true),
 * includeStale (default false), repo (owner/name, case-insensitive, or a gitDir), and
 * memory: folderMemory of ./file-memory.mjs, for a process that asks often. A hook asks once and doesn't load it.
 */
export function listPresence(stateDir, { now = Date.now(), includeIdle = true, includeStale = false, repo = null, memory = null } = {}) {
  const dir = presenceDir(stateDir);
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const rows = [];
  // Hundreds of sessions leave a record a day, and one page asks for them several times.
  const known = memory?.('presence', path.resolve(dir));
  for (const n of names) {
    const file = path.join(dir, n);
    let rec = null;
    try {
      const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
      rec = known ? known.read(file, read) : read();
    } catch {
      // Torn or hand-edited: skipped; deleted once old enough to be gone.
      try {
        if (now - fs.statSync(file).mtimeMs > STALE_MS) fs.rmSync(file, { force: true });
      } catch {
        /* gone */
      }
      continue;
    }
    if (!rec || !isSessionId(rec.session)) continue;
    const state = presenceState(rec, now);
    if (state === 'gone') {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* another reader got it */
      }
      continue;
    }
    if (state === 'stale' && !includeStale) continue;
    if (state === 'idle' && !includeIdle) continue;
    if (repo) {
      const want = String(repo).toLowerCase();
      const hit =
        String(rec.repo ?? '').toLowerCase() === want ||
        (rec.gitDir && path.resolve(rec.gitDir).toLowerCase() === path.resolve(repo).toLowerCase()) ||
        // A session in the workspace that pushes or lands a worktree with git -C (targets, set by the notices hook).
        (Array.isArray(rec.targets) && rec.targets.some((t) => String(t?.repo ?? '').toLowerCase() === want));
      if (!hit) continue;
    }
    // What is kept is copied: nothing a caller changes reaches the next one.
    rows.push({ ...(known ? structuredClone(rec) : rec), state });
  }
  known?.done();
  return rows.sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen));
}

/** "4 min ago", "2 h ago". */
export function ago(iso, now = Date.now()) {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 1) return 'just now';
  if (m < 90) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

/**
 * The SessionStart line naming other non-stale sessions on the same repo as
 * `me` (same common git dir), or null. At most 3 named.
 */
export function siblingLine(stateDir, me, now = Date.now()) {
  if (!me?.gitDir) return null;
  const others = listPresence(stateDir, { now }).filter((r) => r.session !== me.session && r.gitDir && path.resolve(r.gitDir).toLowerCase() === path.resolve(me.gitDir).toLowerCase());
  if (!others.length) return null;
  const name = me.repo ?? path.basename(path.dirname(me.gitDir));
  const parts = others.slice(0, 3).map((r) => `${r.session.slice(0, 8)}${r.harness && r.harness !== 'claude-code' ? ` (${r.harness})` : ''} ${r.branch ?? 'detached'}${r.task ? ` (${r.task})` : ''}, ${r.state === 'idle' ? 'idle, ' : ''}${ago(r.lastSeen, now)}`);
  const more = others.length > 3 ? `, and ${others.length - 3} more (presence_list)` : '';
  return `Dodd: also on ${name} now: ${parts.join('; ')}${more}. Coordinate before touching the same branch; presence_list shows what each is doing.`;
}
