// Durable file writes: nothing the user created or changed may be lost or
// half-written if the process dies.
//
// writeFileSync on an existing file truncates it first and then writes, so a
// crash (or a killed dashboard) in between leaves an empty or partial file:
// a mission README without its body, a dodd.config.yaml that no longer
// parses (which switches every Claude job off). Writing to a temp file in the
// same folder, flushing it to disk, and renaming it over the target means a
// reader only ever sees the old file or the complete new one.
//
// Synchronous on purpose: callers write before they respond, so a success
// reply always means the change is on disk.
//
// Plain .mjs, so the plugin hooks import it with no build step (@dodd/lessons).
// Types: fs-atomic.d.mts.

import { accessSync, closeSync, constants, fchmodSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { writeWhole } from "./write-whole.mjs";

/** Windows refuses a rename onto a file another process holds open (an editor,
 *  antivirus, the search indexer) with EPERM/EBUSY/EACCES for a moment. */
const RETRYABLE = new Set(["EPERM", "EBUSY", "EACCES"]);
const RETRIES = 8;

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** `check` runs right before each try of the rename; when it throws, nothing is written. */
export function writeFileAtomic(file, data, encoding = "utf8", mode, check) {
  write(file, data, encoding, mode, (tmp) => renameRetrying(tmp, file, check));
}

/** Another program saved the file between Dodd's read and its write. Nothing was written. */
export class FileChangedError extends Error {
  constructor(file) {
    super(`${basename(file)} was changed by another program at this moment; nothing was saved. Try again`);
    this.name = "FileChangedError";
  }
}

/** Another program saved the file too late, and its text couldn't be put back: the message names the file that has it. */
export class SavedBesideError extends Error {}

/** Whether the file still holds exactly the text `before` (readToWrite). One that is gone doesn't. */
export function stillHolds(file, before) {
  try {
    return readFileSync(file).equals(Buffer.from(before));
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}

/** writeFileAtomic for a new text made from the old one: `before` is what readToWrite gave. An editor doesn't know Dodd's locks,
 *  so what it saves meanwhile stays, and this is a FileChangedError. The rename itself can't ask: a file that another program
 *  puts in this one's place, or deletes, between the last statSync and the rename is still written over. So is what a program
 *  writes that had opened the file before the rename and changes it only after the look behind it. */
export function replaceFile(file, before, data) {
  sweep(file);
  write(file, data, "utf8", undefined, (tmp) => whenFree(() => swap(tmp, file, before, data)));
}

/** The old file keeps a second name until the new one is in place: a save into it that came too late for the look before
 *  the rename is seen by the one after it, and the very same file goes back, so an editor that is still writing goes on in it. */
function swap(tmp, file, before, data) {
  const old = `${tmp.slice(0, -".tmp".length)}.old.tmp`;
  let linked = true;
  try {
    accessSync(file, constants.W_OK); // where Windows removes a name of a read-only file, the file can lose that mark
    linkSync(file, old);
  } catch (e) {
    // It is there already: the try before couldn't remove it, because another program holds the file.
    linked = e.code === "EEXIST"; // else no such file, or a file system without links: then only the look before the rename
  }
  try {
    // Another file under this name: on some network drives two names of one file have two numbers, so its text decides.
    if (!stillHolds(linked ? old : file, before) || (linked && !sameFile(old, file) && !stillHolds(file, before))) throw new FileChangedError(file);
    renameSync(tmp, file);
    if (!linked || !savedTooLate(old, before)) return;
    try {
      // The way back is the same swap: what somebody has saved there by now is newer and stays.
      whenFree(() => swap(old, file, data, readFileSync(old)));
    } catch (cause) {
      // The text went back and yet another save came too late: its error says where that one is.
      if (cause instanceof FileChangedError || cause instanceof SavedBesideError) throw cause;
      linked = false; // it stays, under its second name
      try {
        utimesSync(old, new Date(), new Date()); // for `sweep`: the other program may have given it an old date (cp -p, rsync)
      } catch { /* then its own date decides */ }
      throw new SavedBesideError(`${basename(file)} was changed by another program at this moment; what it saved is in ${basename(old)}`, { cause });
    }
    throw new FileChangedError(file);
  } finally {
    if (linked) drop(old);
  }
}

/** The new text is in place by now, so a file that can't be read is no reason to do the save again. */
function savedTooLate(old, before) {
  try {
    let late = false;
    whenFree(() => { late = !readFileSync(old).equals(Buffer.from(before)); });
    return late;
  } catch {
    return false;
  }
}

function sameFile(a, b) {
  const [x, y] = [a, b].map((f) => statSync(f, { bigint: true, throwIfNoEntry: false }));
  return Boolean(x && y) && x.ino === y.ino && x.dev === y.dev;
}

/** One that can't go now is left for `sweep`. */
function drop(file) {
  try {
    rmSync(file, { force: true });
  } catch { /* held by another program */ }
}

/** What a crash in the middle of an earlier save left beside the file goes after a day. The time is the one in the name: a second
 *  name has the old file's dates. One with a later date may hold what another program saved, and stays unless its text has another name, too. */
function sweep(file) {
  try {
    const own = `${basename(file)}.`;
    for (const name of readdirSync(dirname(file))) {
      const at = name.startsWith(own) && /^\d+\.(\d{13})((?:\.old)*)\.tmp$/.exec(name.slice(own.length));
      if (!at || Date.now() - Number(at[1]) <= 86_400_000) continue;
      const left = join(dirname(file), name);
      const { mtimeMs, nlink } = statSync(left);
      if (!at[2] || nlink > 1 || mtimeMs < Number(at[1]) - 2000) drop(left); // a drive's clock can be behind, or count whole seconds
    }
  } catch { /* the save itself says what is wrong with the folder */ }
}

/** Does a read-change-write again, from the read on, when another program saved in between. No new try after a second:
 *  others wait for the same lock. */
export function againWhenChanged(run, tries = 5) {
  const until = Date.now() + 1000;
  for (let n = 1; ; n++) {
    try {
      return run();
    } catch (e) {
      if (!(e instanceof FileChangedError) || n >= tries || Date.now() > until) throw e;
      sleepMs(25 * n); // an editor that empties the file and then fills it gets the time to
    }
  }
}

/** `place` puts the finished temp file where it belongs. */
function write(file, data, encoding, mode, place) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const fd = openSync(tmp, "wx", mode ?? 0o666);
  let whole = false;
  try {
    if (mode !== undefined) fchmodSync(fd, mode & 0o777);
    writeWhole(fd, data, encoding);
    fsyncSync(fd); // on disk before the rename makes it visible
    whole = true;
  } finally {
    closeSync(fd);
    if (!whole) rmSync(tmp, { force: true });
  }
  try {
    place(tmp);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** A rename that waits for a file another process holds for a moment. `check` runs before each try. */
export function renameRetrying(from, to, check) {
  whenFree(() => {
    check?.();
    renameSync(from, to);
  });
}

/** The same for a file that is to go. One that is gone already is fine. */
export function removeRetrying(file) {
  whenFree(() => rmSync(file, { force: true }));
}

function whenFree(step) {
  for (let attempt = 0; ; attempt++) {
    try {
      step();
      return;
    } catch (e) {
      if (!RETRYABLE.has(e.code ?? "") || attempt >= RETRIES) throw e;
      sleepMs(25 * (attempt + 1));
    }
  }
}
