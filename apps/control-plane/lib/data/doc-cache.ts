import "server-only";

import fs from "node:fs";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";

import { deriveCard, type Card } from "@/lib/fs-utils";

/** Frontmatter is untyped by design: every content kind carries a
 *  different set of keys, and callers narrow what they need. */
type Frontmatter = Record<string, unknown>;

// Parsed-markdown cache, keyed by path AND mtime (and ctime, for a change of rights;
// not on Windows, where reading can move it).
//
// The content tier is 314 markdown documents, and `itemsList()` /
// `reportsList()` read and parse every one of them on every request:
// readFileSync, gray-matter frontmatter parse, then an H1/lead scan.
// Warm, that is the ~0.47s of real work in `/api/items` (the 0.8s cold
// figure is mostly dev-server route compilation and should be ignored).
//
// Nothing here is a TTL. The key includes `mtimeMs`, so a document that
// changes gets a different key and is re-read on the next request, and a
// document that has not changed is never re-parsed. That is correct
// regardless of who wrote the file: a scheduled job emitting a report,
// the user editing in VS Code, or a capture from the dashboard itself.
// There is no staleness window to tune and no cache to invalidate by
// hand.
//
// A `statSync` per file is still paid on every request. That is the part
// that has to be paid — it is how we learn whether anything changed —
// and it is roughly two orders of magnitude cheaper than read + parse.

export interface ParsedDoc {
  /** Raw file contents. */
  raw: string;
  /** Frontmatter block, or {} when absent or unparseable. */
  data: Frontmatter;
  /** Body with the frontmatter removed. */
  content: string;
  /** First H1 and lead paragraph, for list previews. */
  card: Card;
  /** Modification time in ms, already stat-ed — callers should reuse
   *  this rather than issuing a second statSync of their own. */
  mtimeMs: number;
}

interface Entry {
  mtimeMs: number;
  /** Moves with the file's rights: one that may not be read any more is not answered from here. */
  ctimeMs: number;
  doc: ParsedDoc;
}

const cache = new Map<string, Entry>();

// Bound on entries. The vault is 314 documents today; the cap exists so
// that a runaway walk cannot grow this without limit in a long-lived
// dev server. Eviction is oldest-inserted-first, which for a Map means
// simply dropping from the front of its insertion order.
const MAX_ENTRIES = 4000;

let hits = 0;
let misses = 0;

/** Read and parse a markdown file, reusing the previous parse when the
 *  file has not changed. Returns null if the file cannot be stat-ed. */
export function readDoc(filePath: string): ParsedDoc | null {
  let mtimeMs: number;
  let ctimeMs: number;
  try {
    ({ mtimeMs, ctimeMs } = fs.statSync(filePath));
    if (process.platform === "win32") ctimeMs = 0;
  } catch {
    cache.delete(filePath);
    return null;
  }

  const cached = cache.get(filePath);
  if (cached && cached.mtimeMs === mtimeMs && cached.ctimeMs === ctimeMs) {
    hits++;
    return cached.doc;
  }

  misses++;
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    cache.delete(filePath);
    return null;
  }

  let data: Frontmatter = {};
  let content = raw;
  try {
    const parsed = parseFrontmatter(raw);
    data = (parsed.data as Frontmatter) || {};
    content = parsed.content || "";
  } catch {
    // Malformed frontmatter is a content problem, not a request problem:
    // treat the whole file as body and carry on. Callers already tolerate
    // an empty frontmatter object.
  }

  const doc: ParsedDoc = { raw, data, content, card: deriveCard(content), mtimeMs };

  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(filePath, { mtimeMs, ctimeMs, doc });
  return doc;
}

/** Cache counters, for the Pulse self-stats surface. */
export function docCacheStats(): { entries: number; hits: number; misses: number } {
  return { entries: cache.size, hits, misses };
}

/** Test and diagnostic use only. Normal operation never needs this —
 *  mtime keying handles invalidation on its own. */
export function clearDocCache(): void {
  cache.clear();
  hits = 0;
  misses = 0;
}
