// What a harness hands a hook on standard input.

import fs from "node:fs";

/**
 * The whole standard input as text, or what came within 2 seconds. A regular file is read at once: a stream over one
 * can still be reading when the hook ends, and Node then stops with an error code after the answer.
 */
export function readStdin() {
  try {
    if (fs.fstatSync(0).isFile()) return Promise.resolve(fs.readFileSync(0, "utf8"));
  } catch {
    /* no such descriptor, or it can't be read like that: the stream decides */
  }
  return new Promise((resolve) => {
    let data = "";
    const done = () => resolve(data);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", done);
    process.stdin.on("error", done);
    // Never hang a session on a stdin that does not close.
    setTimeout(done, 2000).unref();
  }).finally(() => process.stdin.destroy());
}
