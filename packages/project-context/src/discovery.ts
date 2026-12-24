import fs from "node:fs";

const HEAD_BYTES = 4096;
export const MAX_ENTRIES = 20_000;

/** File heads a caller keeps from one discovery to the next; a file that shows no change since isn't read again. */
export type Heads = Map<string, { stamp: string; used: number; text: string }>;

/** Bound directory enumeration and actual bytes read, including rejected candidates. */
export function discoveryBudget(maxFiles: number, maxBytes: number, maxEntries = MAX_ENTRIES, heads?: Heads) {
  let entries = 0, files = 0, bytes = 0;
  let exhausted = false, truncated = false;
  function truncate() { truncated = true; }
  function stop() { exhausted = true; truncate(); }

  function children(dir: string): fs.Dirent[] {
    const found: fs.Dirent[] = [];
    if (exhausted || entries > maxEntries) return found;
    try {
      if (!fs.lstatSync(dir).isDirectory()) return found;
      const handle = fs.opendirSync(dir);
      try {
        for (let entry = handle.readSync(); entry; entry = handle.readSync()) {
          if (++entries > maxEntries) { truncate(); break; }
          found.push(entry);
        }
      } finally { handle.closeSync(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") truncate();
    }
    return found.sort((a, b) => a.name.localeCompare(b.name));
  }

  function heading(file: string): string | undefined {
    if (files >= maxFiles) { stop(); return; }
    files++;
    try {
      const at = fs.lstatSync(file);
      if (!at.isFile()) return;
      // The change date and the file number too: a file that was taken from the reader, or replaced, may keep its date and size.
      const stamp = `${at.mtimeMs}:${at.ctimeMs}:${at.ino}:${at.size}`, kept = heads?.get(file);
      if (kept?.stamp === stamp) {
        if (bytes + kept.used > maxBytes) { stop(); return; }
        bytes += kept.used;
        return kept.text;
      }
      const handle = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
      try {
        const stat = fs.fstatSync(handle);
        if (!stat.isFile()) return;
        const length = Math.min(HEAD_BYTES, stat.size);
        if (bytes + length > maxBytes) { stop(); return; }
        const buf = Buffer.alloc(length);
        const used = fs.readSync(handle, buf, 0, length, 0);
        bytes += used;
        const text = buf.subarray(0, used).toString("utf8");
        heads?.set(file, { stamp, used, text });
        return text;
      } finally { fs.closeSync(handle); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") truncate();
    }
  }

  return { children, heading, truncate, get exhausted() { return exhausted; }, get truncated() { return truncated; } };
}
