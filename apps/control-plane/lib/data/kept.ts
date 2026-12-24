// What the lists need of each document (its header, first heading and first paragraph), kept in
// .dodd/cache/kept/ so that the next start opens only the files that changed. It holds nothing
// content/ does not hold, it is never more than a way to skip a read, and it can be deleted at any time.
//
// What keeps a list from being stale:
//   - an entry stands for a file only while its dates, size and file number are those taken right
//     before the read that made it, so every file is still asked for them at every start;
//   - a file changed less than 2 seconds before it was read is not kept (as packages/tasks/src/store.ts),
//     nor one whose file system gives no change date;
//   - any doubt about the kept file (another version or schema number, another workspace, cut off,
//     not readable, not this user's, written "later than now") and all of it is ignored.
//
// What the file says is data: a path in it is only compared with a path the walk of this start found.
// Its contents are private notes, so they never go to a log.
//
// Off until keepDocuments() is called (lib/data/read-ahead.ts, not in next dev). The startup code and
// the page code are separate bundles, so what they share hangs on globalThis.

import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, type BigIntStats } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";

/** Raise it when the shape of a row changes, or what is taken from a document does. */
export const KEPT_SCHEMA = 1;
const SETTLED_MS = 2000;
const MAX_BYTES = 16 * 1024 * 1024;
// Limits for the header and heading that are written out.
const MAX_VALUES = 1_000;
const MAX_TEXT = 64 * 1024;
// A file system with no change date (FAT, exFAT) says 0 to Windows, which is the year 1601; Node cuts
// that to 32 bits and it reads as this. Elsewhere "none" is 0 or less.
const NO_CHANGE_DATE = 1_240_428_288_000_000_000n;
const MAX_FAILURES = 3;
/** Another port's file that nothing has written for this long is removed. */
const UNUSED_MS = 7 * 24 * 60 * 60_000;

export interface FileStamp {
  stamp: string;
  mtimeMs: number;
  /** When the file last changed: the later of its two dates. */
  changed: number;
}

export interface KeptDoc {
  data: Record<string, unknown>;
  card: { h1: string | null; lead: string | null };
}

interface Entry extends KeptDoc {
  stamp: string;
  /** The row as written, taken when the file was read. */
  row?: string;
}

export interface KeptPlace {
  file: string;
  /** The core's version and build. */
  version: string;
  /** The folders the documents belong to. */
  workspace: string;
}

interface State extends KeptPlace {
  /** Undefined until the file has been looked at, at the first ask. */
  entries?: Map<string, Entry>;
  /** The file on disk no longer says what the entries say. */
  dirty: boolean;
  saving: boolean;
  /** How far the wall clock ran ahead of the process's steady clock at the last look. */
  lead: number;
  /** Saves that failed in a row. */
  failures: number;
}

const KEY = Symbol.for("dodd.kept-documents");
const host = globalThis as unknown as { [KEY]?: State };

// The same number as `mtimeMs` of a stat without bigint.
const msOf = (ns: bigint) => Number(ns / 1_000_000_000n) * 1e3 + Number(ns % 1_000_000_000n) / 1e6;

// The change date and the file number also catch a file put in place with an old modification date. Taken as
// bigint: a file number above 2^53 does not fit a number, and two files could then share a stamp.
const stampOfStats = (s: BigIntStats): FileStamp => ({
  stamp: `${s.mtimeNs} ${s.ctimeNs} ${s.size} ${s.ino} ${s.dev}`,
  mtimeMs: msOf(s.mtimeNs),
  // With no change date it never counts as settled, so it is never kept.
  changed: s.ctimeNs > 0n && s.ctimeNs !== NO_CHANGE_DATE ? Math.max(msOf(s.mtimeNs), msOf(s.ctimeNs)) : Infinity,
});

export function stampOf(file: string): FileStamp | null {
  try {
    return stampOfStats(statSync(file, { bigint: true }));
  } catch {
    return null;
  }
}

/** The same, without holding the process. */
export async function stampOfAsync(file: string): Promise<FileStamp | null> {
  try {
    return stampOfStats(await stat(file, { bigint: true }));
  } catch {
    return null;
  }
}

/** Whether this is within the limits. */
function fits(taken: unknown): boolean {
  const todo: unknown[] = [taken];
  let values = 0;
  let text = 0;
  while (todo.length) {
    const value = todo.pop();
    if (typeof value === "string") text += value.length;
    else if (value && typeof value === "object") {
      for (const key in value) {
        text += key.length;
        todo.push((value as Record<string, unknown>)[key]);
        if (values + todo.length >= MAX_VALUES) return false;
      }
    }
    values++;
    if (text > MAX_TEXT) return false;
  }
  return true;
}

// JSON has no dates and a header may hold them. A row is kept only if it reads back as what was read.
function encode(row: unknown[]): string {
  return JSON.stringify(row, function (this: Record<string, unknown>, key: string, value: unknown) {
    const raw = this[key];
    return raw instanceof Date ? { $d: raw.getTime() } : value;
  });
}

function decode(_key: string, value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const d = (value as { $d?: unknown }).$d;
  return typeof d === "number" && Object.keys(value).length === 1 ? new Date(d) : value;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
const isText = (v: unknown) => v === null || typeof v === "string";

/** A stop in the middle of writing leaves a temporary file beside the kept one. Another port's file or
 *  temporary file that has had no write for 7 days goes too, with what may since have been deleted. */
function sweep(file: string): void {
  const dir = path.dirname(file);
  const own = path.basename(file);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    try {
      const other = path.join(dir, name);
      const left = name.startsWith(`${own}.`) && name.endsWith(".tmp");
      const unused = name !== own && /^documents-\d+\.json(\..*\.tmp)?$/.test(name) && Date.now() - lstatSync(other).mtimeMs > UNUSED_MS;
      if (left || unused) rmSync(other, { force: true });
    } catch {
      // Left for the next start.
    }
  }
}

function load(place: State): Map<string, Entry> {
  const none = new Map<string, Entry>();
  try {
    sweep(place.file);
    const s = lstatSync(place.file);
    if (!s.isFile() || s.size > MAX_BYTES) return none;
    // Where the system can say whose a file is: only this user's, and nobody else may have written it.
    if (process.getuid && (s.uid !== process.getuid() || (s.mode & 0o022) !== 0)) return none;
    const kept: unknown = JSON.parse(readFileSync(place.file, "utf8"), decode);
    if (!isRecord(kept) || kept.schema !== KEPT_SCHEMA || kept.version !== place.version || kept.workspace !== place.workspace) return none;
    // Written after "now": the clock was set back, and a later save can carry an earlier one's dates.
    if (typeof kept.writtenAt !== "number" || !(kept.writtenAt <= Date.now()) || !Array.isArray(kept.docs)) return none;
    const entries = new Map<string, Entry>();
    for (const row of kept.docs as unknown[]) {
      if (!Array.isArray(row) || row.length !== 5) return none;
      const [file, stamp, data, h1, lead] = row as unknown[];
      if (typeof file !== "string" || typeof stamp !== "string" || !isRecord(data) || !isText(h1) || !isText(lead)) return none;
      entries.set(file, { stamp, data, card: { h1: h1 as string | null, lead: lead as string | null } });
    }
    return entries;
  } catch {
    return none;
  }
}

function entriesOf(state: State): Map<string, Entry> {
  state.entries ??= load(state);
  // A clock set back while Dodd runs: nothing kept from before is used.
  const lead = Date.now() - performance.now();
  if (lead < state.lead - 500) {
    state.entries.clear();
    state.dirty = true;
  }
  // Against the last look, not the highest of the run: a clock that drifts slowly does not empty the file.
  state.lead = lead;
  return state.entries;
}

/** Start keeping. The file is read at the first ask, not here. */
export function keepDocuments(place: KeptPlace): void {
  host[KEY] = { ...place, dirty: false, saving: false, lead: -Infinity, failures: 0 };
}

export function stopKeeping(): void {
  delete host[KEY];
}

/** What was read of this file, if the file is still the one that was read. */
export function keptDocument(file: string, stamp: string): KeptDoc | undefined {
  const state = host[KEY];
  if (!state) return undefined;
  const entry = entriesOf(state).get(file);
  return entry?.stamp === stamp ? entry : undefined;
}

/** Note what a read found. `stamp` and `readAt` were both taken before the read: a file replaced meanwhile
 *  then no longer matches what is kept for it. */
export function keepDocument(file: string, stamp: FileStamp, readAt: number, doc: KeptDoc): void {
  const state = host[KEY];
  if (!state) return;
  const entries = entriesOf(state);
  if (entries.delete(file)) state.dirty = true;
  if (!(readAt - stamp.changed >= SETTLED_MS)) return;
  try {
    const { data, card } = doc;
    if (!fits([data, card.h1])) return;
    const row = encode([file, stamp.stamp, data, card.h1, card.lead]);
    // What is held is the copy read back: a heading taken from a document is a slice of its whole text,
    // and would keep all of it in memory.
    const [, , copy, h1, lead] = JSON.parse(row, decode) as [string, string, Record<string, unknown>, string | null, string | null];
    if (!isDeepStrictEqual(copy, data)) return;
    entries.set(file, { stamp: stamp.stamp, data: copy, card: { h1, lead }, row });
    state.dirty = true;
  } catch {
    // A header that does not copy (one that holds itself) is read every time.
  }
}

export function forgetDocument(file: string): void {
  const state = host[KEY];
  if (state?.entries?.delete(file)) state.dirty = true;
}

/** Write the kept file, in one step, if it no longer says what is known. With `recheck`, what was deleted,
 *  renamed or changed since it was read is dropped first, so that nothing of it stays behind. After three
 *  failures in a row the file is removed if it can be, it throws, once, and nothing more is saved until
 *  the next start. */
export async function saveKept({ recheck = false } = {}): Promise<void> {
  const state = host[KEY];
  if (!state || state.saving || state.failures >= MAX_FAILURES || (!recheck && !state.dirty)) return;
  state.saving = true;
  try {
    const entries = entriesOf(state);
    if (recheck) {
      for (const [file, entry] of [...entries]) {
        const now = await stat(file, { bigint: true }).then(stampOfStats, () => null);
        if (now?.stamp !== entry.stamp && entries.get(file) === entry) {
          entries.delete(file);
          state.dirty = true;
        }
      }
    }
    if (!state.dirty) return;
    state.dirty = false;
    const rows = [...entries].map(([file, e]) => (e.row ??= encode([file, e.stamp, e.data, e.card.h1, e.card.lead])));
    const head = JSON.stringify({ schema: KEPT_SCHEMA, version: state.version, workspace: state.workspace, writtenAt: Date.now() });
    const text = `${head.slice(0, -1)},"docs":[${rows.join(",")}]}`;
    const dir = path.dirname(state.file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.getuid) chmodSync(dir, 0o700);
    // One above the limit would never be read. The one before goes too: it may hold what was deleted since.
    if (Buffer.byteLength(text) > MAX_BYTES) rmSync(state.file, { force: true });
    else writeFileAtomic(state.file, text, "utf8", 0o600);
    state.failures = 0;
  } catch (error) {
    state.dirty = true;
    if (++state.failures === MAX_FAILURES) {
      // A file that is no longer written could keep what is deleted from now on.
      try {
        rmSync(state.file, { force: true });
      } catch {
        // Nothing more to try.
      }
      throw error;
    }
  } finally {
    state.saving = false;
  }
}
