import "server-only";

// A page that a pack writes itself: one file with HTML in the cache, replaced as a whole by the pack's own job.
// Pinned by scripts/pack-snapshot.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { CACHE_ROOT } from "../config";
import { realPathInside } from "../fs-utils";

export interface PackSnapshot {
  html: string;
  /** When the pack wrote it. */
  at: string;
}
const MOST = 1024 * 1024;
const plainName = (name: string) => name !== "" && name !== "." && name !== ".." && path.basename(name) === name;

/** The page as the pack wrote it last; null when it has not written one yet. Throws, with a sentence and no path, when there is one that can't be used. */
export function readPackSnapshot(module: string, page: string): PackSnapshot | null {
  if (!plainName(module) || !plainName(page)) throw new Error("Its name can't be the name of a file.");
  const file = path.join(CACHE_ROOT, "pack-pages", module, `${page}.json`);
  let text: string;
  let at: string;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || !realPathInside(file, [CACHE_ROOT])) throw new Error("It is not a file in the dashboard's cache.");
    if (stat.size > MOST) throw new Error("It is larger than 1 MiB.");
    at = stat.mtime.toISOString();
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === "ENOENT") {
      if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Error("It leads to a file that isn't there.", { cause: err });
      return null;
    }
    throw code ? new Error(`The file with it can't be read (${code}).`, { cause: err }) : err;
  }
  let html: unknown;
  try {
    html = (JSON.parse(text) as { html?: unknown } | null)?.html;
  } catch (err) {
    throw new Error("The file with it is damaged. It is right again when the pack writes it anew.", { cause: err });
  }
  if (typeof html !== "string") throw new Error("The file with it holds no page. It is right again when the pack writes it anew.");
  return { html, at };
}
