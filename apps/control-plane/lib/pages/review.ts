// The loaders of the Review page: everything that waits for a decision, in one list, and one item of it in full.
// Both only read (lib/data/review-queue.ts, lib/data/review-item.ts). Pinned by scripts/review-page.selftest.ts.

import { createHash } from "node:crypto";
import type { CleanHtml } from "@dodd/ui/document/html";
import { loadReviewItem } from "@/lib/data/review-item";
import { loadReviewQueue } from "@/lib/data/review-queue";
import { renderMarkdown } from "@/lib/markdown";
import { KIND_NAMES, type ReviewEvidence, type ReviewFile, type ReviewItemView, type ReviewNotice, type ReviewOwnerAction, type ReviewQueue, type ReviewQueueItem, type ReviewTarget } from "@/lib/review-queue";
import { pageLoader, type PageError } from "./page-view";
import { recordLoader } from "./record-view";

/** `waiting`: it can be decided now, and only these are counted. `later`: it waits, but nothing can be chosen yet. */
export type ReviewGroup = "waiting" | "later" | "held" | "owner";
export type ReviewRow =
  | { group: Exclude<ReviewGroup, "owner">; id: string; item: ReviewQueueItem }
  | { group: "owner"; id: string; item: null; action: ReviewOwnerAction };

export interface ReviewPage {
  /** Each group oldest first, as the queue has it. */
  rows: ReviewRow[];
  notices: ReviewNotice[];
  /** What waits may be more than the rows, because a kind of it can't be read. */
  atLeast: boolean;
}

/** The rows of a queue, and what could not be read, by the name of its kind. */
export function reviewRows(queue: ReviewQueue): ReviewPage & { partial: PageError[]; counts: { waiting: number } } {
  const rows: ReviewRow[] = [
    ...queue.items.map((item): ReviewRow => ({ group: item.decidable ? "waiting" : "later", id: item.id, item })),
    ...queue.held.map((item): ReviewRow => ({ group: "held", id: item.id, item })),
    ...queue.ownerActions.map((action, i): ReviewRow => ({ group: "owner", id: `owner:${action.roadmap.slug}:${i}`, item: null, action })),
  ];
  const name = (source: ReviewQueue["unread"][number]["source"]) => (source === "roadmap" ? "Owner actions of roadmaps" : source === "project" ? "Projects of these items" : KIND_NAMES[source][1]);
  return { rows, notices: queue.notices, atLeast: queue.partial, partial: queue.unread.map((u) => ({ name: name(u.source), reason: u.reason })), counts: { waiting: queue.count } };
}

export const loadReviewPage = pageLoader("Review", { rows: [], notices: [], atLeast: false } as ReviewPage, async () => reviewRows(await loadReviewQueue()));

type Waiting = Extract<ReviewItemView, { status: "waiting" }>;
export interface OpenedItem {
  /** null: it was decided before it was opened here. */
  item: ReviewQueueItem | null;
  /** `at`: null when the store keeps no time. */
  decided: { at: string | null } | null;
  /** The whole text in its store's words. */
  text: CleanHtml | null;
  evidence: ReviewEvidence;
  facts: Waiting["facts"];
  texts: Waiting["texts"];
  changes: Waiting["changes"];
  remark: string | null;
  revision: Waiting["revision"];
  files: ReviewFile[];
  targets: ReviewTarget[];
  /** Changes with everything that somebody reads here before a decision, and with every state a decision is bound to. */
  shown: string;
}

const NOTHING: Omit<OpenedItem, "item" | "decided"> = { text: null, evidence: { references: [], sessions: [] }, facts: [], texts: [], changes: [], remark: null, revision: [], files: [], targets: [], shown: "" };

/** The revision on the page. Not in it: the id of one click, which is new with every reading; who asked and since when; the note of the
 *  owner, which changes nothing in the item; and the targets, of which each carries a digest of its own. */
function revisionOf({ item, summary, evidence, facts, texts, changes, revision, files }: Waiting): string {
  const { askedBy: _asked, waitingSince: _since, changesAsked: _note, ...read } = item;
  return createHash("sha256").update(JSON.stringify([read, summary, evidence, facts, texts, changes, revision, files], (key, value: unknown) => (key === "request_id" ? undefined : value))).digest("hex");
}

/** One item, or null where nothing waits under this address and nothing says that it was decided. */
export const loadOpenedItem = recordLoader<OpenedItem>("This item", async (id) => {
  const view = await loadReviewItem(id);
  if (view.status === "unknown") return null;
  if (view.status === "unread") throw new Error(view.reason);
  if (view.status === "decided") return { ...NOTHING, item: null, decided: { at: view.decidedAt } };
  return {
    item: view.item, decided: null, text: view.summary === null ? null : renderMarkdown(view.summary),
    evidence: view.evidence, facts: view.facts, texts: view.texts, changes: view.changes, remark: view.remark, revision: view.revision, files: view.files, targets: view.mergeTargets, shown: revisionOf(view),
  };
});
