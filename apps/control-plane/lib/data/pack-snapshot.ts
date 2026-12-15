import "server-only";

import fs from "node:fs";
import path from "node:path";
import { CACHE_ROOT } from "../config";
import { realPathInside } from "../fs-utils";
import { empty, failed, ready, type AsyncState } from "../../components/primitives/async";

interface Snapshot {
  html: string;
  summary?: string;
}

/** A package producer atomically replaces this file after generating its view. */
export function readPackSnapshot(module: string, page: string): AsyncState<Snapshot> {
  const dir = path.join(CACHE_ROOT, "pack-pages", module);
  const file = path.join(dir, page + ".json");
  try {
    if (path.basename(module) !== module || path.basename(page) !== page || module === ".." || module === ".") {
      return failed(module, "Invalid snapshot identifier.");
    }
    const stat = fs.statSync(file);
    if (!realPathInside(file, [CACHE_ROOT]) || !stat.isFile() || stat.size > 1024 * 1024) {
      return failed(module, "Snapshot must be a cache file of at most 1 MiB.");
    }
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof data?.html !== "string" || (data.summary !== undefined && typeof data.summary !== "string")) {
      return failed(module, "Snapshot requires HTML and an optional text summary.");
    }
    return ready({ html: data.html, summary: data.summary });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return empty();
    return failed(module, "Could not read the package snapshot.");
  }
}

/** Package markup runs in an opaque, script-free frame with embedded styles and images. */
export function snapshotDocument(html: string): string {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">${html}`;
}
