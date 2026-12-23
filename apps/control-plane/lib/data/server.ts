import "server-only";

import { cache } from "react";
import { frameSent } from "@/lib/frame-sent";
import { timed } from "@/lib/perf";

// Item/Report are imported from scan.ts, which is where they are produced.
// lib/types.ts declares a second, near-identical pair for the client fetch
// layer; the two have already drifted (`metrics` is `unknown` in one and
// `Record<string, unknown> | null` in the other). Unifying them is its own
// cleanup — until then, server code uses the producer's types.
import {
  readItems,
  reportsList,
  loadViewsConfig,
  applyView,
  loadJobsConfig,
  type Item,
  type Report,
} from "@/lib/scan";
// Side effect: applies the workspace display acronyms before any server render.
import "@/lib/workspace-settings";
import "@/lib/content-model";
import { jobsWithState } from "@/lib/jobs";
import { buildInboundFeed, inboundCachedCount, type InboundFeed } from "@/lib/data/inbound";
import { releasesWaiting } from "@/lib/data/install";
import { loadCounts } from "@/lib/data/counts";
import { inboxNotes } from "@/lib/data/tasks";

// The server-side data layer.
//
// Two problems this solves at once, because they were always the same
// problem:
//
//  1. DUPLICATION. Overview used to fetch /api/inbound three times per
//     page load (twice from OverviewView, once from Shell), /api/items
//     twice, and /api/reports twice — every one of them an HTTP request
//     from the browser back into this same process, after hydration.
//
//  2. DISAGREEMENT. Because those were independent fetches with
//     independent failure states, the header strip could render
//     "— unread / — active" while the page body, one line lower,
//     rendered "8 unread reports / 24 active missions". Both were
//     honest about their own fetch. Neither was the truth.
//
// Every source below is wrapped in React's `cache()`, which memoises for
// the duration of a single server render. So a layout and the page it
// wraps can both ask for missions and the work happens once, and — the
// part that actually matters — they cannot get different answers.
//
// Nothing here is a cross-request cache. Freshness of the content tier is
// handled underneath by the mtime-keyed parse cache in doc-cache.ts, which
// invalidates itself correctly no matter who wrote the file.

/** The items, and what of them could not be read: the scan goes on and returns normally. */
export const getItemScan = cache(async () => timed("items scan", () => readItems()));

export const getItems = cache(async (): Promise<Item[]> => (await getItemScan()).items);

export const getReports = cache(async (): Promise<Report[]> => timed("reports scan", () => reportsList()));

/** How long a single source may hold up a server-rendered page.
 *
 *  The inbound feed shells out to `gh` for its GitHub rows. Under
 *  client-side fetching a slow subprocess left one card spinning; under
 *  server rendering it holds the entire page, and a wedged one holds it
 *  forever. A source that cannot answer in time is a failed source, and
 *  the render contract already knows how to show that. */
const SOURCE_TIMEOUT_MS = 8_000;

function withTimeout<T>(source: string, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${source} did not respond within ${SOURCE_TIMEOUT_MS}ms`)),
      SOURCE_TIMEOUT_MS,
    );
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export const getInbound = cache(
  async (): Promise<InboundFeed> => timed("inbound feed", () => withTimeout("inbound feed", buildInboundFeed())),
);

export const getJobs = cache(async () => {
  const config = loadJobsConfig();
  // jobsWithState reads the run-state SQLite store and is synchronous. It
  // throws when the store is cold, locked, damaged or not allowed, and so does
  // this: an empty list would say all is well. A dead run-state must degrade
  // the job cards, not the whole page, so every caller settles this on its own
  // (lib/data/needs-you.ts).
  return { config, states: timed("jobs with state", () => jobsWithState()) };
});

/** Items filtered through a named view from views.yaml. Shares the single
 *  `getItems()` scan rather than re-walking the content tier per view. */
export const getItemsInView = cache(async (viewId: string): Promise<Item[]> => {
  const items = await getItems();
  const view = loadViewsConfig().find((v) => v.id === viewId);
  return view ? applyView(items, view) : [];
});

/** The counts in the shell's status strip.
 *
 *  Derived from the same memoised sources the page bodies read, so the
 *  strip and the body are guaranteed to agree — that guarantee is the
 *  whole point of computing them here rather than in a client hook.
 *
 *  Each count is independently fault-tolerant: one dead source yields
 *  null for its own count and nothing else. Null means "this source
 *  failed" and must be rendered differently from zero. */
export interface ShellSignals {
  unreadReports: number | null;
  activeMissions: number | null;
  /** The notes that wait in the Inbox, as its page lists them. */
  inboxNotes: number | null;
  inboundItems: number | null;
  /** Releases of the core and packs waiting to be installed: the badge of Versions and updates. */
  releasesWaiting: number | null;
  reviewItems: number | null;
  reviewPartial: boolean;
}

// releasesWaiting() runs a few git commands; the layout renders on every route,
// so the count is kept for a minute (release-check fetches tags once a day).
// Null: not known. It is kept as long, so a slow git isn't asked again by every page.
let releasesMemo: { at: number; n: number | null } | null = null;
async function releasesWaitingCount(): Promise<number | null> {
  if (releasesMemo && Date.now() - releasesMemo.at < 60_000) return releasesMemo.n;
  const n = await releasesWaiting().then((r) => r.length, () => null);
  releasesMemo = { at: Date.now(), n };
  return n;
}

// The layout does not wait for the counters: the frame of the page goes first. Much
// of the work behind them is synchronous and holds the one Node process, so they are
// asked only once the frame has been handed to the connection (lib/frame-sent.ts,
// e2e/specs/25-frame-first). The one page that awaits them has a loading boundary,
// so its frame leaves without it; an await outside such a boundary would hold the
// frame back until that guard of frameSent() gives way.
export const getShellSignals = cache(async (): Promise<ShellSignals> => {
  await frameSent();
  // NOTE the asymmetry: the inbound count comes from inboundCachedCount()
  // rather than getInbound(). This function runs in the ROOT LAYOUT, so it
  // executes on every route; calling the full builder made every page —
  // Library, Pulse, Sessions — block on the GitHub `gh`
  // subprocess for a nav badge none of them use.
  const [reports, missions, releases, counts] = await Promise.allSettled([
    getReports(),
    getItemsInView("missions-active"),
    releasesWaitingCount(),
    loadCounts(),
  ]);

  let inboxCount: number | null = null;
  try {
    inboxCount = inboxNotes().length;
  } catch {
    inboxCount = null;
  }

  let inboundItems: number | null = null;
  try {
    inboundItems = inboundCachedCount();
  } catch {
    inboundItems = null;
  }

  return {
    unreadReports:
      reports.status === "fulfilled" ? reports.value.filter((r) => !r.reviewed).length : null,
    activeMissions: missions.status === "fulfilled" ? missions.value.length : null,
    inboxNotes: inboxCount,
    inboundItems,
    releasesWaiting: releases.status === "fulfilled" ? releases.value : null,
    // The rows of the Review page are the same reading: its "Waiting" and these numbers can't disagree.
    reviewItems: counts.status === "fulfilled" ? counts.value.total.waiting.now : null,
    reviewPartial: counts.status === "fulfilled" && counts.value.total.waiting.partial,
  };
});
