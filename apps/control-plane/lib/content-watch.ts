import "server-only";

// Keeping a whole-tree scan between requests without serving stale content.
//
// Walking content/ and stat-ing every file takes ~110 ms on Windows before a
// single document is parsed, and every page paid it (the header counts read
// the item scan). A recursive file watcher on each scanned root records when
// something last changed; a result computed after that is reused.
//
// "Changed" means a file was added, removed or renamed, or its modification
// time moved, or its rights did (its change time, which Windows doesn't keep
// apart from reads). On Windows the watcher also reports a file being READ (its
// last-access time), so a 'change' event counts only when the file's mtime is
// newer than what it reports: otherwise building the link index, which reads
// every document, would invalidate itself.
//
// Three things keep it honest:
//  - the dashboard's own writes call bumpContentGeneration() (through
//    invalidateLinkCache), so a save-then-refresh never races the watcher;
//  - MAX_AGE_MS bounds staleness if a watcher misses an event;
//  - where a watcher cannot be started, or a folder under it is shut, nothing is reused at all.

import fs from "node:fs";
import path from "node:path";
import { makeLogger } from "./logger";
import { watchFolder, type FolderWatcher } from "./watch-folder";

const log = makeLogger("content-watch");
const MAX_AGE_MS = 30_000;
/** A file system dates a write by a clock that runs up to a tick behind Date.now(): a file written just after a scan began can look older than it. */
const CLOCK_LAG_MS = 20;

type WatchGlobal = typeof globalThis & {
  __doddContentWatch?: { lastChangeAt: number; everywhereAt: number; changedAt: Map<string, number>; roots: Map<string, FolderWatcher | null>; folders: Map<string, string> };
};

function state() {
  const g = globalThis as WatchGlobal;
  // `changedAt`: by root, the last change in it that any watcher saw; `everywhereAt`: the last one that may be in any of them; `folders`: which folder its watcher looks at.
  g.__doddContentWatch ??= { lastChangeAt: Date.now(), everywhereAt: Date.now(), changedAt: new Map(), roots: new Map(), folders: new Map() };
  return g.__doddContentWatch;
}

/** Something changed now: every reused result is recomputed on its next read. */
export function bumpContentGeneration(): void {
  const s = state();
  s.lastChangeAt = s.everywhereAt = Date.now();
}

/** `file` changed at `at`: that is a change in each root that holds it or lies in it, whichever root's watcher told of it. */
function changed(file: string, at: number): void {
  const s = state(), within = (inner: string, outer: string) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
  s.lastChangeAt = Math.max(s.lastChangeAt, at);
  for (const root of s.roots.keys()) if (within(file, root) || within(root, file)) s.changedAt.set(root, Math.max(s.changedAt.get(root) ?? 0, at));
}

/** A number that moves when something under a watched root changes. */
export function lastContentChange(): number {
  return state().lastChangeAt;
}

/** Close every active watcher and clear memoized scans (used before tearing down watched roots). */
export function closeContentWatchers(): void {
  const s = state();
  for (const w of s.roots.values()) {
    try { w?.close(); } catch { /* already closed */ }
  }
  s.roots.clear();
  memo.clear();
  s.lastChangeAt = s.everywhereAt = Date.now();
}

function onEvent(root: string, type: string, filename: string | null) {
  const s = state();
  if (!fs.existsSync(root)) {
    const w = s.roots.get(root);
    try { w?.close(); } catch { /* already closed */ }
    s.roots.delete(root);
    s.lastChangeAt = s.everywhereAt = Date.now();
    return;
  }
  const file = filename ? path.join(root, filename) : root;
  if (type === "rename" || !filename) {
    changed(file, Date.now());
    return;
  }
  try {
    const st = fs.statSync(file);
    // A read only moves the access time; a write moves the mtime, new rights only the ctime.
    const at = process.platform === "win32" ? st.mtimeMs : Math.max(st.mtimeMs, st.ctimeMs);
    if (st.isFile()) changed(file, at + CLOCK_LAG_MS);
  } catch {
    changed(file, Date.now()); // gone: a delete reported as a change
  }
}

/** Which folder stands at `root` now, behind a link too; "" when there is none or it can't be asked. */
function folderAt(root: string): string {
  try {
    const st = fs.statSync(root, { bigint: true });
    return `${st.dev}:${st.ino}:${st.birthtimeNs}`; // ext4 gives the number of a deleted folder to the next one
  } catch {
    return "";
  }
}

/** Start watching `roots` (once each). False when any root could not be watched. */
function watching(roots: string[]): boolean {
  const s = state();
  let ok = true;
  for (const root of roots) {
    const old = s.roots.get(root), folder = old ? folderAt(root) : "";
    if (old && folder && folder !== s.folders.get(root)) {
      // Another folder stands here now, and the watcher still looks at the one before: a new one starts below, and what was kept is read again.
      try { old.close(); } catch { /* already closed */ }
      changed(root, Date.now());
      s.roots.delete(root);
    }
    if (!s.roots.has(root)) {
      if (!fs.existsSync(root)) {
        // Nothing there yet (and nothing for a scan to find); checked again
        // on the next call, so a folder created later starts being watched.
        ok = false;
        continue;
      }
      let w: FolderWatcher | null = null;
      s.folders.set(root, folderAt(root)); // before the watcher starts: a folder replaced in between is seen as another one
      try {
        w = watchFolder(root, (type, filename) => onEvent(root, type, filename),
          (e) => log.warn("not everything can be watched; scans of this root are not reused until it can", { root, error: e.message }));
      } catch (e) {
        log.warn("cannot watch; scans of this root are not reused", { root, error: (e as Error).message });
      }
      s.roots.set(root, w);
      // Nobody watched it until now, so what was kept before says nothing about it.
      s.changedAt.set(root, Date.now());
    }
    if (!s.roots.get(root)?.complete()) ok = false;
  }
  return ok;
}

const memo = new Map<string, { startedAt: number; value: unknown }>();

/** `compute()`, reused while nothing under `roots` changed since it started
 *  (and for at most 30 s). `since`: when it uses something that was read earlier, the time of that read. Arrays come back as a fresh copy so a caller
 *  sorting or filtering in place cannot change what the next request sees.
 *  A change under any watched folder counts, as some results also come from files beside their roots. */
export function reuseWhileUnchanged<T>(key: string, roots: string[], compute: () => T, keep: (value: T) => boolean = () => true, since = Infinity): T {
  const fresh = (v: T) => (Array.isArray(v) ? ([...v] as T) : v);
  return reuse(key, roots, compute, keep, since, () => state().lastChangeAt, fresh);
}

/** The same for a result that comes from the files under `roots` and from nothing else: a change in another folder says nothing about it.
 *  An agent writes tasks, records and logs all day, and each of them would have every document of the workspace looked at again. The value
 *  itself comes back each time, so nobody may change it. */
export const reuseWhileRootsUnchanged = <T>(key: string, roots: string[], compute: () => T, keep: (value: T) => boolean = () => true): T =>
  reuse(key, roots, compute, keep, Infinity, () => { const s = state(); return Math.max(s.everywhereAt, ...roots.map((root) => s.changedAt.get(root) ?? 0)); });

function reuse<T>(key: string, roots: string[], compute: () => T, keep: (value: T) => boolean, since: number, lastChange: () => number, fresh = (v: T) => v): T {
  if (!watching(roots)) return compute();
  const hit = memo.get(key);
  const now = Date.now();
  if (hit && lastChange() < hit.startedAt && now - hit.startedAt < MAX_AGE_MS) return fresh(hit.value as T);
  // A change while computing has an mtime after startedAt, so the next call
  // computes again.
  const startedAt = Math.min(now, since);
  const value = compute();
  if (keep(value)) memo.set(key, { startedAt, value });
  else memo.delete(key);
  return fresh(value);
}
