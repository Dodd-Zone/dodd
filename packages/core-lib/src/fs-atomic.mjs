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

import { closeSync, fchmodSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { writeWhole } from "./write-whole.mjs";

/** Windows refuses a rename onto a file another process holds open (an editor,
 *  antivirus, the search indexer) with EPERM/EBUSY/EACCES for a moment. */
const RETRYABLE = new Set(["EPERM", "EBUSY", "EACCES"]);
const RETRIES = 8;

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function writeFileAtomic(file, data, encoding = "utf8", mode) {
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
    renameRetrying(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** A rename that waits for a file another process holds for a moment. */
export function renameRetrying(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      if (!RETRYABLE.has(e.code ?? "") || attempt >= RETRIES) throw e;
      sleepMs(25 * (attempt + 1));
    }
  }
}
