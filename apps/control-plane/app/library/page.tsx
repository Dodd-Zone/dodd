// Library (/library) — the markdown vault browser. Rebuilt for issue #5.
//
// What was wrong, and what changed:
//
// 1. THE LANDING STATE WAS EMPTY. The default view came from the first entry
//    in views.yaml, which is `today` — a view that returns nothing for most
//    of the day. Opening the Library showed "Nothing here. Try a different
//    view or clear filters." over an apparently empty sidebar, with 314 items
//    sitting one click away. The default is now `activity` (touched in the
//    last 14 days, chronological), which is populated whenever the workspace
//    is in use. See DEFAULT_VIEW below for why not `reading`.
//
// 2. THE SIDEBAR ASSERTED ZERO WHILE LOADING. Badge counts were fetched with
//    one /api/items request PER VIEW — 13 full scans of the content tier,
//    fired from the browser after hydration, each rendering `0` until it came
//    back. For the first second or two every view read as empty. Sitting next
//    to an empty default view, the page looked dead. Counts now come from one
//    server-side scan (getLibraryData), so there is no interval during which
//    a wrong count is displayed.
//
// 3. THE EMPTY READER TOOK 40% OF THE SCREEN. At 1600px the panes were
//    roughly 280 / 715 / 605, and the reader — showing only a keyboard-
//    shortcut legend until something was selected — permanently held the
//    largest region. The reader pane now exists only when an item is
//    selected; until then the list gets the space.
//
// 4. NOTHING SAID WHAT A ROW WAS. Kind was a 3px colour bar across twelve
//    kinds, so a report, a session, a mission and an ops-job rendered
//    identically; and kind was filterable only by leaving your view for a
//    dedicated one (Labs, Vault, Intel...), which meant "missions touched
//    this week" was unaskable. Kind is now stated on the row and filterable
//    as a facet that composes with the view — see issue #10.
//
// State that belongs in the URL lives in the URL (view, job, tag, kind, item),
// so the server can render the correct page directly and links are shareable.

import { redirect } from "next/navigation";
import { getLibraryData } from "@/lib/data/server";
import { inboxHref } from "@/lib/inbox-notes";
import { LibraryShell } from "@/components/library/LibraryShell";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

// `activity` = anything touched in the last 14 days, chronological.
//
// The alternative was `reading` (unread reports). Rejected deliberately:
// triage-first makes the landing state depend on how diligent the last few
// days were, and it goes empty exactly when the user is most on top of
// things — reintroducing the problem in a subtler form. `activity` reflects
// the workspace rather than the inbox, and it is empty only if genuinely
// nothing has been touched in two weeks.
const DEFAULT_VIEW = "activity";

// The register (Q86, frame 0136) lists every document, newest first: its front
// page is the whole Library. `?layout=feed` is the same list as a day-by-day
// feed, which opens on the recent-activity view as the Library always did.
const REGISTER_VIEW = "all";

export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (key: string): string | undefined => {
    const v = params[key];
    return Array.isArray(v) ? v[0] : v;
  };

  const view = one("view") || (one("layout") === "feed" ? DEFAULT_VIEW : REGISTER_VIEW);
  // The brain-dump list is Work > Inbox now (/inbox). An old link keeps its open note.
  if (view === "inbox") redirect(inboxHref(one("item")));
  const job = one("job") || "";
  const tag = one("tag") || "";
  const kind = one("kind") || "";
  const selected = one("item") || null;

  const data = await getLibraryData(view, { job, tag, kind });

  // One instant for the relative ages ("3m ago") and day groups, so the
  // browser renders the same strings the server sent (see LibraryShell).
  return <LibraryShell data={data} job={job} tag={tag} kind={kind} selectedId={selected} now={Date.now()} />;
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/library", await searchParams);
}
