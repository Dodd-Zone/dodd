// The Context tab reads what agents are given of the project at once, and the updates to it beside that: listing them takes longest.

import { WORKSPACE_ROOT } from "@/lib/config";
import { openUpdates, readKnowledge, readSource, type ProjectKnowledge, type SourceText } from "@/lib/data/project-context";
import { loadReviewHistory } from "@/lib/data/review-history";
import { readStores } from "@/lib/data/review-queue";
import { renderMarkdown } from "@/lib/markdown";
import { itemHref } from "@/lib/pages/library-fields";
import { pageLoader, type PageError, type PageView } from "@/lib/pages/page-view";
import { recordLoader } from "@/lib/pages/record-view";
import { counted } from "@/lib/pages/words";
import type { ReviewHistoryRow } from "@/lib/review-history";
import { isCounted, reviewItem, updateWaits, type ReviewQueueItem } from "@/lib/review-queue";
import { readReviewInput } from "@/lib/review-reader";
import type { CleanHtml } from "@dodd/ui/document/html";

/** How many decided updates stand under Recent. */
const RECENT = 6;

/** `counts`: under "Waiting on me" and in Review, too (`isCounted`). One that can't be applied any more only waits to be closed. */
export type WaitingUpdate = Pick<ReviewQueueItem, "id" | "title" | "effect" | "waitingSince" | "state"> & { counts: boolean };
export type DecidedUpdate = Pick<ReviewHistoryRow, "id" | "title" | "outcome" | "decidedBy" | "decidedAt">;
export interface Updates { waiting: WaitingUpdate[]; decided: DecidedUpdate[]; /** All that were decided, and whether there may be more. */ total: number; atLeast: boolean }
export interface ContextView extends Omit<ProjectKnowledge, "unread"> {
  query: string;
  wholeWord: boolean;
  updates: Promise<PageView<Updates>>;
}

/** Why it can't be applied, or what Apply does. What Decline does is said at its button, and a row has none. */
const forRow = (effect: string) => effect.replace(/\s*Closes it for good.*$/s, "");

/** Updates that wait, of this project. */
async function waitingOf(key: string): Promise<{ items: (WaitingUpdate & { paths: string[] })[]; unread: PageError[] }> {
  const { records, unread } = await readStores("update", { shared: readReviewInput(WORKSPACE_ROOT, openUpdates(WORKSPACE_ROOT)) });
  let damaged = 0;
  const items = records.flatMap((r) => {
    if (r.kind !== "update" || !updateWaits(r.record.update)) return [];
    try {
      const item = reviewItem(r), { id, effect, waitingSince, state } = item;
      // On the project's own page the reason says enough; Review asks "Apply … to the knowledge of ATLAS?".
      return item.project === key ? [{ id, title: r.record.update.reason, effect: forRow(effect), waitingSince, state, counts: isCounted(item), paths: r.record.update.paths }] : [];
    } catch {
      damaged += 1; // One damaged record must not hide the others.
      return [];
    }
  }).sort((a, b) => (a.waitingSince ?? "").localeCompare(b.waitingSince ?? ""));
  const reasons = unread.filter((u) => !u.elsewhere).map((u) => u.reason);
  if (damaged) reasons.push(`${counted(damaged, "knowledge update")} can't be read. Whose isn't known.`);
  return { items, unread: reasons.map((reason) => ({ name: "Waiting updates", reason })) };
}

const loadUpdates = pageLoader("The updates", { waiting: [], decided: [], total: 0, atLeast: false } as Updates, async (key: string) => {
  const [waiting, history] = await Promise.all([waitingOf(key), loadReviewHistory({ kind: ["update"], project: [key], limit: RECENT })]);
  const past = history.unread.filter((u) => u.source === "update").map(({ reason }) => ({ name: "Decided updates", reason }));
  return {
    waiting: waiting.items.map(({ paths: _, ...item }) => item),
    decided: history.rows.map(({ id, title, outcome, decidedBy, decidedAt }) => ({ id, title, outcome, decidedBy, decidedAt })), total: history.total, atLeast: past.length > 0,
    partial: [...waiting.unread, ...past],
  };
});

/** The address: `q` and `word=1`. The open source (`item`) and how it is shown (`view=raw`) are read by the panel. */
export const loadContext = pageLoader("The context", {} as ContextView, (key: string, address: string) => {
  const at = new URLSearchParams(address), query = (at.get("q") ?? "").trim(), wholeWord = at.get("word") === "1";
  const { unread, ...knowledge } = readKnowledge(WORKSPACE_ROOT, key, { query, wholeWord });
  return { ...knowledge, query, wholeWord, updates: loadUpdates(key), partial: unread };
});

export interface OpenedSource extends Omit<SourceText, "body"> {
  html: CleanHtml | null;
  /** The updates that wait and change this file. */
  waiting: WaitingUpdate[];
}

export const loadSource = (key: string) => recordLoader<OpenedSource>("This source", async (id) => {
  const source = readSource(WORKSPACE_ROOT, key, id);
  if (!source) return null;
  const { body, ...rest } = source;
  const { items, unread } = await waitingOf(key);
  const file = source.library && source.path.slice("content/".length);
  return {
    ...rest, html: source.why ? null : renderMarkdown(body, { itemHref }), partial: unread,
    waiting: items.flatMap(({ paths, ...item }) => (file && paths.includes(file) ? [item] : [])),
  };
});
