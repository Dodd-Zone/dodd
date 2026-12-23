// The first receipt of a proposal decides it: "intent" when an apply starts, "declined" when the owner declines it.
// Both are created only while there is none, so of an apply and a decline at the same moment one wins and the other
// finds its receipt. A reader sees no receipt or the whole one.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { writeWhole } from "@dodd/core-lib/write-whole";

/** Create `file` with `text` only if it doesn't exist: false when it was there. */
export function createReceipt(file: string, text: string): boolean {
  const tmp = `${file}.${randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try { writeWhole(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.linkSync(tmp, file); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; }
    // No hard links on this file system. A crash during the copy leaves a receipt that can't be read: the proposal is
    // then unavailable, and never applied.
    try { fs.copyFileSync(tmp, file, fs.constants.COPYFILE_EXCL); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
  } finally {
    // The answer stands whatever happens here: a scanner may hold the file open, and nothing reads one that stays.
    try { fs.rmSync(tmp, { force: true }); } catch { /* it stays */ }
  }
}
