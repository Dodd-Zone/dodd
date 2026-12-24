import "server-only";

import fs from "node:fs";
import { readFile } from "node:fs/promises";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";

import { deriveCard, type Card } from "@/lib/fs-utils";
import { forgetDocument, keepDocument, keptDocument, stampOf, stampOfAsync, type FileStamp } from "@/lib/data/kept";

/** Frontmatter is untyped by design: every content kind carries a
 *  different set of keys, and callers narrow what they need. */
type Frontmatter = Record<string, unknown>;

// Parsed-markdown cache, keyed by path AND the file's dates, size and number.
//
// The content tier is 314 markdown documents, and `itemsList()` /
// `reportsList()` read and parse every one of them on every request:
// readFileSync, gray-matter frontmatter parse, then an H1/lead scan.
// Warm, that is the ~0.47s of real work in `/api/items` (the 0.8s cold
// figure is mostly dev-server route compilation and should be ignored).
//
// Nothing here is a TTL. The key is what stat says of the file, so a
// document that changes gets a different key and is re-read on the next
// request, and a document that has not changed is never re-parsed. That is
// correct regardless of who wrote the file: a scheduled job emitting a report,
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
  /** Why the frontmatter could not be read, when there is some. */
  headerError?: string;
}

interface Entry {
  stamp: string;
  doc: ParsedDoc;
}

/** What a list needs of a document. */
export type Listing = Pick<ParsedDoc, "data" | "card" | "mtimeMs" | "headerError">;

// The startup code (lib/data/read-ahead.ts) and the pages are separate bundles, so what they share hangs on globalThis.
const KEY = Symbol.for("dodd.documents");
const shared = ((globalThis as Record<symbol, unknown>)[KEY] ??= { documents: new Map(), ahead: false }) as { documents: Map<string, Entry>; ahead: boolean };
const cache = shared.documents;

/** Whether every note that Health reads was opened since the start: then only what changed is left to read. */
export const notesReadAhead = (): boolean => shared.ahead;
export const markNotesReadAhead = (): void => void (shared.ahead = true);

// Bound on entries. A workspace in daily use holds some 3000 documents; the cap
// exists so that a runaway walk cannot grow this without limit in a long-lived
// server. Below the number of documents every one of them would be read again
// each time, because the first one is gone when the last one comes. Eviction is
// oldest-inserted-first, which for a Map means simply dropping from the front of
// its insertion order.
const MAX_ENTRIES = 12_000;

let hits = 0;
let misses = 0;

/** An empty file, zero bytes after a power cut, a header that is opened and gives no fields: read again
 *  at each start rather than kept (lib/data/kept.ts). */
function whole(raw: string, data: unknown): boolean {
  if (!raw || raw.includes("\0") || !data || typeof data !== "object" || Array.isArray(data)) return false;
  return Object.keys(data).length > 0 || !/^\uFEFF?---(?!-)/.test(raw);
}

function gone(filePath: string): null {
  cache.delete(filePath);
  forgetDocument(filePath);
  return null;
}

function parsed(filePath: string, at: FileStamp, readAt: number): ParsedDoc | null {
  const cached = cache.get(filePath);
  if (cached && cached.stamp === at.stamp) {
    hits++;
    return cached.doc;
  }

  misses++;
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return gone(filePath);
  }
  return keep(filePath, at, readAt, raw);
}

function keep(filePath: string, at: FileStamp, readAt: number, raw: string): ParsedDoc {
  let data: Frontmatter = {};
  let content = raw;
  let headerError: string | undefined;
  let broken = false;
  try {
    const parsed = parseFrontmatter(raw);
    data = (parsed.data as Frontmatter) || {};
    content = parsed.content || "";
  } catch (err) {
    headerError = (err as Error).message.split("\n")[0];
    // Malformed frontmatter is a content problem, not a request problem:
    // treat the whole file as body and carry on. Callers already tolerate
    // an empty frontmatter object.
    broken = true;
  }

  const doc: ParsedDoc = { raw, data, content, card: deriveCard(content), mtimeMs: at.mtimeMs, ...(headerError ? { headerError } : {}) };
  if (!broken && whole(raw, data)) keepDocument(filePath, at, readAt, doc);
  else forgetDocument(filePath);

  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(filePath, { stamp: at.stamp, doc });
  return doc;
}

/** Read and parse a markdown file, reusing the previous parse when the
 *  file has not changed. Returns null if the file cannot be stat-ed or read. */
export function readDoc(filePath: string): ParsedDoc | null {
  // Both taken before the read.
  const readAt = Date.now();
  const at = stampOf(filePath);
  return at ? parsed(filePath, at, readAt) : gone(filePath);
}

/** What a list needs of a document. After a start it comes from the kept file, without opening the
 *  document, while the file on disk is still the one that was read for it (lib/data/kept.ts). */
export function readListing(filePath: string): Listing | null {
  const readAt = Date.now();
  const at = stampOf(filePath);
  if (!at) return gone(filePath);
  const kept = keptDocument(filePath, at.stamp);
  return kept ? { data: kept.data, card: kept.card, mtimeMs: at.mtimeMs } : parsed(filePath, at, readAt);
}

/** Texts that were read before they were asked for, by path. */
export type Texts = Map<string, { stamp: string; raw: string }>;

/** The text of a file that is parsed here or was read ahead, while the file on disk is still that one; else it is read now. */
export function textOf(filePath: string, texts?: Texts): string {
  const known = cache.get(filePath);
  const raw = known ? known.doc.raw : texts?.get(filePath)?.raw;
  const stamp = known?.stamp ?? texts?.get(filePath)?.stamp;
  return raw !== undefined && stamp === stampOf(filePath)?.stamp ? raw : fs.readFileSync(filePath, "utf8");
}

/** Opens these files, several at once: a page that needs all of them for the first time would wait seconds for one after the
 *  other, and nobody else is answered meanwhile. Documents are parsed for readDoc(); of the other files the texts are returned.
 *  What can't be read is left to whoever asks for it. */
export async function readFilesAhead(files: readonly { file: string; document: boolean }[], atOnce = 16): Promise<Texts> {
  const texts: Texts = new Map();
  let next = 0;
  const reader = async () => {
    while (next < files.length) {
      const { file, document } = files[next++]!;
      const readAt = Date.now();
      const at = await stampOfAsync(file);
      if (!at || cache.get(file)?.stamp === at.stamp) continue;
      const raw = await readFile(file, "utf8").catch(() => null);
      if (raw === null) continue;
      if (document) keep(file, at, readAt, raw);
      else texts.set(file, { stamp: at.stamp, raw });
    }
  };
  await Promise.all(Array.from({ length: atOnce }, reader));
  return texts;
}

/** Cache counters, for the Pulse self-stats surface. */
export function docCacheStats(): { entries: number; hits: number; misses: number } {
  return { entries: cache.size, hits, misses };
}

/** For memory, tests and diagnostics: keying by the file handles invalidation on its own. */
export function clearDocCache(): void {
  cache.clear();
  shared.ahead = false;
  hits = 0;
  misses = 0;
}
