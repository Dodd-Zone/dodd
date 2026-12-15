import fs from "node:fs";

const HEAD_BYTES = 4096;
const MAX_ENTRIES = 20_000;

/** Bound directory enumeration and actual bytes read, including rejected candidates. */
export function discoveryBudget(maxFiles: number, maxBytes: number, maxEntries = MAX_ENTRIES) {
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
      if (!fs.lstatSync(file).isFile()) return;
      const handle = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
      try {
        const stat = fs.fstatSync(handle);
        if (!stat.isFile()) return;
        const length = Math.min(HEAD_BYTES, stat.size);
        if (bytes + length > maxBytes) { stop(); return; }
        const buf = Buffer.alloc(length);
        const used = fs.readSync(handle, buf, 0, length, 0);
        bytes += used;
        return buf.subarray(0, used).toString("utf8");
      } finally { fs.closeSync(handle); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") truncate();
    }
  }

  return { children, heading, truncate, get exhausted() { return exhausted; }, get truncated() { return truncated; } };
}
