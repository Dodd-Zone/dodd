import "server-only";

// The reads behind GET /api/install/history (lib/update-history.ts makes the list). It only reads. A folder or
// file that can't be read is named in `unread` by a fixed sentence, and the others are still listed.

import fs from "node:fs";
import path from "node:path";
import { isFeedReceipt } from "@dodd/tasks/feed";
import { ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { UPDATE_SOURCE, releaseCheck, updateHistoryRows, type StoredReceipt, type UpdateHistory, type UpdateHistoryUnread } from "@/lib/update-history";

/** Folders an error message may name: the workspace, the folder it lies in, the core and the releases beside it. */
const ROOTS = [WORKSPACE_ROOT, path.dirname(WORKSPACE_ROOT), ROOT, path.dirname(ROOT)];

/** Nothing there at all. A file in the place of a folder on the way is damage: Linux says ENOTDIR then, Windows ENOENT. */
function missing(error: unknown, folder: string): boolean {
  const gone = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");
  if (!gone(error)) return false;
  for (let dir = folder; dir.startsWith(STATE_ROOT); dir = path.dirname(dir)) {
    try {
      return fs.statSync(dir).isDirectory();
    } catch (e) {
      if (!gone(e)) return false;
    }
  }
  return true;
}

function receiptsIn(rel: string, source: "updater" | "cli", unread: UpdateHistoryUnread[]): StoredReceipt[] {
  const dir = path.join(STATE_ROOT, rel);
  const who = source === "updater" ? "dashboard" : "terminal";
  const cannot = (reason: string) => {
    if (!unread.some((u) => u.reason === reason)) unread.push({ source: UPDATE_SOURCE[source], reason });
  };
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch (e) {
    if (!missing(e, dir)) cannot(`The ${who} update receipts can't be read.`);
    return [];
  }
  return files.flatMap((file) => {
    try {
      const receipt = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as unknown;
      // Other JSON may lie in the folder: only a receipt of this writer is one.
      if (isFeedReceipt(receipt)) return receipt.source === source ? [{ file, receipt }] : [];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    }
    cannot(`A ${who} update receipt can't be read.`);
    return [];
  });
}

function lastCheck(unread: UpdateHistoryUnread[]): UpdateHistory["lastCheck"] {
  const file = path.join(STATE_ROOT, "cache", "updates", "release-check.json");
  try {
    const check = releaseCheck(JSON.parse(fs.readFileSync(file, "utf8")));
    if (check) return check;
  } catch (e) {
    if (missing(e, path.dirname(file))) return null;
  }
  unread.push({ source: "release-check", reason: "The record of the last release check can't be read." });
  return null;
}

/** The newest `limit` attempts to update, and how many there are. */
export function loadUpdateHistory(limit: number): UpdateHistory {
  const unread: UpdateHistoryUnread[] = [];
  const list = updateHistoryRows({ updater: receiptsIn("updates/history", "updater", unread), cli: receiptsIn("upgrades", "cli", unread) }, ROOTS);
  const check = lastCheck(unread);
  for (const u of list.unread) if (!unread.some((x) => x.reason === u.reason)) unread.push(u);
  return { rows: list.rows.slice(0, limit), total: list.rows.length, lastCheck: check, unread };
}
