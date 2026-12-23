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
  itemsList,
  reportsList,
  loadViewsConfig,
  applyView,
  loadJobsConfig,
  type Item,
  type Report,
  type View,
  type TagCount,
} from "@/lib/scan";
// Side effect: applies the workspace display acronyms before any server render.
import "@/lib/workspace-settings";
import "@/lib/content-model";
import { jobsWithState } from "@/lib/jobs";
import { buildInboundFeed, inboundCachedCount, type InboundFeed } from "@/lib/data/inbound";
import { releasesWaiting } from "@/lib/data/install";
import { loadCounts } from "@/lib/data/counts";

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

export const getItems = cache(async (): Promise<Item[]> => timed("items scan", () => itemsList()));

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
  // throws when the store is cold or locked; a dead run-state must degrade
  // the job cards, not the whole page.
  let states: ReturnType<typeof jobsWithState> = [];
  try {
    states = timed("jobs with state", () => jobsWithState());
  } catch {
    states = [];
  }
  return { config, states };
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
  inboundItems: number | null;
  /** Releases of the core and packs waiting to be installed: the Dodd status badge. */
  releasesWaiting: number | null;
  reviewItems: number | null;
  reviewPartial: boolean;
}

// releasesWaiting() runs a few git commands; the layout renders on every route,
// so the count is kept for a minute (release-check fetches tags once a day).
let releasesMemo: { at: number; n: number } | null = null;
async function releasesWaitingCount(): Promise<number> {
  if (releasesMemo && Date.now() - releasesMemo.at < 60_000) return releasesMemo.n;
  const n = (await releasesWaiting()).length;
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
    inboundItems,
    releasesWaiting: releases.status === "fulfilled" ? releases.value : null,
    // The rows of the Review page are the same reading: its "Waiting" and these numbers can't disagree.
    reviewItems: counts.status === "fulfilled" ? counts.value.total.waiting.now : null,
    reviewPartial: counts.status === "fulfilled" && counts.value.total.waiting.partial,
  };
});

// ---------------------------------------------------------------- Library

export interface LibraryViewRow {
  id: string;
  name: string;
  description?: string;
  /** Rail heading. Absent for views that are not railed. */
  group?: string;
  total: number;
  unread: number;
}

/** One kind facet chip: how many items of this kind are in the current view
 *  (after job/tag filtering, before the kind filter itself). */
export interface LibraryKindCount {
  kind: string;
  count: number;
}

/** A tag, plus what it discriminates.
 *
 *  `jobTag` marks a tag that occurs almost exclusively on scheduled-job
 *  reports — `briefing`, `meeting-notes`, `slack-digest`. Those are written by
 *  the job, so they carry no information a reader did not already have from the
 *  job column, and being the most frequent tags in the workspace they occupied
 *  the whole cloud when it was ranked by raw count. */
export interface LibraryTag extends TagCount {
  jobTag: boolean;
}

export interface LibraryData {
  /** Railed views, in config order, carrying their group heading. */
  views: LibraryViewRow[];
  tags: LibraryTag[];
  /** Kind facet for the current view. */
  kinds: LibraryKindCount[];
  /** The items for the currently selected view, already filtered. */
  items: Item[];
  /** Jobs, for the list's job filter. */
  jobs: { id: string; name: string }[];
  activeView: string;
  /** Set when the active view is not in the rail (a kind-shorthand view, or an
   *  unknown id) — the list says so rather than leaving the rail with no
   *  active entry and no explanation. */
  offRailView: LibraryViewRow | null;
}

/** A tag counted as a job label once this share of its uses are on reports. */
const JOB_TAG_REPORT_SHARE = 0.9;

/** Everything the Library page needs, from ONE content scan.
 *
 *  The previous Library fetched this as 13+ separate HTTP requests from the
 *  browser: /api/views, /api/tags, /api/jobs, one /api/items for the list,
 *  and then ANOTHER /api/items per view purely to size the sidebar badges —
 *  each of those a full walk of the content tier. Two consequences, and the
 *  second is worse than the first:
 *
 *   - Cost: 14 full scans of 314 documents to render one page.
 *   - Correctness: every badge rendered `0` until its own request came back,
 *     so for the first second or two the sidebar asserted that all 13 views
 *     were empty. Sitting next to an empty default view, the page read as
 *     "the library has nothing in it". It was a loading state wearing a
 *     resolved value's clothes — the same defect as the old Overview's
 *     count-above-a-skeleton, and the reason this page looked dead.
 *
 *  Counting every view off one in-memory list makes the fan-out unnecessary
 *  and the intermediate zero unrepresentable. */
export const getLibraryData = cache(
  async (
    viewId: string,
    filters?: { job?: string; tag?: string; kind?: string },
  ): Promise<LibraryData> => {
    const all = await getItems();
    const configured = loadViewsConfig();

    const rowFor = (v: View, inView: Item[]): LibraryViewRow => ({
      id: v.id,
      name: v.name,
      description: v.description,
      group: v.group,
      total: inView.length,
      unread: inView.filter((it) => it.kind === "report" && !it.reviewed).length,
    });

    // Railed views only. The rest (vault, projects, ...) are each just
    // "all items + one kind", which the kind facet does — and does better,
    // because a facet composes with a time view. They stay resolvable by id
    // below so existing links keep working; they simply do not take a rail row.
    // A `hideEmpty` view takes no row while it is empty, unless it is the one
    // being looked at.
    const views: LibraryViewRow[] = configured
      .filter((v: View) => v.rail !== false)
      .map((v: View) => ({ v, row: rowFor(v, applyView(all, v)) }))
      .filter(({ v, row }) => !v.hideEmpty || row.total > 0 || v.id === viewId)
      .map(({ row }) => row);

    const active = configured.find((v) => v.id === viewId) ?? configured[0] ?? null;
    const offRailView =
      active && active.rail === false ? rowFor(active, applyView(all, active)) : null;

    let items = applyView(all, active);
    if (filters?.job) items = items.filter((it) => it.job === filters.job);
    if (filters?.tag) {
      const needle = filters.tag.toLowerCase();
      items = items.filter((it) => (it.tags || []).some((t) => String(t).toLowerCase() === needle));
    }

    // The kind facet is counted HERE — off the array already in hand, after
    // job/tag and before the kind filter. Counting it per chip would mean one
    // applyView pass per kind, which is the exact fan-out this function exists
    // to remove. Counting it after the kind filter would make every chip but
    // the active one read zero.
    const kindTally = new Map<string, number>();
    for (const it of items) {
      const k = it.kind || "other";
      kindTally.set(k, (kindTally.get(k) || 0) + 1);
    }
    const kinds: LibraryKindCount[] = [...kindTally.entries()]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));

    if (filters?.kind) items = items.filter((it) => (it.kind || "other") === filters.kind);

    const jobs = Object.entries(loadJobsConfig()).map(([id, cfg]) => ({
      id,
      name: (cfg.name as string) || id,
    }));

    // Tags are counted from the list already in hand. scan.tagCounts() calls
    // itemsList() itself, which bypasses the getItems() memo and walks the
    // whole content tier a second time inside a single render.
    //
    // Each tag is counted twice: total uses, and uses on reports. Ranking by
    // raw count alone put `briefing` (75), `meeting-notes` (58) and
    // `slack-digest` (42) permanently at the top — tags a scheduled job writes
    // onto its own output, so filtering by one is a worse version of filtering
    // by job. The topic tags actually worth clicking sat below the fold.
    const tally = new Map<string, { count: number; onReports: number }>();
    for (const it of all) {
      const isReport = it.kind === "report";
      for (const t of it.tags || []) {
        const key = String(t).trim();
        if (!key) continue;
        const cur = tally.get(key) || { count: 0, onReports: 0 };
        cur.count += 1;
        if (isReport) cur.onReports += 1;
        tally.set(key, cur);
      }
    }
    const tags: LibraryTag[] = [...tally.entries()]
      .map(([tag, t]) => ({
        tag,
        count: t.count,
        jobTag: t.count > 0 && t.onReports / t.count >= JOB_TAG_REPORT_SHARE,
      }))
      // Topic tags first, then by frequency within each band.
      .sort(
        (a, b) =>
          Number(a.jobTag) - Number(b.jobTag) || b.count - a.count || a.tag.localeCompare(b.tag),
      );

    return {
      views,
      tags,
      kinds,
      items,
      jobs,
      activeView: active?.id ?? viewId,
      offRailView,
    };
  },
);
