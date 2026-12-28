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
  /** Whether everything under the folder is watched now. False while a folder in it is shut, and for good after a failure. */
  complete(): boolean;
  close(): void;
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
  /** Folders that may not be read now. The folder around one tells when that changes. */
  const shut = new Set<string>();
  let closed = false, broken = false;
  const close = () => {
    closed = true;
    for (const watcher of known.values()) watcher?.close();
    known.clear();
    shut.clear();
  };
  const forget = (file: string) => {
    const watcher = known.get(file);
    known.delete(file);
    shut.delete(file);
    if (!watcher) return;
    watcher.close();
    for (const [inner, own] of known) {
      if (!inner.startsWith(file + path.sep)) continue;
      own?.close();
      known.delete(inner);
      shut.delete(inner);
    }
  };
  const tell = (type: string, file: string) => { if (!closed) onChange(type, path.relative(dir, file)); };

  /** Watches a folder with all that is in it, or the target of a link. `first`: nothing in it is news. */
  const add = (file: string, entry: { isDirectory(): boolean; isSymbolicLink(): boolean }, first: boolean) => {
    if (closed) return;
    known.set(file, null);
    const link = file !== dir && entry.isSymbolicLink();
    if (!link && !entry.isDirectory()) return;
    try {
      const watcher = fs.watch(file, { persistent: false }, (type, name) => (link ? tell("rename", file) : heard(type, file, name)));
      known.set(file, watcher);
      watcher.on("error", failed);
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
    // It came and went. A folder's own event comes under its own name, as if something in it had that name: the folder around it tells
    // the same, and only `dir` has none.
    if (!now && !known.has(file) && !(folder === dir && name === path.basename(dir))) return;
    const isFolder = now?.isDirectory() ?? false;
    if (type === "rename" || isFolder) {
      forget(file); // a watcher stays with the folder it began with, so the one that is here now gets a new one
      if (now) add(file, now, false);
    }
    tell(isFolder ? "rename" : type, file);
  }

  add(dir, { isDirectory: () => true, isSymbolicLink: () => false }, true);
  return { complete: () => !broken && !shut.size, close };
}
