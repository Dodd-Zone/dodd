// The loaders of Review's History tab: everything that was decided, newest first, the last of it, and one decision in full. They only read
// (lib/data/review-history.ts). Pinned by scripts/review-history.selftest.ts and e2e/specs/38-review-history.spec.mjs.

import { ROUND_LIMITS } from "@dodd/tasks/round-model";
import type { CleanHtml } from "@dodd/ui/document/html";
import { loadReviewHistory, loadReviewHistoryItem, receiptKey, rowWith } from "@/lib/data/review-history";
import { renderMarkdown } from "@/lib/markdown";
import { keyed, LOAD_LIMIT, readKey, wholeWords, type ReviewHistoryItem, type ReviewHistoryRow } from "@/lib/review-history";
import { KIND_NAMES, type ReviewFile } from "@/lib/review-queue";
import { visible } from "@/lib/unseen";
import { pageLoader } from "./page-view";
import { recordLoader } from "./record-view";

/** `key`: the name of this one decision in the address. `words`: its title and detail whole, for the search, where the row has them cut. */
export type HistoryRow = ReviewHistoryRow & { key: string; words: string | null };
export interface HistoryPage {
  rows: HistoryRow[];
  /** All decisions, where there are more than the rows. */
  of: number | null;
}

async function newest(limit: number) {
  const { rows, all, unread } = await loadReviewHistory({ limit });
  const words = rows.map(wholeWords);
  return { all, rows: keyed(rows).map((r, i): HistoryRow => ({ ...r, words: words[i]! })), partial: unread.map((u) => ({ name: KIND_NAMES[u.source][1], reason: u.reason })) };
}
export const loadHistoryPage = pageLoader("History", { rows: [], of: null } as HistoryPage, async () => {
  const { rows, all, partial } = await newest(LOAD_LIMIT);
  return { rows, of: all > rows.length ? all : null, partial };
});

export type RecentDecisions = Pick<HistoryPage, "rows">;
const LAST = 5;
/** The last few, under what waits. A round that is answered in part stands there already, so it isn't told twice. */
export const loadRecentDecisions = pageLoader("The last decisions", { rows: [] } as RecentDecisions, async () => {
  const { rows, partial } = await newest(LAST + ROUND_LIMITS.waiting);
  return { rows: rows.filter((r) => !r.waits).slice(0, LAST), partial };
});

export interface DecidedItem extends Omit<ReviewHistoryItem, "summary" | "files"> {
  text: CleanHtml | null;
  files: ReviewFile[];
}

/** A longer text would hold up the page. */
const MOST = 300_000;
/** A file as it was before and after, as the panel of a waiting item has it. */
function fileOf({ path, before, after }: NonNullable<ReviewHistoryItem["files"]>[number]): ReviewFile {
  const long = Math.max(before?.length ?? 0, after?.length ?? 0) > MOST, [was, is] = [before, after].map((text) => (text === null || long ? null : visible(text)));
  return { path: visible(path), line: 1, before: was!, proposed: is!, holds: null, cut: false, fault: long ? "It is too long to show here." : null, note: !long && was !== null && was === is ? "Only line endings changed." : null };
}

/** What stood before a receipt's id in the History of 0.65.0. */
const RECEIPT = "activation-receipt:";
/** Where such a link leads now; null for any other address, and where the panel has to say why it can't be told. */
export function receiptHref(query: URLSearchParams): string | null {
  const item = query.get("item");
  if (!item?.startsWith(RECEIPT)) return null;
  let key: string | null = null;
  try {
    key = receiptKey(item.slice(RECEIPT.length));
  } catch { /* loadDecidedItem says it */ }
  const next = new URLSearchParams(query);
  next.set("tab", "history");
  next.set("item", key ?? item);
  return key || query.get("tab") !== "history" ? `/review?${next}` : null;
}

/** Where an item leads that was approved together with others, or as a lesson candidate, and so has no entry of its own; null for any other address. */
export function sharedHref(query: URLSearchParams): string | null {
  const item = query.get("tab") === "history" && query.get("item"), row = item && rowWith(item);
  if (!row) return null;
  const next = new URLSearchParams(query);
  next.set("item", row);
  return `/review?${next}`;
}

/** One decision, or null where nothing that was decided has this name. */
export const loadDecidedItem = recordLoader<DecidedItem>("This decision", async (asked) => {
  const key = asked.startsWith(RECEIPT) ? receiptKey(asked.slice(RECEIPT.length)) : asked;
  if (!key) return null;
  const { id, decidedAt } = readKey(key), found = await loadReviewHistoryItem(id, decidedAt);
  if (!found) return null;
  const { summary, files, ...item } = found;
  return { ...item, text: summary === null ? null : renderMarkdown(summary), files: (files ?? []).map(fileOf) };
});
