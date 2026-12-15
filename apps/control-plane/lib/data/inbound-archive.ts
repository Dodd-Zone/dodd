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
// "<source>:<row key>".

import fs from "node:fs";
import path from "node:path";

import { writeFileAtomic } from "@dodd/core-lib";

import { STATE_ROOT } from "@/lib/config";

export interface ArchiveEntry {
  archivedAt: string;
  /** The row's age_iso when it was archived; later activity un-archives it. */
  activityAt: string | null;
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

/** An entry as the archive stores it, or null: what Undo may write back. */
export function asArchiveEntry(v: unknown): ArchiveEntry | null {
  if (!v || typeof v !== "object") return null;
  const e = v as Record<string, unknown>;
  if (typeof e.archivedAt !== "string" || !Number.isFinite(Date.parse(e.archivedAt))) return null;
  if (e.activityAt !== null && typeof e.activityAt !== "string") return null;
  return { archivedAt: e.archivedAt, activityAt: e.activityAt };
}

/** Archive or restore one row; returns the entry it replaced (null when there was none), so an Undo can put it back.
 *  Restoring with `previous` writes that entry back (a row that had returned after new activity returns again)
 *  instead of deleting it. */
export function setArchived(source: string, key: string, archived: boolean, activityAt: string | null, previous: ArchiveEntry | null = null): ArchiveEntry | null {
  const store = readArchive();
  const id = archiveKey(source, key);
  const before = store[id] ?? null;
  if (archived) store[id] = { archivedAt: new Date().toISOString(), activityAt };
  else if (previous) store[id] = previous;
  else delete store[id];
  const cutoff = Date.now() - KEEP_MS;
  for (const [k, e] of Object.entries(store)) {
    if (Date.parse(e.archivedAt) < cutoff) delete store[k];
  }
  writeFileAtomic(FILE, JSON.stringify(store, null, 2) + "\n");
  return before;
}
