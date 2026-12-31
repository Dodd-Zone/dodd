// Watching a folder with everything under it: the one place that does (content-watch.ts, folder-events.ts, data/names.ts).
//
// On Linux Node builds a recursive watcher out of one watcher for each folder, and asks for a file again when it hears of
// it (lib/internal/fs/recursive_watch.js). Where that look fails with anything but "not there", such as a folder that is
// shut or that became a file, it throws from an event of its own: no caller can catch that, a bare process ends, and the
// dashboard loses the event. It also keeps the dead watcher of a folder that was removed and made again, and hears nothing
// of the new one. So on Linux the folders are watched here. Windows and macOS watch a whole tree themselves.

import fs from "node:fs";
import path from "node:path";

export interface FolderWatcher {
  /** Whether everything under the folder is watched now. False while a folder in it is shut or changes may have been lost, and for good
   *  after a failure. */
  complete(): boolean;
  close(): void;
}

/** Which folder stands at `root` now: a watcher stays with the one it began with, behind a link too; "" when there is none or it can't be asked. */
export function folderAt(root: string): string {
  try {
    const st = fs.statSync(root, { bigint: true });
    return `${st.dev}:${st.ino}:${st.birthtimeNs}`; // ext4 gives the number of a deleted folder to the next one
  } catch {
    return "";
  }
}

// Linux keeps a number of changes for a process that is busy, for all its watchers together. It drops the rest, and neither
// it nor Node says so: a new folder among them would stay unwatched. So the changes that are heard in one go are counted, each
// one once however many watchers tell of it, and when they are half of that number, every tree is watched anew. The startup
// code and the pages are separate bundles with one queue, so the count hangs on globalThis.
interface Queue { heard: number; type: string; folder: string; name: unknown; by: Set<unknown>; old: fs.FSWatcher[]; trees: Set<() => void> }
const KEY = Symbol.for("dodd.watch-queue");
const queue = ((globalThis as Record<symbol, unknown>)[KEY] ??= { heard: 0, type: "", folder: "", name: null, by: new Set(), old: [], trees: new Set() }) as Queue;
let most = 0;
function full(): boolean {
  if (!most) {
    try { most = Number(fs.readFileSync("/proc/sys/fs/inotify/max_queued_events", "utf8")); } catch { /* the usual number */ }
    most ||= 16_384;
  }
  return queue.heard >= most / 2;
}
function count(watcher: unknown, type: string, folder: string, name: unknown): void {
  // All watchers of a folder tell of one change before the next change: the same one again is the next.
  if (queue.heard && type === queue.type && folder === queue.folder && name === queue.name && !queue.by.has(watcher)) {
    queue.by.add(watcher);
    return;
  }
  Object.assign(queue, { type, folder, name });
  queue.by.clear();
  queue.by.add(watcher);
  queue.heard += 1;
  if (queue.heard > 1) return;
  setImmediate(() => { // everything that waited is heard now
    const lost = full();
    queue.heard = 0;
    queue.by.clear();
    if (lost) for (const again of [...queue.trees]) again();
    for (const old of queue.old.splice(0)) old.close();
  });
}

/** `onChange` gets what fs.watch gives: "rename" for what came, went or was replaced (a folder with new rights too), "change" for a file
 *  that was written, and the path below `dir`. `onProblem`: something can't be watched. Throws where `dir` itself can't be watched. */
export function watchFolder(dir: string, onChange: (type: string, file: string | null) => void, onProblem: (err: Error) => void = () => {}): FolderWatcher {
  if (process.platform !== "linux") {
    let failed = false;
    const all = fs.watch(dir, { recursive: true, persistent: false }, (type, file) => onChange(type, file === null ? null : String(file)));
    all.on("error", (err) => { failed = true; onProblem(err); });
    return { complete: () => !failed, close: () => all.close() };
  }

  /** Every path that was seen, with the watcher of a folder or a link. */
  const known = new Map<string, fs.FSWatcher | null>();
  /** By folder, the paths in it: a folder that is gone takes only its own with it, not a walk through all there are. */
  const inside = new Map<string, Set<string>>();
  /** Folders that may not be read now. The folder around one tells when that changes. */
  const shut = new Set<string>();
  let closed = false, broken = false;
  const close = () => {
    closed = true;
    queue.trees.delete(again);
    for (const watcher of known.values()) watcher?.close();
    known.clear();
    inside.clear();
    shut.clear();
  };
  const forget = (file: string) => {
    const watcher = known.get(file);
    if (watcher) queue.old.push(watcher); // closed when all that waits is heard: what is still told of it has to be counted
    known.delete(file);
    shut.delete(file);
    inside.get(path.dirname(file))?.delete(file);
    const inner = inside.get(file);
    inside.delete(file);
    if (inner) for (const one of inner) forget(one);
  };
  const tell = (type: string, file: string) => { if (!closed) onChange(type, path.relative(dir, file)); };

  /** Watches a folder with all that is in it, or the target of a link. `first`: nothing in it is news. */
  const add = (file: string, entry: { isDirectory(): boolean; isSymbolicLink(): boolean }, first: boolean) => {
    if (closed) return;
    known.set(file, null);
    if (file !== dir) {
      const around = path.dirname(file), beside = inside.get(around);
      if (beside) beside.add(file);
      else inside.set(around, new Set([file]));
    }
    const link = file !== dir && entry.isSymbolicLink();
    if (!link && !entry.isDirectory()) return;
    try {
      const watcher = fs.watch(file, { persistent: false }, (type, name) => {
        count(watcher, type, file, name);
        if (known.get(file) !== watcher) return;
        if (link) tell("rename", file);
        else heard(type, file, name);
      });
      known.set(file, watcher);
      watcher.on("error", (err) => { if (known.get(file) === watcher) failed(err); });
      if (link) return;
      // Watched before it is listed: what comes in between is in the list or told of.
      for (const inner of fs.readdirSync(file, { withFileTypes: true })) {
        add(path.join(file, inner.name), inner, first);
        if (!first) tell("rename", path.join(file, inner.name));
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (file === dir && !known.get(dir)) throw err;
      if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP") return; // gone again, or a link to nowhere
      if (code !== "EACCES" && code !== "EPERM") return failed(err as Error);
      shut.add(file);
      onProblem(err as Error);
    }
  };

  /** Such as no more watchers on this PC: half a tree is not worth keeping them. */
  function failed(err: Error) {
    if (closed) return;
    broken = true;
    close();
    onProblem(err);
  }

  /** Changes may have been lost: every folder is watched anew, and whoever listens hears that something changed, not what. */
  function again() {
    if (closed) return;
    forget(dir);
    try {
      add(dir, { isDirectory: () => true, isSymbolicLink: () => false }, true);
    } catch (err) {
      return failed(err as Error);
    }
    if (!closed) onChange("rename", null);
  }

  function heard(type: string, folder: string, name: string | Buffer | null) {
    if (closed) return;
    const file = name === null ? folder : path.join(folder, String(name));
    let now: fs.Stats | undefined;
    try {
      now = fs.lstatSync(file, { throwIfNoEntry: false });
    } catch {
      // Its folder is shut, or is no folder any more. The folder around that one tells the rest.
      return tell(type, file);
    }
    // Told also when it came and went before this was heard: a page may have read it in between, and keeps what it read.
    const isFolder = now?.isDirectory() ?? false;
    if (type === "rename" || isFolder) {
      forget(file); // a watcher stays with the folder it began with, so the one that is here now gets a new one
      try {
        if (now) add(file, now, false);
      } catch (err) {
        return failed(err as Error); // the watched folder itself
      }
    }
    tell(isFolder ? "rename" : type, file);
  }

  add(dir, { isDirectory: () => true, isSymbolicLink: () => false }, true);
  if (!closed) queue.trees.add(again);
  return { complete: () => !broken && !shut.size && !full(), close };
}
