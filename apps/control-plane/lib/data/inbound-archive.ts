import "server-only";

// The Inbound archive: "archive means done".
//
// Archiving a row hides it from Inbound and from every count. It comes back by
// itself when the row shows new activity: the row's timestamp (age_iso, e.g. a
// PR's updatedAt) moving past the one recorded when it was archived. That is
// the Octobox loop: the inbox only holds what changed since you last dealt
// with it.
//
// State, not cache: it lives in .dodd/inbound/archive.json beside the
// scheduler state, because losing it un-archives everything. Keyed by
// "<source>:<row key>". Where the row asked for a decision, the entry also
// records what it asked, so the Review history keeps it after the source stops
// sending the row, and it keeps the entry it replaced, so an Undo brings that one
// back as it was. An older Dodd ignores both fields.

import fs from "node:fs";
import path from "node:path";

import { writeFileAtomic } from "@dodd/core-lib";

import { STATE_ROOT } from "@/lib/config";

export interface ArchiveEntry {
  archivedAt: string;
  /** The row's age_iso when it was archived; later activity un-archives it. */
  activityAt: string | null;
  /** What the row asked, as Dodd read it when it was archived. `null`: it asked for no decision.
   *  "unknown": the source couldn't say. Absent: an older Dodd wrote the entry. */
  decision?: ArchivedDecision | null | "unknown";
  /** The entry this one replaced, for Undo. */
  replaced?: ArchiveEntry;
}

/** How many Undo steps an entry can go back. */
const UNDO_DEPTH = 3;

/** An entry with no more than `depth` earlier ones behind it. */
function withHistory(entry: ArchiveEntry, depth: number): ArchiveEntry {
  const { replaced, ...own } = entry;
  return replaced && depth > 0 ? { ...own, replaced: withHistory(replaced, depth - 1) } : own;
}

/** The decision request behind an archived row: what it asked, its title and the source's name. */
export interface ArchivedDecision {
  label: string | null;
  title: string;
  source: string;
}

const line = (s: string, max: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

/** A recorded decision, cut and cleaned, or null. Both what is written and what is read pass through it. */
export function asArchivedDecision(v: unknown): ArchivedDecision | null {
  const d = v as Record<string, unknown> | null | undefined;
  if (!d || typeof d !== "object" || typeof d.title !== "string" || typeof d.source !== "string") return null;
  if (d.label !== null && typeof d.label !== "string") return null;
  return { label: d.label === null ? null : line(d.label, 80) || null, title: line(d.title, 200), source: line(d.source, 80) };
}

export type ArchiveStore = Record<string, ArchiveEntry>;

const FILE = path.join(STATE_ROOT, "inbound", "archive.json");
/** Entries are dropped this long after archiving, so the file stays small. */
const KEEP_MS = 120 * 24 * 3600 * 1000;

export function archiveKey(source: string, key: string): string {
  return `${source}:${key}`;
}

export function readArchive(): ArchiveStore {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, "utf8")) as unknown;
    return data && typeof data === "object" && !Array.isArray(data) ? (data as ArchiveStore) : {};
  } catch {
    return {}; // missing or unreadable: nothing archived
  }
}

/** Why the archive can't be read, or null. A read then finds nothing archived, so a page must say it. */
export function archiveUnread(): string | null {
  try {
    readToWrite();
    return null;
  } catch {
    return "The file .dodd/inbound/archive.json can't be read, so records you archived are listed as open.";
  }
}

/** True when the row is archived and has not changed since. */
export function isArchived(store: ArchiveStore, source: string, key: string, ageIso: string | undefined): boolean {
  const e = store[archiveKey(source, key)];
  if (!e) return false;
  if (e.activityAt && ageIso) {
    const now = Date.parse(ageIso);
    const then = Date.parse(e.activityAt);
    if (Number.isFinite(now) && Number.isFinite(then) && now > then) return false;
  }
  return true;
}

/** A row that was archived and has shown new activity since, within the last few days: Inbound marks it "Returned"
 *  (frame 0109). The entry stays until its 120-day clean-up, so the window keeps the mark from sticking forever. */
export const RETURNED_DAYS = 3;
export function isReturned(store: ArchiveStore, source: string, key: string, ageIso: string | undefined, now = Date.now()): boolean {
  const e = store[archiveKey(source, key)];
  if (!e?.activityAt || !ageIso) return false;
  const at = Date.parse(ageIso);
  const was = Date.parse(e.activityAt);
  return Number.isFinite(at) && Number.isFinite(was) && at > was && now - at < RETURNED_DAYS * 24 * 3600 * 1000;
}

/** An entry as a request may name it for Undo, or null. It takes the times only: a request never says what a row asked. */
export function asArchiveEntry(v: unknown): ArchiveEntry | null {
  if (!v || typeof v !== "object") return null;
  const e = v as Record<string, unknown>;
  if (typeof e.archivedAt !== "string" || !Number.isFinite(Date.parse(e.archivedAt))) return null;
  if (e.activityAt !== null && typeof e.activityAt !== "string") return null;
  return { archivedAt: e.archivedAt, activityAt: e.activityAt };
}

/** The archive is there and can't be read: nothing may be written over it. */
export class ArchiveUnreadableError extends Error {}

/** The archive as a write starts from it. A missing file is an empty one. */
function readToWrite(): Record<string, unknown> {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, "utf8")) as unknown;
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
  }
  throw new ArchiveUnreadableError("The Inbound archive (.dodd/inbound/archive.json) can't be read, so nothing was changed. Repair the file or move it away.");
}

/** Archive or restore one row; returns the entry it replaced (null when there was none), so an Undo can put it back.
 *  Restoring with `previous` brings the replaced entry back as it was (a row that had returned after new
 *  activity returns again) instead of deleting it. `asked` is what the row asks as Dodd reads it now: null
 *  for a routine row, "unknown" when it couldn't be read, and then what was recorded stays while the row
 *  shows no new activity.
 *
 *  Archiving a row that is archived already (a second press, a second tab) keeps its entry and answers what
 *  that entry replaced, so either Undo takes the row out of the archive. */
export function setArchived(source: string, key: string, archived: boolean, activityAt: string | null, previous: ArchiveEntry | null = null, asked?: ArchivedDecision | null | "unknown"): ArchiveEntry | null {
  const store = readToWrite();
  const id = archiveKey(source, key);
  const found = store[id];
  const before = found && typeof found === "object" ? (found as ArchiveEntry) : null;
  const already = archived && before !== null && isArchived(store as ArchiveStore, source, key, activityAt ?? undefined);
  let entry: ArchiveEntry | null;
  if (already) {
    entry = { ...before, ...(asked !== undefined && asked !== "unknown" ? { decision: asked } : {}) };
  } else if (archived) {
    const decision = asked === "unknown" && before?.decision !== undefined && before.activityAt === activityAt ? before.decision : asked;
    entry = { archivedAt: new Date().toISOString(), activityAt, ...(decision !== undefined ? { decision } : {}), ...(before ? { replaced: withHistory(before, UNDO_DEPTH - 1) } : {}) };
  } else {
    const kept = before?.replaced;
    // The stored entry holds more than the one an Undo sends back (the decision): keep the stored one, also on a second Undo.
    const same = (e: ArchiveEntry | null | undefined) => Boolean(e && previous && e.archivedAt === previous.archivedAt && e.activityAt === previous.activityAt);
    entry = same(kept) ? kept! : same(before) ? before : previous;
  }
  if (entry) store[id] = entry;
  else delete store[id];
  const cutoff = Date.now() - KEEP_MS;
  for (const [k, e] of Object.entries(store)) {
    const at = (e as Partial<ArchiveEntry> | null)?.archivedAt;
    if (typeof at === "string" && Date.parse(at) < cutoff) delete store[k]; // an entry that says no date stays
  }
  writeFileAtomic(FILE, JSON.stringify(store, null, 2) + "\n");
  const replaced = already ? (before.replaced ?? null) : before;
  return replaced && withHistory(replaced, 0);
}
