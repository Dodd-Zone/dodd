// Where what waits is decided: the one item in Review, or the list of its kind where there are several.

import { currentReviewId } from "@/lib/review-queue";

/** What of the queue's address goes along to an item's own page and back: its filter. And the open part of the item, which stays there. */
const FILTER = ["q", "kind", "project"], PARTS = ["pane", "file"];
const kept = (query: URLSearchParams, names: readonly string[]) => {
  const words = new URLSearchParams([...query].filter(([name]) => names.includes(name))).toString().replace(/%2C/g, ",");
  return words && `?${words}`;
};

/** The page of one item: /review/<kind>/<id>, from "<kind>:<id>". The id is one part of the address, because it can hold "/", "//" and "#" itself. */
export function itemHref(id: string, query = new URLSearchParams()): string {
  const at = id.indexOf(":");
  return `/review/${id.slice(0, at)}/${encodeURIComponent(id.slice(at + 1))}${kept(query, [...FILTER, ...PARTS])}`;
}
/** The last decision about an item, in the history. */
export const historyHref = (id: string) => `/review?${new URLSearchParams({ tab: "history", item: id })}`;
/** The page of a round of questions, which has no panel beside the queue. */
const ROUND = /^round:(R-[0-9a-z]+)$/;
/** The address of Review for one whose `item` is written as 0.65.0 wrote it, with the rest kept, and the page of a round of questions that isn't asked for in the history; null when it needs no change. */
export function renamedItem(query: URLSearchParams): string | null {
  const item = query.get("item"), now = item && currentReviewId(item);
  const round = ROUND.exec(now ?? "")?.[1];
  if (round && query.get("tab") !== "history") return `/review/round/${round}`;
  if (!now || now === item) return null;
  const next = new URLSearchParams(query);
  next.set("item", now);
  return `/review?${next.toString().replace(/%2C/g, ",")}`;
}
/** The queue, with the filter that an item's page was opened from. */
export const queueHref = (query: URLSearchParams) => `/review${kept(query, FILTER)}`;

export function reviewHref(kind: "candidate" | "lesson" | "feedback", ids: readonly string[] = []): string {
  return `/review?${new URLSearchParams({ kind, ...(ids.length === 1 ? { item: `${kind}:${ids[0]}` } : {}) })}`;
}
