// The loaders of Review's History tab: everything that was decided, newest first, and one decision in full. Both only read
// (lib/data/review-history.ts). Pinned by scripts/review-history.selftest.ts and e2e/specs/38-review-history.spec.mjs.

import type { CleanHtml } from "@dodd/ui/document/html";
import { loadReviewHistory, loadReviewHistoryItem } from "@/lib/data/review-history";
import { renderMarkdown } from "@/lib/markdown";
import { keyed, LOAD_LIMIT, readKey, type ReviewHistoryItem, type ReviewHistoryRow } from "@/lib/review-history";
import { KIND_NAMES, type ReviewFile } from "@/lib/review-queue";
import { visible } from "@/lib/unseen";
import { pageLoader } from "./page-view";
import { recordLoader } from "./record-view";

/** `key`: the name of this one decision in the address. */
export type HistoryRow = ReviewHistoryRow & { key: string };
export interface HistoryPage {
  rows: HistoryRow[];
  /** All decisions, where there are more than the rows. */
  of: number | null;
}

export const loadHistoryPage = pageLoader("History", { rows: [], of: null } as HistoryPage, async () => {
  const { rows, all, unread } = await loadReviewHistory({ limit: LOAD_LIMIT });
  return { rows: keyed(rows), of: all > rows.length ? all : null, partial: unread.map((u) => ({ name: KIND_NAMES[u.source][1], reason: u.reason })) };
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

/** One decision, or null where nothing that was decided has this name. */
export const loadDecidedItem = recordLoader<DecidedItem>("This decision", async (key) => {
  const { id, decidedAt } = readKey(key), found = await loadReviewHistoryItem(id, decidedAt);
  if (!found) return null;
  const { summary, files, ...item } = found;
  return { ...item, text: summary === null ? null : renderMarkdown(summary), files: (files ?? []).map(fileOf) };
});
