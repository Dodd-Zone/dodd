// Whether a module is the script node was started with. Compares real paths: the
// core is often reached through a junction or symlink (<org>/dodd-core ->
// versions/dodd-core@x.y.z), and node resolves import.meta.url to the real path
// while process.argv[1] keeps the path as typed. A plain path comparison then
// fails and the script exits silently without running.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function real(p) {
  let r;
  try {
    r = fs.realpathSync.native(p);
  } catch {
    r = path.resolve(p);
  }
  r = r.replace(/\\/g, "/");
  return process.platform === "win32" ? r.toLowerCase() : r;
}

/** isMainModule(import.meta.url): true when this module was run directly. */
export function isMainModule(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  return real(argv1) === real(fileURLToPath(metaUrl));
}
