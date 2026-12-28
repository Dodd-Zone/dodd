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

import { closeSync, fchmodSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname } from "node:path";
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
  write(file, data, encoding, mode, check);
}

/** Another program saved the file between Dodd's read and its write. Nothing was written. */
export class FileChangedError extends Error {
  constructor(file) {
    super(`${basename(file)} was changed by another program at this moment; nothing was saved. Try again`);
    this.name = "FileChangedError";
  }
}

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
 *  so the file is looked at once more right before the rename, and FileChangedError leaves what it saved. The rename itself can't
 *  ask, so a save in that very instant is still lost. */
export function replaceFile(file, before, data) {
  write(file, data, "utf8", undefined, () => {
    if (!stillHolds(file, before)) throw new FileChangedError(file);
  });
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

function write(file, data, encoding, mode, check) {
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
    renameRetrying(tmp, file, check);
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
