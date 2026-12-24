import "server-only";

// The reads behind GET /api/install/history (lib/update-history.ts makes the list). It only reads. A folder or
// file that can't be read is named in `unread` by a fixed sentence, and the others are still listed.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@dodd/core-lib";
import { isFeedReceipt } from "@dodd/tasks/feed";
import { STATE_ROOT } from "@/lib/config";
import { UPDATE_SOURCE, receiptOf, releaseCheck, updateHistoryRows, type StoredReceipt, type UpdateHistory, type UpdateHistoryUnread } from "@/lib/update-history";
import { isUpdateStatus } from "@/lib/update-steps";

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
    if (!missing(e, dir)) cannot(`The records of the updates from the ${who} can't be read.`);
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
    cannot(`The record of an update from the ${who} can't be read.`);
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

/**
 * What the updater or upgrade.mjs says of its last run, which is what the alerts of the page are made of. An attempt that it knows and the
 * folder doesn't, as in the second before the first receipt, has a row all the same. Null: the file is there and can't be used, which
 * lib/data/version-sources.ts names.
 */
function lastRun(file: string, source: "updater" | "cli"): StoredReceipt[] | null {
  try {
    const receipt = JSON.parse(fs.readFileSync(path.join(STATE_ROOT, "updates", file), "utf8")) as unknown;
    if (!isFeedReceipt(receipt) || !(source === "updater" ? isUpdateStatus(receipt as Record<string, unknown>) : receipt.source === source && Number.isFinite(Date.parse(receipt.at ?? "")))) return null;
    const log = (receipt as { log?: unknown }).log;
    return [{ file: source === "cli" && typeof log === "string" ? receiptOf(log) : file, last: true, receipt: { ...receipt, source } }];
  } catch (e) {
    return missing(e, path.join(STATE_ROOT, "updates")) ? [] : null;
  }
}

/** The updater could not be started, so it wrote nothing itself: the status file and a receipt say it, as the updater's own would. */
export function recordNotStarted(attempt: string, error: string) {
  const at = new Date().toISOString();
  const text = `${JSON.stringify({ schema: 1, source: "updater", attempt, startedAt: at, state: "failed", at, error: `could not start the updater: ${error}` }, null, 2)}\n`;
  writeFileAtomic(path.join(STATE_ROOT, "updates", "status.json"), text);
  writeFileAtomic(path.join(STATE_ROOT, "updates", "history", `${attempt}-1.json`), text);
}

/** The newest `limit` attempts to update, and how many there are. */
export function loadUpdateHistory(limit: number): UpdateHistory {
  const unread: UpdateHistoryUnread[] = [];
  const updater = receiptsIn("updates/history", "updater", unread);
  const cli = receiptsIn("upgrades", "cli", unread);
  const status = lastRun("status.json", "updater");
  const list = updateHistoryRows({
    updater: [...updater, ...(status ?? [])],
    statusUnread: status === null,
    cli: [...cli, ...(lastRun("cli-status.json", "cli") ?? []).filter((run) => !cli.some((r) => r.file === run.file))],
  });
  const check = lastCheck(unread);
  for (const u of list.unread) if (!unread.some((x) => x.reason === u.reason)) unread.push(u);
  return { rows: list.rows.slice(0, limit), total: list.rows.length, lastCheck: check, unread };
}
