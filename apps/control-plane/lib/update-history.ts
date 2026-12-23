// The list of past updates (GET /api/install/history), made of the receipts ops/scripts/update.mjs (the
// dashboard's button and `dodd update`) and upgrade.mjs (the terminal) already keep. Pure: the reads are in
// lib/data/update-history.ts. One row per attempt, with its last state.

import { redactLocal } from "@dodd/core-lib/redact-local";
import { feedReleaseRows, type FeedReceipt } from "@dodd/tasks/feed";
import { maskSecrets } from "./mask-secrets.mjs";

export type UpdateOutcome = "updated" | "failed" | "rolled-back" | "rollback-incomplete" | "restarted" | "blocked" | "running" | "stopped";
export interface UpdateChange { name: string; from: string | null; to: string | null }
export interface UpdateHistoryRow {
  id: string;
  at: string;
  /** "dashboard": the one-click updater, also when `dodd update` started it. "terminal": upgrade.mjs by itself. */
  by: "dashboard" | "terminal";
  outcome: UpdateOutcome;
  /** What moved, or was planned to: "core" or a pack's name. */
  what: UpdateChange[];
  /** One plain line without a path, or null. */
  reason: string | null;
}
export interface UpdateHistoryUnread { source: string; reason: string }
export interface UpdateHistory {
  rows: UpdateHistoryRow[];
  /** All attempts on record; `rows` holds the newest of them. */
  total: number;
  lastCheck: { at: string; ok: boolean } | null;
  unread: UpdateHistoryUnread[];
}

/** A receipt as read from its file; `file` is the name without the folder. */
export interface StoredReceipt {
  file: string;
  receipt: FeedReceipt & { error?: unknown; blockers?: unknown; unfinalized?: unknown };
}
export interface UpdateReceipts {
  /** <state>/updates/history: one file for each step of a dashboard attempt. */
  updater: StoredReceipt[];
  /** <state>/upgrades: one file for each run of upgrade.mjs. */
  cli: StoredReceipt[];
}

const ENDED = ["updated", "failed", "rolled-back", "rollback-incomplete", "restarted", "blocked"] as const;
/** The steps of an attempt that is not over. Their last one stays when the updater never finished. */
const STEPS = ["preparing", "stopping", "upgrading", "starting", "rolling-back"];
/** Nothing records whether an updater still runs. No step takes this long, so until then it is taken to. */
const RUNS_MS = 30 * 60_000;
/** Nothing was to be installed, or the person said no: no update was attempted. */
const NOTHING = ["up-to-date", "cancelled"];

const UNREAD = {
  damaged: { updater: "A dashboard update receipt can't be read.", cli: "A terminal update receipt can't be read." },
  unknown: { updater: "A dashboard update receipt has a state this version doesn't know.", cli: "A terminal update receipt has a state this version doesn't know." },
};
export const UPDATE_SOURCE = { updater: "updates", cli: "upgrades" } as const;

const PLACE = "<path>";
/** A path in quotes (it may hold spaces anywhere). */
const QUOTED = /(["'])(?:<(?:path|tmp|home)>|[A-Za-z]:[\\/]|\\\\|\/(?=[\w.@~-]+\/))(?:(?!\1).)*\1/g;
/** A path without quotes: a drive, a share, a root folder or a place already replaced, then everything up to a
 *  space, and past a space when what follows still holds a separator ("C:\Program Files\x"). */
const BARE = /(?:<(?:path|tmp|home)>|(?<![A-Za-z])[A-Za-z]:(?=[\\/])|\\\\(?=[\w?.])|(?<![^\s"'`(=:[])\/(?=[\w.@~-]+\/))[^\s"'`<>|,;]*(?: (?=[^\s"'`<>|,;:]*[\\/])[^\s"'`<>|,;]*)*/g;

/** An updater's error as one line that can be shown: no path of this PC, no secret. */
export function plainReason(value: unknown, roots: string[] = []): string | null {
  if (typeof value !== "string") return null;
  const text = redactLocal(value.replace(/\s+/g, " "), { roots: roots.map((r) => [r, PLACE] as [string, string]) })
    .replace(QUOTED, PLACE)
    // The punctuation that ends a sentence or a bracket is not part of the path.
    .replace(BARE, (path) => PLACE + (/[.:)\]]+$/.exec(path)?.[0] ?? ""))
    .replace(/(:\/\/)[^/\s@]+@/g, "$1");
  const line = maskSecrets(text).trim();
  return line.length > 300 ? `${line.slice(0, 299)}…` : line || null;
}

const iso = (v: unknown): string | null => { const ms = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
const version = (v: unknown): string | null => (typeof v === "string" && v && v !== "null" && v !== "undefined" && v !== "?" ? v : null);
/** `<stamp>-<pid>-<n>.json`: the updater numbers the steps of one attempt. */
const step = (file: string) => Number(/-(\d+)\.json$/.exec(file)?.[1] ?? 0);

/** "core 0.1.0 -> 0.2.0", as the updater writes it. */
const planned = (what: unknown[]): UpdateChange[] => what.flatMap((w) => {
  const m = /^(\S+) (\S+) -> (\S+)$/.exec(String(w));
  return m ? [{ name: m[1]!, from: version(m[2]), to: version(m[3]) }] : [];
});
/** What a terminal run left different from what it found. */
const moved = (r: FeedReceipt): UpdateChange[] => (r.after ?? []).flatMap((a) => {
  const from = version(r.before?.find((b) => b.name === a.name)?.version);
  const to = version(a.version);
  return to && to !== from ? [{ name: a.name, from, to }] : [];
});

/** Every attempt on record, newest first, and what of the receipts couldn't be used. */
export function updateHistoryRows(receipts: UpdateReceipts, roots: string[] = [], now = Date.now()): { rows: UpdateHistoryRow[]; unread: UpdateHistoryUnread[] } {
  const rows: UpdateHistoryRow[] = [];
  const unread: UpdateHistoryUnread[] = [];
  const cannot = (kind: keyof typeof UNREAD, source: "updater" | "cli") => {
    const reason = UNREAD[kind][source];
    if (!unread.some((u) => u.reason === reason)) unread.push({ source: UPDATE_SOURCE[source], reason });
  };
  const usable = (source: "updater" | "cli") => receipts[source].flatMap(({ file, receipt }) => {
    const at = iso(receipt.at);
    if (!at || typeof receipt.state !== "string") {
      cannot("damaged", source);
      return [];
    }
    return [{ file, receipt, at, state: receipt.state }];
  });

  const attempts = new Map<string, ReturnType<typeof usable>>();
  for (const record of usable("updater")) {
    const r = record.receipt;
    const key = String(r.attempt ?? r.startedAt ?? r.at);
    attempts.set(key, [...(attempts.get(key) ?? []), record]);
  }
  // Which finished update counts is the Feed's rule: a terminal run that was a step of a dashboard one has no row.
  const counted = new Set(feedReleaseRows([...receipts.updater, ...receipts.cli].map((s) => s.receipt)).map((row) => row.id));

  for (const [key, records] of attempts) {
    records.sort((a, b) => a.at.localeCompare(b.at) || step(a.file) - step(b.file));
    const last = records.at(-1)!;
    if (NOTHING.includes(last.state)) continue;
    const outcome = ENDED.find((s) => s === last.state) ?? (STEPS.includes(last.state) ? (now - Date.parse(last.at) < RUNS_MS ? "running" : "stopped") : null);
    if (!outcome) {
      cannot("unknown", "updater");
      continue;
    }
    const r = last.receipt;
    const what = [...records].reverse().find((x) => x.receipt.what?.length)?.receipt.what ?? [];
    const held = outcome === "blocked" && Array.isArray(r.blockers) ? r.blockers.length : 0;
    rows.push({
      id: `dashboard:${key}`, at: last.at, by: "dashboard", outcome, what: planned(what),
      reason: held ? `${held === 1 ? "A running program" : `${held} running programs`} held the files of the core or a pack.` : plainReason(r.error ?? r.unfinalized, roots),
    });
  }

  for (const { file, receipt: r, at, state } of usable("cli")) {
    if (NOTHING.includes(state)) continue;
    if (state !== "updated" && state !== "failed") {
      cannot("unknown", "cli");
      continue;
    }
    if (state === "updated" ? !counted.has(`release:cli:${at}`) : attempts.has(String(r.parentAttempt))) continue;
    rows.push({ id: `terminal:${file.replace(/\.json$/, "")}`, at, by: "terminal", outcome: state, what: moved(r), reason: plainReason(r.error, roots) });
  }

  rows.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  return { rows, unread };
}

/** <state>/cache/updates/release-check.json, as the release-check job writes it; null when it isn't that. */
export function releaseCheck(value: unknown): UpdateHistory["lastCheck"] {
  const check = value as { checkedAt?: unknown; repos?: unknown } | null;
  const at = iso(check?.checkedAt);
  if (!at || !Array.isArray(check?.repos) || !check.repos.every((r) => r && typeof r === "object")) return null;
  return { at, ok: check.repos.every((r: { fetchError?: unknown }) => !r.fetchError) };
}
