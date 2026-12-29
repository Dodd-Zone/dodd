import "server-only";

// GET /api/jobs/<name>/log: a run's whole log, a part at a time. The file is the one the run record names, never one
// the caller does. Keys and passwords are hidden here, where it is shown: the file stays as the job wrote it, for its
// owner only, because what a run cost is read from it later and a mask can't be taken back.

import fsp from "node:fs/promises";
import type { JobLogPart } from "@/lib/jobs-data-types";
import { maskSecrets } from "@/lib/mask-secrets.mjs";

export const LOG_PART = 1024 * 1024;
/** A byte that continues a UTF-8 character. */
const continues = (byte: number | undefined) => byte !== undefined && (byte & 0xc0) === 0x80;

/** So much on each side of a cut tells whether it runs through a secret, or between a name and its value. */
const NEAR = 4096;
const inKey = (byte: number) => /[\w+/=.~-]/.test(String.fromCharCode(byte));
/** Whether the two sides of a cut hide the same alone as together. */
function apart(bytes: Buffer, at: number): boolean {
  const before = bytes.toString("utf8", Math.max(0, at - NEAR), at);
  const after = bytes.toString("utf8", at, at + NEAR);
  return maskSecrets(before) + maskSecrets(after) === maskSecrets(before + after);
}

/** At most `max` bytes from `from`, up to a line's end; a line longer than that is cut between two characters.
 *  A cut that would part a secret is made before it. */
export async function readLogPart(file: string | null, from: number, max = LOG_PART): Promise<Omit<JobLogPart, "run" | "about" | "path">> {
  const none = (state: "gone" | "unreadable") => ({ from, next: null, size: 0, text: "", state });
  if (!file) return none("gone");
  let handle: fsp.FileHandle | undefined;
  try {
    handle = await fsp.open(file, "r");
    const stat = await handle.stat();
    if (!stat.isFile()) return none("unreadable");
    const { size } = stat;
    let start = Math.min(from, size);
    // Room on both sides of the part, which tells whether it begins or ends within a character or a secret.
    const lead = Math.min(NEAR, start);
    const buffer = Buffer.alloc(lead + Math.min(max + 3 + NEAR, size - start));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start - lead);
    let skip = 0;
    while (start > 0 && skip < 3 && continues(buffer[lead + skip])) skip++;
    const bytes = buffer.subarray(lead + skip, bytesRead);
    const inside = start > 0 && !apart(buffer.subarray(0, bytesRead), lead + skip);
    start += skip;
    let end = Math.min(bytes.length, max);
    if (start + end < size) {
      const line = bytes.lastIndexOf(10, end - 1);
      if (line >= 0) end = line + 1;
      else {
        let cut = end;
        while (cut > 0 && continues(bytes[cut])) cut--;
        if (cut > 0) end = cut;
      }
      if (!apart(bytes, end)) {
        for (let cut = end - 1; cut > Math.max(0, end - NEAR); cut--) {
          if (bytes[cut - 1]! < 0x80 && !inKey(bytes[cut - 1]!) && apart(bytes, cut)) { end = cut; break; }
        }
      }
    }
    const text = bytes.toString("utf8", 0, end);
    return { from: start, next: start + end < size ? start + end : null, size, text: maskSecrets(inside ? text.replace(/^[\w+/=.~-]+/, "•••") : text), state: "ok" };
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    return none(code === "ENOENT" || (code === "ENOTDIR" && process.platform !== "win32") ? "gone" : "unreadable");
  } finally {
    await handle?.close();
  }
}
