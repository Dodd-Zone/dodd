// One write call may write only a part and report no error: a disk that is nearly full takes what still fits.
// A file written with a single call and renamed into place then replaces a whole one with its first half.
// Types: write-whole.d.mts.

import { writeSync } from "node:fs";

export function writeWhole(fd, data, encoding = "utf8", write = writeSync) {
  const bytes = typeof data === "string" ? Buffer.from(data, encoding) : data;
  // Without a length the loop would write nothing and the file would count as written.
  if (!(bytes instanceof Uint8Array)) throw new TypeError("Only text or bytes can be written to a file.");
  for (let at = 0; at < bytes.length;) {
    const n = write(fd, bytes, at, bytes.length - at);
    if (!(n > 0)) throw Object.assign(new Error("The file could not be written in full."), { code: "ENOSPC", syscall: "write" });
    at += n;
  }
}
