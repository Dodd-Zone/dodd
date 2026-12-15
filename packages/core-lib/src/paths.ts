// Repo-root resolution. Walk up to the directory containing CLAUDE.md.
//
// Depth-independent on purpose: it survives a service being moved between
// directory levels (e.g. ops/scripts/<tool> -> services/<tool>, or a package
// living under packages/) without re-counting "..". Lifted verbatim from the
// helper that proved this out across the 2026-06-09 reorg.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

/** Walk up from `start` until a directory containing CLAUDE.md is found. */
export function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 16; i++) {
    if (existsSync(join(dir, "CLAUDE.md"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`Dodd: repo root (a directory with CLAUDE.md) not found above ${start}`);
}

/** Convenience: resolve the repo root starting from a module's import.meta.url. */
export function repoRootFrom(importMetaUrl: string): string {
  return findRepoRoot(dirname(fileURLToPath(importMetaUrl)));
}
