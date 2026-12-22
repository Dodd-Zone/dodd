// "Back" in the phone's top bar: the page before, when it was one of this dashboard's, else the page above this one.
// The page before is read from the Navigation API, as in lib/use-detail-param.ts; a browser without it follows the link.
// Pinned by scripts/page-frame.selftest.ts.

import type { Entry, NavigationLike } from "@/lib/use-detail-param";

/** The entry Back returns to, or null when there is none in this app (a page opened from a message or a bookmark). */
export function pageBefore(nav: NavigationLike | undefined, here: string): Entry | null {
  const entries = nav?.entries() ?? [];
  const page = (url: string | null | undefined) => (url ? url.split("#")[0] : null);
  // A jump link ("#ts-statuses") adds an entry of the page it is on: to return to one would look like a dead button.
  let i = (nav?.currentEntry?.index ?? 0) - 1;
  while (i >= 0 && page(entries[i]?.url) === page(here)) i--;
  const entry = entries[i];
  if (!entry?.url) return null;
  const [prev, now] = [new URL(entry.url), new URL(here)];
  // An /api/ answer is not a page.
  if (prev.origin !== now.origin || prev.pathname.startsWith("/api/")) return null;
  // Of a page with jumps, the entry it was opened by: Next may not draw one that a "#" link made.
  while (i > 0 && page(entries[i - 1]?.url) === page(entry.url)) i--;
  return entries[i]!;
}

/** Go to the page before and say which one it is, or null: the caller's link then does its own work. */
export function goBack(): string | null {
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  const entry = pageBefore(nav, window.location.href);
  if (!nav || !entry) return null;
  // By its key, not history.back(): a second tap before the first lands asks for the same entry again.
  const going = nav.traverseTo(entry.key);
  going.committed.catch(() => {});
  going.finished.catch(() => {});
  return entry.url;
}
