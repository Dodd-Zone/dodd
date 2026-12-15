// Detach a checkout's native binaries from pnpm's content store before a repair.
//
// pnpm hard-links package files from its store into every checkout, so one
// better_sqlite3.node can be the same file in dozens of worktrees, including the
// one a running dashboard has loaded. prebuild-install extracts by truncating and
// rewriting the existing path, which writes through the link: on Windows it fails
// with EBUSY when another process has the file loaded, and on Linux and macOS it
// silently replaces the binary for every checkout, even those on another Node ABI.
//
// detachSharedFiles moves each multiply-linked file in a directory aside, so the
// installer creates a new file that only this checkout uses. The store copy and
// the other checkouts are not touched.

import fs from "node:fs";
import path from "node:path";

const ASIDE = ".shared-";

function asideOf(file) {
  return `${file}${ASIDE}${process.pid}-${Date.now()}`;
}

/** Remove leftovers from earlier runs; on Windows one may still be loaded elsewhere. */
function sweep(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (!name.includes(ASIDE)) continue;
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch {
      // still in use by another process; a later run removes it
    }
  }
}

/**
 * Move every hard-linked (nlink > 1) regular file in `dir` aside.
 * Returns the moved files, with restore() to put back any that were not
 * recreated (the repair failed) and done() to drop the aside copies.
 */
export function detachSharedFiles(dir) {
  const moved = [];
  const failed = [];
  if (!fs.existsSync(dir)) return { moved, failed, restore() {}, done() {} };
  sweep(dir);
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    let st;
    try {
      st = fs.lstatSync(file);
    } catch {
      continue;
    }
    if (!st.isFile() || st.nlink < 2) continue;
    const aside = asideOf(file);
    try {
      fs.renameSync(file, aside);
      moved.push({ file, aside });
    } catch (e) {
      failed.push({ file, error: e.code ?? e.message });
    }
  }
  return {
    moved,
    failed,
    restore() {
      for (const m of moved) {
        if (fs.existsSync(m.file)) continue;
        try {
          fs.renameSync(m.aside, m.file);
        } catch {
          // leave the aside copy; nothing was written through it
        }
      }
      this.done();
    },
    done() {
      for (const m of moved) {
        if (!fs.existsSync(m.aside)) continue;
        try {
          fs.unlinkSync(m.aside);
        } catch {
          // Windows: loaded by another process; swept on a later run
        }
      }
    },
  };
}
