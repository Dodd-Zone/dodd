// "Back" in the phone's top bar: the page before, when it was one of this dashboard's, else the page above this one.
// The page before is read from the Navigation API, as in lib/use-detail-param.ts; a browser without it follows the link.
// Pinned by scripts/page-frame.selftest.ts.

import type { Entry, NavigationLike } from "@/lib/use-detail-param";

/** The entry Back returns to, or null when there is none in this app (a page opened from a message or a bookmark). */
export function pageBefore(nav: NavigationLike | undefined, here: string): Entry | null {
  const entry = nav?.entries()[(nav.currentEntry?.index ?? -1) - 1];
  if (!entry?.url) return null;
  const [prev, now] = [new URL(entry.url), new URL(here)];
  // An /api/ answer is not a page, and the same address again would look like a dead button.
  return prev.origin !== now.origin || prev.pathname.startsWith("/api/") || prev.href === now.href ? null : entry;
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
