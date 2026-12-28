// One watcher for each folder that an event stream follows, for all streams together and for as long as the dashboard runs. So it
// also knows of a change that came before a stream was opened: a page is read first and opens its stream a moment later, and what
// changed in between stood nowhere (folder-events.ts says it, components/page/use-page-refresh.ts asks).

import fs from "node:fs";
import path from "node:path";
import { folderAt, watchFolder, type FolderWatcher } from "./watch-folder";

interface Heard {
  watcher: FolderWatcher;
  /** Which folder the watcher looks at: another one may stand there later. */
  folder: string;
  /** When the last change was heard; at first the newest time among the files. */
  last: number;
  /** That newest time is known. Looked up for the first one who asks. */
  ready?: Promise<void>;
  tell: Set<() => void>;
}

/** Older than this, and Windows only says that the file was read. */
const JUST_WRITTEN_MS = 5_000;
/** The clock of a file system runs up to a tick behind Date.now(). */
const CLOCK_LAG_MS = 20;

// The routes are bundles of their own, so the watchers hang on globalThis.
const KEY = Symbol.for("dodd.heard-changes");
const all = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map()) as Map<string, Heard>;

/** When a file or a folder changed last, not earlier than it did; 0 for none. A folder's moves when something in it comes or goes. */
export function timeOf(file: string): number {
  const st = fs.statSync(file, { throwIfNoEntry: false });
  return !st ? 0 : CLOCK_LAG_MS + (process.platform === "win32" ? st.mtimeMs : Math.max(st.mtimeMs, st.ctimeMs));
}

/** The newest time of a folder, the folders in it (something came or went) and the files that count. It gives way: a workspace can hold thousands. */
async function newest(dir: string, files: RegExp, root = dir): Promise<number> {
  const time = async (file: string) => {
    const st = await fs.promises.stat(file).catch(() => null);
    // New rights move only the change time, which Windows doesn't keep apart from reads.
    return !st ? 0 : process.platform === "win32" ? st.mtimeMs : Math.max(st.mtimeMs, st.ctimeMs);
  };
  let last = await time(dir);
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) last = Math.max(last, await newest(file, files, root));
    else if (files.test(path.relative(root, file))) last = Math.max(last, await time(file));
  }
  return last;
}

function start(dir: string, files: RegExp, tell: Set<() => void>): Heard {
  const folder = folderAt(dir); // before the watcher starts: a folder replaced in between is seen as another one
  const watcher = watchFolder(dir, (type, file) => {
    if (file && !files.test(file)) return;
    if (!onlyRead(type, file && path.join(dir, file))) heard.last = Date.now();
    for (const one of tell) one();
  });
  const heard: Heard = { watcher, folder, last: 0, tell };
  return heard;
}

function onlyRead(type: string, file: string | null): boolean {
  if (process.platform !== "win32" || type !== "change" || !file) return false;
  try {
    return Date.now() - fs.statSync(file).mtimeMs > JUST_WRITTEN_MS;
  } catch {
    return false;
  }
}

/** Calls `tell` at each change of a file in `dir` that counts, until `close`. `last`: when the last one was, also before this was asked. Throws where `dir` can't be watched. */
export function hearChanges(dir: string, files: RegExp, tell: () => void): { last(): Promise<number>; close(): void } {
  const key = `${files}\n${dir}`;
  let heard = all.get(key);
  if (!heard || !heard.watcher.complete() || heard.folder !== folderAt(dir)) {
    heard?.watcher.close();
    all.delete(key);
    heard = start(dir, files, heard?.tell ?? new Set());
    all.set(key, heard);
    for (const one of heard.tell) one(); // what the watcher before had not told yet is lost with it
  }
  const { tell: listeners } = heard;
  listeners.add(tell);
  return {
    last: async () => {
      const now = all.get(key);
      if (!now) return Date.now();
      await (now.ready ??= newest(dir, files).then((at) => { now.last = Math.max(now.last, Math.min(at + CLOCK_LAG_MS, Date.now())); }));
      return now.watcher.complete() ? now.last : Date.now();
    },
    close: () => void listeners.delete(tell),
  };
}

/** Before folders are removed that may be watched. */
export function closeHeardChanges(): void {
  for (const { watcher } of all.values()) watcher.close();
  all.clear();
}
