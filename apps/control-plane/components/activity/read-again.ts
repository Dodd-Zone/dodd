import type { FeedPage } from "@/lib/pages/feed";
import { filtersOf, MOST } from "@/lib/pages/feed-words";

/** The most rows that one visit to the page holds: what a read brings, and as many that new ones pushed out of it. */
export const KEPT = 2 * MOST;

/**
 * What is shown after the page was read again: `next`, and below it the rows of `shown` that new ones pushed out at its end, because somebody
 * may be reading them. Null where other events may be missing between the two: that many came at once.
 */
export function readAgain<V extends FeedPage>(shown: V | null, next: V): V | null {
  const last = next.rows.at(-1);
  if (!shown?.rows.length || !next.more || !last || filtersOf(shown.read) !== filtersOf(next.read)) return next;
  const times = new Map(next.rows.map((r) => [r.id, r.at]));
  if (!shown.rows.some((r) => times.get(r.id) === r.at)) return null;
  const pushedOut = shown.rows.filter((r) => !times.has(r.id) && (r.at < last.at || (r.at === last.at && r.id < last.id)));
  return pushedOut.length ? { ...next, rows: [...next.rows, ...pushedOut].slice(0, KEPT) } : next;
}
