import "server-only";

// GET /api/jobs/<name>/log: a run's whole log, a part at a time. The file is the one the run record names, never one
// the caller does.

import fsp from "node:fs/promises";
import type { JobLogPart } from "@/lib/jobs-data-types";

export const LOG_PART = 1024 * 1024;
/** A byte that continues a UTF-8 character. */
const continues = (byte: number | undefined) => byte !== undefined && (byte & 0xc0) === 0x80;

/** At most `max` bytes from `from`, up to a line's end; a line longer than that is cut between two characters. */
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
    // Room for one byte past the part, which tells whether it ends within a character.
    const buffer = Buffer.alloc(Math.min(max + 1 + 3, size - start));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    let skip = 0;
    while (start > 0 && skip < 3 && continues(buffer[skip])) skip++;
    const bytes = buffer.subarray(skip, bytesRead);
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
    }
    return { from: start, next: start + end < size ? start + end : null, size, text: bytes.toString("utf8", 0, end), state: "ok" };
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    return none(code === "ENOENT" || (code === "ENOTDIR" && process.platform !== "win32") ? "gone" : "unreadable");
  } finally {
    await handle?.close();
  }
}
