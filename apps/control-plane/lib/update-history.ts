// The list of past updates (GET /api/install/history), made of the receipts ops/scripts/update.mjs (the
// dashboard's button and `dodd update`) and upgrade.mjs (the terminal) already keep. Pure: the reads are in
// lib/data/update-history.ts. One row per attempt, with its last state.

import { createHash } from "node:crypto";
import { feedReleaseRows, type FeedReceipt } from "@dodd/tasks/feed";
import { isStep, kindOf, stillRuns, type AttemptKind } from "./update-steps";

export type UpdateOutcome = "updated" | "failed" | "rolled-back" | "rollback-incomplete" | "restarted" | "blocked" | "running" | "stopped" | "unknown";
export interface UpdateChange { name: string; from: string | null; to: string | null }
export interface UpdateHistoryRow {
  id: string;
  at: string;
  /** "dashboard": the one-click updater, also when `dodd update` started it. "terminal": upgrade.mjs by itself. */
  by: "dashboard" | "terminal";
  /** A restart installs nothing. "either": it failed before it was known which of the two it was. */
  kind: AttemptKind;
  outcome: UpdateOutcome;
  /** What moved, or was planned to: "core" or a pack's name. */
  what: UpdateChange[];
  /** A sentence of ours, or null: nothing of a receipt's text is shown. */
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
  /** From the updater's status file: the step that the page's alert speaks of, so it counts as the attempt's last. */
  last?: true;
  receipt: FeedReceipt & { error?: unknown; blockers?: unknown; unfinalized?: unknown };
}
export interface UpdateReceipts {
  /** <state>/updates/history: one file for each step of a dashboard attempt. */
  updater: StoredReceipt[];
  /** The updater's status file is there and can't be used, so nobody can say whether an update runs. */
  statusUnread?: boolean;
  /** <state>/upgrades: one file for each run of upgrade.mjs. */
  cli: StoredReceipt[];
}

const HELD = "A running program or another installer was in the way.";
/** What an updater's error means: our sentence, then fixed parts of the writers' own (update.mjs, upgrade.mjs and
 *  their libraries in ops/scripts; the codes are Node's). The most serious comes first and the first match counts.
 *  The self-test fails when no writer says a part any more. */
export const REASONS: readonly (readonly [string, ...string[]])[] = [
  ["The update failed, and the previous version's dashboard doesn't show its pages either.", "previous dashboard did not show its pages either"],
  ["The update failed, and the way back did not finish. Its record says how to recover.",
    "rollback did not finish", "its rollback was refused", "recovery did not finish", "previous release did not start either", "nothing was rolled back"],
  ["The rollback left files that a migration had changed. They have to be restored or kept.", "changed since the migration ran", "left files a migration changed"],
  ["An unfinished update is left over and has to be recovered.", "could not be abandoned", " --recover --ws "],
  ["The new dashboard didn't show its pages, so the previous version runs again.", "did not show its pages, so the previous version runs again"],
  ["The update was interrupted, so the previous version runs again.", "), so the previous version runs again"],
  ["The dashboard started again, but it doesn't show its pages.", "the dashboard did not show its pages: "],
  ["The dashboard did not start again.", "restart failed: "],
  ["The new release did not start, so the previous one runs again.", "the new release did not start: "],
  ["The workspace's migrations failed.", "workspace migrations exited"],
  ["The releases were installed, but the check afterwards found problems.", "doctor exited "],
  ["The core or a pack has changes of its own, or is on another branch.", "uncommitted changes in ", ", not main", "does not contain: push them"],
  ["Git could not read the core or a pack, so nothing was changed.", "has uncommitted changes is not known: git status failed", "could not be read, so what it needs from you is not known"],
  ["A pack does not fit the new release, the pack lock or its install folder.",
    "Pack version selection", "Pack range preflight", "in dodd.packs.lock.json and would move", "the pack lock cannot follow", "dodd.packs.lock.json is invalid",
    "is not in the versions layout", "at its registered install link", "gate does not accept the planned selection"],
  ["The releases could not be fetched.", "could not fetch the releases", "could not list the release artifacts", "could not list the release tags", "no release tags", "could not reach ",
    "run again to resume", "GitHub's API rate limit was reached", "GitHub refused the token"],
  ["The new release could not be installed or did not pass its check.", "pnpm install failed", "ensure-native failed", "This checkout requires pnpm",
    "could not run pnpm", "Dodd MCP server did not start", "does not verify after the install", "does not match its release"],
  [HELD, "run from the checkouts being upgraded", "still listens on port",
    "Workspace has a live launcher on port", "another install, update or rollback runs in", "the versions folder changed since this update was prepared",
    "cannot be moved aside", "launch adapter refused stop", "stop-running.mjs exited", "stop-running.ps1 exited", "EPERM: operation not permitted", "EBUSY: resource busy"],
  ["The update was rolled back: the previous release is in place.", "Rolled back: the previous release set is back in place"],
];
const UNFINALIZED = "The new release runs, but the update was not finalized. Its record has the details.";
const OTHER: Partial<Record<UpdateOutcome, string>> = {
  failed: "The update failed.", "rolled-back": "The update was rolled back.", "rollback-incomplete": "The rollback did not finish.", blocked: "The update could not start.",
};
const ATTEMPT: Record<AttemptKind, string> = { update: "The update", restart: "The restart", either: "The update or restart" };
function reasonFor(error: unknown, outcome: UpdateOutcome, kind: AttemptKind): string | null {
  if (!error) return null;
  const known = typeof error === "string" ? REASONS.find(([, ...parts]) => parts.some((part) => error.includes(part))) : undefined;
  return known?.[0] ?? `${OTHER[outcome] ?? "The update reported a problem."} Its record has the details.`.replace("The update", ATTEMPT[kind]);
}

const ENDED = ["updated", "failed", "rolled-back", "rollback-incomplete", "restarted", "blocked"] as const;
/** Nothing was to be installed, or the person said no: no update was attempted. */
const NOTHING = ["up-to-date", "cancelled"];

const UNREAD = {
  damaged: { updater: "The record of an update from the dashboard can't be read.", cli: "The record of an update from the terminal can't be read." },
  unknown: { updater: "The record of an update from the dashboard has a state this version doesn't know.", cli: "The record of an update from the terminal has a state this version doesn't know." },
};
export const UPDATE_SOURCE = { updater: "updates", cli: "upgrades" } as const;

const iso = (v: unknown): string | null => { const ms = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
/** A pack's name as it is shown: the letters of a pack id, and the spaces a folder name may hold. */
const NAME = /^[a-z0-9][a-z0-9 -]{0,63}$/;
const version = (v: unknown): string | null => (typeof v === "string" && /^\d{1,9}\.\d{1,9}\.\d{1,9}(-[0-9A-Za-z.-]{1,32})?$/.test(v) ? v : null);
const text = (v: unknown) => (typeof v === "string" ? v : undefined);
/** What names an attempt in the answer: its own id or time where that is one, else a hash of what the receipt says there. */
const idOf = (key: string) => (/^[0-9A-Za-z:.-]{1,64}$/.test(key) ? key : createHash("sha256").update(key).digest("hex").slice(0, 16));
/** What names an attempt of the dashboard among its receipts. */
const keyOf = (r: { attempt?: string; startedAt?: string; at?: string }) => r.attempt ?? r.startedAt ?? r.at!;
/** The row of the attempt that a status file is about: the updater's, and that of upgrade.mjs, whose receipt lies beside its log. */
export const dashboardRow = (status: { attempt?: string; startedAt?: string; at?: string }): string => `dashboard:${idOf(keyOf(status))}`;
export const terminalRow = (log: string): string => `terminal:${receiptOf(log).replace(/\.json$/, "")}`;
export const receiptOf = (log: string): string => `${log.split(/[\\/]/).at(-1)!.replace(/\.log$/, "")}.json`;
/** The receipt with each value of its kind, so that no damaged one makes this list, or the Feed's rule, throw. */
function clean({ file, last, receipt: r }: StoredReceipt): StoredReceipt {
  const releases = (list: FeedReceipt["before"]) => list?.map((c) => ({ name: c.name, version: text(c.version) ?? null }));
  return { file, ...(last ? { last } : {}), receipt: { ...r, attempt: text(r.attempt), startedAt: text(r.startedAt), parentAttempt: text(r.parentAttempt), what: r.what?.map((w) => text(w) ?? ""), before: releases(r.before), after: releases(r.after) } };
}
/** `<stamp>-<pid>-<n>.json`: the updater numbers the steps of one attempt. */
const step = (file: string) => Number(/-(\d+)\.json$/.exec(file)?.[1] ?? 0);

/** "core 0.1.0 -> 0.2.0", as the updater writes it. */
const planned = (what: string[]): UpdateChange[] => what.flatMap((w) => {
  const m = /^(.+) (\S+) -> (\S+)$/.exec(w);
  return m && NAME.test(m[1]!) ? [{ name: m[1]!, from: version(m[2]), to: version(m[3]) }] : [];
});
/** What a terminal run left different from what it found. */
const moved = (r: FeedReceipt): UpdateChange[] => (r.after ?? []).flatMap((a) => {
  const from = version(r.before?.find((b) => b.name === a.name)?.version);
  const to = version(a.version);
  return NAME.test(a.name) && to && to !== from ? [{ name: a.name, from, to }] : [];
});

/** Every attempt on record, newest first, and what of the receipts couldn't be used. */
export function updateHistoryRows(receipts: UpdateReceipts, now = Date.now()): { rows: UpdateHistoryRow[]; unread: UpdateHistoryUnread[] } {
  const rows: UpdateHistoryRow[] = [];
  const unread: UpdateHistoryUnread[] = [];
  const cannot = (kind: keyof typeof UNREAD, source: "updater" | "cli") => {
    const reason = UNREAD[kind][source];
    if (!unread.some((u) => u.reason === reason)) unread.push({ source: UPDATE_SOURCE[source], reason });
  };
  const stored = { updater: receipts.updater.map(clean), cli: receipts.cli.map(clean) };
  const usable = (source: "updater" | "cli") => stored[source].flatMap(({ file, last, receipt }) => {
    const at = iso(receipt.at);
    if (!at || typeof receipt.state !== "string") {
      cannot("damaged", source);
      return [];
    }
    return [{ file, last: Boolean(last), receipt, at, state: receipt.state }];
  });

  const attempts = new Map<string, ReturnType<typeof usable>>();
  for (const record of usable("updater")) {
    const key = keyOf(record.receipt);
    attempts.set(key, [...(attempts.get(key) ?? []), record]);
  }
  // Which finished update counts is the Feed's rule: a terminal run that was a step of a dashboard one has no row.
  const counted = new Set(feedReleaseRows([...stored.updater, ...stored.cli].map((s) => s.receipt)).map((row) => row.id));

  for (const [key, records] of attempts) {
    // By the step's number: the clock may be set back between two steps.
    records.sort((a, b) => Number(a.last) - Number(b.last) || step(a.file) - step(b.file) || a.at.localeCompare(b.at));
    const last = records.at(-1)!;
    if (NOTHING.includes(last.state)) continue;
    // Only the attempt of the updater's status file can be at work: the page's alert and its buttons go by that file, too.
    const outcome = ENDED.find((s) => s === last.state) ?? (isStep(last.state) ? (!stillRuns(last.at, now) ? "stopped" : last.last ? "running" : receipts.statusUnread ? "unknown" : "stopped") : null);
    if (!outcome) {
      cannot("unknown", "updater");
      continue;
    }
    const r = last.receipt;
    const what = [...records].reverse().find((x) => x.receipt.what?.length)?.receipt.what ?? [];
    // An older updater wrote no `what`, and only an update ends in these.
    const kind = outcome === "restarted" ? "restart" : what.length || ["updated", "rolled-back", "rollback-incomplete"].includes(outcome) ? "update" : kindOf(records.find((x) => x.receipt.what)?.receipt.what);
    const held = outcome === "blocked" && Array.isArray(r.blockers) && r.blockers.length > 0;
    rows.push({
      id: `dashboard:${idOf(key)}`, at: last.at, by: "dashboard", kind, outcome, what: planned(what),
      reason: held ? HELD : reasonFor(r.error, outcome, kind) ?? (r.unfinalized ? UNFINALIZED : null),
    });
  }

  for (const { file, receipt: r, at, state } of usable("cli")) {
    if (NOTHING.includes(state)) continue;
    if (state !== "updated" && state !== "failed") {
      cannot("unknown", "cli");
      continue;
    }
    if (state === "updated" ? !counted.has(`release:cli:${at}`) : attempts.has(String(r.parentAttempt))) continue;
    rows.push({ id: `terminal:${file.replace(/\.json$/, "")}`, at, by: "terminal", kind: "update", outcome: state, what: moved(r), reason: reasonFor(r.error, state, "update") });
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
