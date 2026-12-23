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
//  - where a watcher cannot be started, nothing is reused at all.

import fs from "node:fs";
import path from "node:path";
import { makeLogger } from "./logger";

const log = makeLogger("content-watch");
const MAX_AGE_MS = 30_000;

type WatchGlobal = typeof globalThis & {
  __doddContentWatch?: { lastChangeAt: number; roots: Map<string, fs.FSWatcher | null> };
};

function state() {
  const g = globalThis as WatchGlobal;
  g.__doddContentWatch ??= { lastChangeAt: Date.now(), roots: new Map() };
  return g.__doddContentWatch;
}

/** Something changed now: every reused result is recomputed on its next read. */
export function bumpContentGeneration(): void {
  state().lastChangeAt = Date.now();
}

/** Close every active watcher and clear memoized scans (used before tearing down watched roots). */
export function closeContentWatchers(): void {
  const s = state();
  for (const w of s.roots.values()) {
    try { w?.close(); } catch { /* already closed */ }
  }
  s.roots.clear();
  memo.clear();
  s.lastChangeAt = Date.now();
}

function onEvent(root: string, type: string, filename: string | Buffer | null) {
  const s = state();
  if (!fs.existsSync(root)) {
    const w = s.roots.get(root);
    try { w?.close(); } catch { /* already closed */ }
    s.roots.delete(root);
    s.lastChangeAt = Date.now();
    return;
  }
  if (type === "rename" || !filename) {
    s.lastChangeAt = Date.now();
    return;
  }
  try {
    const st = fs.statSync(path.join(root, String(filename)));
    // A read only moves the access time; a write moves the mtime, new rights only the ctime.
    const at = process.platform === "win32" ? st.mtimeMs : Math.max(st.mtimeMs, st.ctimeMs);
    if (st.isFile() && at > s.lastChangeAt) s.lastChangeAt = at;
  } catch {
    s.lastChangeAt = Date.now(); // gone: a delete reported as a change
  }
}

/** Start watching `roots` (once each). False when any root could not be watched. */
function watching(roots: string[]): boolean {
  const s = state();
  let ok = true;
  for (const root of roots) {
    if (!s.roots.has(root)) {
      if (!fs.existsSync(root)) {
        // Nothing there yet (and nothing for a scan to find); checked again
        // on the next call, so a folder created later starts being watched.
        ok = false;
        continue;
      }
      let w: fs.FSWatcher | null = null;
      try {
        w = fs.watch(root, { recursive: true, persistent: false }, (type, filename) => onEvent(root, type, filename));
        w.on("error", (e) => {
          log.warn("watcher failed; scans are no longer reused", { root, error: (e as Error).message });
          s.roots.set(root, null);
        });
      } catch (e) {
        log.warn("cannot watch; scans of this root are not reused", { root, error: (e as Error).message });
      }
      s.roots.set(root, w);
    }
    if (!s.roots.get(root)) ok = false;
  }
  return ok;
}

/** What stands in the roots, and when each changed. The watcher says nothing of a folder's new rights, or of one that took another's
 *  place. null: a root that can't be read. */
function topOf(roots: string[]): string | null {
  const at = (file: string) => {
    const st = fs.statSync(file, { throwIfNoEntry: false });
    return st && `${file}:${st.ino}:${st.mtimeMs}:${process.platform === "win32" ? "" : st.ctimeMs}`;
  };
  try {
    return roots.flatMap((root) => [at(root), ...fs.readdirSync(root).map((name) => at(path.join(root, name)))]).join("\n");
  } catch {
    return null;
  }
}

const memo = new Map<string, { startedAt: number; top: string | null; value: unknown }>();

/** `compute()`, reused while nothing under `roots` changed since it started
 *  (and for at most 30 s). Arrays come back as a fresh copy so a caller
 *  sorting or filtering in place cannot change what the next request sees. */
export function reuseWhileUnchanged<T>(key: string, roots: string[], compute: () => T): T {
  const fresh = (v: T) => (Array.isArray(v) ? ([...v] as T) : v);
  if (!watching(roots)) return compute();
  const hit = memo.get(key);
  const now = Date.now();
  const top = topOf(roots);
  if (hit && top !== null && top === hit.top && state().lastChangeAt < hit.startedAt && now - hit.startedAt < MAX_AGE_MS) return fresh(hit.value as T);
  // A change while computing has an mtime after startedAt, so the next call
  // computes again.
  const startedAt = now;
  const value = compute();
  memo.set(key, { startedAt, top, value });
  return fresh(value);
}
