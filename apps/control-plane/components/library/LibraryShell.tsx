"use client";

// Library shell — rail, list, and (only when something is selected) reader.
//
// The division of labour with app/library/page.tsx is the point of this file:
// the SERVER owns everything derivable from the content tier (which views
// exist, how many items are in each, the tag cloud, the current view's items),
// and this component owns only what genuinely needs a browser — the current
// selection, the search box, and the keyboard shortcuts.
//
// That split is what removes the old sidebar's fan-out. Counts arrive already
// correct; there is no window in which a badge can display a number it has not
// verified. Changing view/job/tag is a URL change, so the server recomputes
// from the same single scan rather than the client re-deriving from thirteen.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";

import { Reader } from "@/components/library/Reader";
import { useListReturn } from "@/lib/use-list-return";
import { useShellUI } from "@/components/shell/shell-context";
import { Row, Spacer, Stack } from "@/components/primitives/layout";
import { Text, Mono } from "@/components/primitives/text";
import { Dot } from "@/components/primitives/section";
import { renderItem, searchItems, markReportRead, bulkRead } from "@/lib/api-client";
import { displayTitle, ago, summaryText, kindLabel } from "@/lib/format/display";
import type { LibraryData } from "@/lib/data/server";
import type { Item as ScanItem } from "@/lib/scan";
import type { Item, RenderResponse } from "@/lib/types";
import { Select } from "@/components/primitives/Select";
import { longDate, weekdayName } from "@/lib/format/fixed-date";
import { Icon } from "@/components/ui/Icon";
import { navigating } from "@/components/shell/navigating";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { DeleteNoteButton } from "@/components/library/DeleteNoteButton";
import { KIND_ICON, LibraryRegister } from "@/components/library/LibraryRegister";
import { isTypingTarget, pageKeyAllowed } from "@/lib/shortcuts";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { dateInZone } from "@/lib/zone-time";

const SEARCH_DEBOUNCE_MS = 180;

const findItems = (term: string): Promise<ScanItem[]> =>
  searchItems(term).then((res) => res.results.map((r) => ({ ...r.item, snippet: r.snippet, matchCount: r.matchCount }) as ScanItem));

export function LibraryShell({
  data,
  job,
  tag,
  kind,
  selectedId,
  now,
}: {
  data: LibraryData;
  job: string;
  tag: string;
  kind: string;
  selectedId: string | null;
  /** The server's render time. The first render measures row ages and day groups from it,
   *  not from each side's own clock: a "3m ago" on the server against a
   *  "2m ago" in the browser failed hydration, and React rebuilt the whole
   *  page on the client. */
  now: number;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { openCapture, openProcess, registerRefresh } = useShellUI();

  const [q, setQ] = useState("");
  // Phone (DESIGN: at most one control row before the first record): Register/Feed, search, the selects and
  // the status line sit behind "Filters" beside the view chips.
  const [moreOpen, setMoreOpen] = useState(false);
  const moreShown = moreOpen || q.trim() !== ""; // a typed search keeps them open, and the button says so
  const [searchResults, setSearchResults] = useState<ScanItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  // The register is the Library's front page (Q86); the day-by-day feed is the other view of the same list.
  const feed = searchParams.get("layout") === "feed";
  // From 1241px the reader is a persistent split and the first row is open until another is chosen.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1241px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typedTerm = useRef(""); // what is typed in the search now, for refreshList

  // Search is the one list source that stays client-side: it is user-typed,
  // per-keystroke, and must not cost a page navigation. Everything else
  // (view / job / tag) is a URL change served by the server.
  useEffect(() => {
    const term = q.trim();
    typedTerm.current = term;
    if (!term) {
      setSearchResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      findItems(term)
        .then(setSearchResults)
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [q]);

  const items = searchResults ?? data.items;
  const activeId = selectedId ?? (wide && !searchResults && items.length ? items[0].id : null);
  const selected = useMemo(() => items.find((it) => it.id === activeId) ?? null, [items, activeId]);

  // ---- URL helpers. All list state is addressable, so a view is shareable
  //      and the back button does what it looks like it should.
  const withParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v == null || v === "") next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      return qs ? `/library?${qs}` : "/library";
    },
    [searchParams],
  );

  const { remember, markReturn } = useListReturn(selectedId);
  const openItem = useCallback(
    (id: string) => {
      remember();
      router.push(withParams({ item: id }), { scroll: false });
    },
    [router, withParams, remember],
  );

  // A phone's views row can be wider than the screen: show the current view.
  useEffect(() => {
    document.querySelector('.lib-views [aria-current="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [data.activeView]);

  // ---- the clock for row ages: the server's instant for the first render (so
  // hydration matches), then the browser's, once a minute, so an open tab and
  // rows refreshed in place keep honest ages.
  const [clock, setClock] = useState(now);
  useEffect(() => {
    setClock(Date.now());
    const t = setInterval(() => setClock(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // ---- reader content
  const [render, setRender] = useState<RenderResponse | null>(null);
  // Loading from the start when the URL names an item. Starting at false, the
  // server HTML (and every frame before the effect below ran) showed
  // "Failed to load item." for a ?item= link that had not been fetched yet.
  const [readerLoading, setReaderLoading] = useState(Boolean(activeId));
  const [readerError, setReaderError] = useState<string | null>(null);
  // Bumped to read the open item again where it is (refreshAll below).
  const [renderNonce, setRenderNonce] = useState(0);
  // The item whose text is on the screen.
  const shownId = useRef<string | null>(null);

  useEffect(() => {
    if (!activeId) {
      setRender(null);
      shownId.current = null;
      return;
    }
    let cancelled = false;
    // Only a first reading says that it is loading, or that it failed. Reading the document on the screen
    // again does neither: the text, the scroll position and what is typed in the editor stay.
    const first = shownId.current !== activeId;
    if (first) setReaderLoading(true);
    setReaderError(null);
    renderItem(activeId)
      .then((d) => {
        if (cancelled) return;
        shownId.current = activeId;
        setRender(d);
      })
      .catch((e) => !cancelled && first && setReaderError((e as Error).message))
      .finally(() => !cancelled && setReaderLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeId, renderNonce]);

  // The list comes with the server's render. Alone, for a note that was deleted or moved: the open
  // document is not asked for again.
  const refreshList = useCallback(() => {
    router.refresh();
    // The results of a typed search are the browser's own copy: found again in place, and kept if that fails.
    const term = typedTerm.current;
    if (term) findItems(term).then((found) => typedTerm.current === term && setSearchResults(found)).catch(() => {});
  }, [router]);
  // "This document changed" (saved here, or the page is refreshed): the open document and the list.
  const refreshAll = useCallback(() => {
    setRenderNonce((n) => n + 1);
    refreshList();
  }, [refreshList]);
  // A view that filters by status stops listing the mission, so name it in the address and it stays
  // open. Replaced, not pushed: Back gets no extra step.
  const onStatusChanged = useCallback(
    (id: string) => {
      if (id !== selectedId) router.replace(withParams({ item: id }), { scroll: false });
      refreshAll();
    },
    [selectedId, router, withParams, refreshAll],
  );

  useEffect(() => {
    registerRefresh(refreshAll);
  }, [registerRefresh, refreshAll]);

  // A deep link (?item=) or a selection made elsewhere: bring its row into view once the list has it (D11).
  useEffect(() => {
    if (!selectedId) return;
    document.querySelector(`[data-item-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId, items]);

  // ---- keyboard
  const navigate = useCallback(
    (delta: number) => {
      if (!items.length) return;
      const at = items.findIndex((it) => it.id === activeId);
      const next = Math.max(0, Math.min(items.length - 1, (at < 0 ? -1 : at) + delta));
      openItem(items[next].id);
      document
        .querySelector(`[data-item-id="${CSS.escape(items[next].id)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    },
    [items, activeId, openItem],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTypingTarget(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (!pageKeyAllowed(e)) return; // j, k, r, / and m can be switched off; Escape stays
      switch (e.key) {
        case "j":
          e.preventDefault();
          navigate(1);
          break;
        case "k":
          e.preventDefault();
          navigate(-1);
          break;
        case "r":
          e.preventDefault();
          refreshAll();
          break;
        case "/":
          e.preventDefault();
          // On a phone the search sits behind Filters: open them, then focus once it is shown.
          setMoreOpen(true);
          requestAnimationFrame(() => document.getElementById("library-search")?.focus());
          break;
        case "Escape":
          if (selectedId) {
            e.preventDefault();
            markReturn();
            router.push(withParams({ item: null }), { scroll: false });
          }
          break;
        case "m":
          if (selected?.kind === "report") {
            e.preventDefault();
            markReportRead(selected.id, !selected.reviewed).then(refreshAll);
          }
          break;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, refreshAll, selected, selectedId, router, withParams, markReturn]);

  // POST /api/bulk-read takes a DATE plus an optional job, and marks every
  // unread report dated on or before it — NOT the rows currently on screen.
  // An earlier label read "Mark 10 read", which promises a precision the call
  // cannot deliver: on a filtered view, or when the newest visible report is
  // older than others the filter hides, the number affected differs from the
  // number named. The copy now describes the actual scope, and the result
  // reports how many were really marked.
  const onBulkRead = useCallback(async () => {
    const unread = items.filter((it) => it.kind === "report" && !it.reviewed);
    if (!unread.length) return;
    const newest = unread
      .map((r) => r.date)
      .filter(Boolean)
      .sort()
      .pop();
    if (!newest) return;
    const scope = job ? ` for job “${job}”` : "";
    const ok = await askConfirm(
      `Every unread report dated on or before ${newest}${scope} is marked read.\n\n` +
        `${unread.length} ${unread.length === 1 ? "is" : "are"} visible here; reports hidden by the ` +
        `current view or filters may also be marked.`,
      { title: "Mark these reports read?", confirmLabel: "Mark read" },
    );
    if (!ok) return;
    const { marked } = await bulkRead(newest, job || undefined);
    refreshAll();
    // Only surface the number when it differs from what was on screen — when
    // the two agree there is nothing worth interrupting for.
    if (marked !== unread.length) {
      void showNotice(`Marked ${marked} report${marked === 1 ? "" : "s"} as read.`, { title: "Reports marked read" });
    }
  }, [items, job, refreshAll]);

  // An off-rail view (vault, projects, ... — reached by an old link) is not in
  // data.views, so the header would otherwise have no name to state.
  const viewRow = data.views.find((v) => v.id === data.activeView) ?? data.offRailView;
  const unreadHere = items.filter((it) => it.kind === "report" && !it.reviewed).length;

  // `job` is a property of reports and ops-jobs only. Offering the dropdown on
  // a view that cannot contain either (missions, vault) turns it into a
  // trap: picking a job empties the list with no indication why. Show it only
  // where it can do something — or where it is already set, so it can be
  // cleared. (The old Library offered it unconditionally and behaved the same
  // way underneath; this does not change the filter, only where it is exposed.)
  const jobFilterApplies = Boolean(job) || items.some((it) => it.kind === "report" || it.kind === "ops-job");

  return (
    // data-reader follows the reader actually rendered below: a ?item= deep
    // link to something outside the current view has selectedId but no
    // `selected`, and the reader used to land in the wrong grid cell.
    <div className="lib" data-reader={selected || activeId ? "true" : undefined} data-layout={feed ? "feed" : "register"} data-more={moreShown ? "true" : undefined}>
      {/* ---------------- list ---------------- */}
      <section className="lib-list" tabIndex={-1}>
        {/* The Library's views as chips with their counts (frames 0136, 0141); the Register/Feed switch is the other way to see the same list. */}
        <div className="lib-head">
          <nav className="lib-views" aria-label="Library views">
            {[...data.views].sort((a, b) => Number(b.id === "all") - Number(a.id === "all")).map((v) => (
              <Link
                key={v.id}
                href={withParams({ view: v.id, item: null, tag: null, kind: null })}
                className="filter-chip"
                aria-current={v.id === data.activeView ? "true" : undefined}
                data-active={v.id === data.activeView ? "true" : undefined}
                title={v.description}
              >
                {v.unread > 0 && <Dot tone="accent" />}
                {v.name}
                <span className="tab-count">{v.total}</span>
              </Link>
            ))}
          </nav>
          <button type="button" className="s-btn lib-more-btn" aria-expanded={moreShown} onClick={() => setMoreOpen(!moreShown)}>
            {[job, kind, tag].filter(Boolean).length ? `Filters · ${[job, kind, tag].filter(Boolean).length}` : "Filters"}
          </button>
        </div>
        <Row gap={4} className="lib-toolbar">
          <label className="lib-search">
            <Icon name="search" />
            <input
              id="library-search"
              placeholder="Search title, summary, body…   /"
              aria-label="Search the library"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          {/* Labelled, because "All jobs" alone did not say what it filtered
              or that it applied to reports only. */}
          {jobFilterApplies && (
            <label className="lib-field">
              <Text role="meta" nowrap>
                Job
              </Text>
              <Select
                aria-label="Job"
                value={job}
                options={[{ value: "", label: "Any" }, ...data.jobs.map((j) => ({ value: j.id, label: j.name }))]}
                onChange={(v) => {
                  const href = withParams({ job: v || null, item: null });
                  navigating(href);
                  router.push(href);
                }}
              />
            </label>
          )}
          {/* Type (the kind facet): counts come from the server's single scan, after job and topic and before
              this filter, so each option states what choosing it produces. Left out during a search: the
              results are client-side and replace the list, so these counts would describe a list that is not on screen. */}
          {!searchResults && data.kinds.length > 1 && (
            <label className="lib-field">
              <Text role="meta" nowrap>
                Type
              </Text>
              <Select
                aria-label="Type"
                value={kind}
                options={[
                  { value: "", label: `Any (${data.kinds.reduce((n, k) => n + k.count, 0)})` },
                  ...data.kinds.map((k) => ({ value: k.kind, label: `${kindLabel(k.kind)} (${k.count})` })),
                ]}
                onChange={(v) => {
                  const href = withParams({ kind: v || null, item: null });
                  navigating(href);
                  router.push(href);
                }}
              />
            </label>
          )}
          {data.tags.length > 0 && (
            <label className="lib-field">
              <Text role="meta" nowrap>
                Topic
              </Text>
              <Select
                aria-label="Topic"
                value={tag}
                options={[
                  { value: "", label: "Any" },
                  ...data.tags.filter((t) => !t.jobTag).slice(0, 40).map((t) => ({ value: t.tag, label: `${t.tag} (${t.count})` })),
                ]}
                onChange={(v) => {
                  const href = withParams({ tag: v || null, item: null });
                  navigating(href);
                  router.push(href);
                }}
              />
            </label>
          )}
          {/* No "+ New" here. The shell bottom bar already carries
              "+ Capture", and two differently-named buttons opening the same
              dialog read as two different things. */}
          {unreadHere > 0 && (
            <button
              className="s-btn"
              onClick={onBulkRead}
              title="Marks every unread report dated on or before the newest one visible here"
            >
              Mark reports read
            </button>
          )}
        </Row>

        <Row gap={4} className="lib-status">
          <Text role="meta">
            {searchResults
              ? searching
                ? "searching…"
                : `${items.length} match${items.length === 1 ? "" : "es"} for “${q.trim()}”`
              : `${items.length} item${items.length === 1 ? "" : "s"} in ${viewRow?.name ?? data.activeView}`}
          </Text>
          {/* The view own description. It existed only as a rail tooltip, so
              "what am I looking at, and why these items" was answerable only
              by hovering the thing you had already clicked. */}
          {!searchResults && viewRow?.description && (
            <Text role="meta" tone="faint" truncate>
              {viewRow.description}
            </Text>
          )}
          {data.offRailView && (
            <Link className="s-link" href={withParams({ view: "all", item: null })}>
              shorthand view &times;
            </Link>
          )}
          {!searchResults && kind && (
            <Link className="s-link" href={withParams({ kind: null })}>
              kind: {kindLabel(kind)} &times;
            </Link>
          )}
          {tag && (
            <Link className="s-link" href={withParams({ tag: null })}>
              tag: {tag} &times;
            </Link>
          )}
          {job && (
            <Link className="s-link" href={withParams({ job: null })}>
              job: {job} &times;
            </Link>
          )}
          {/* With the chips, the switch took a third of the row and pushed them onto a third line at 1280 (V60-60). */}
          <div className="kn-seg lib-layout" role="group" aria-label="Show the list as">
            <Link href={withParams({ layout: null })} className="kn-seg-btn" aria-current={feed ? undefined : "true"} data-active={feed ? undefined : "true"}>
              Register
            </Link>
            <Link href={withParams({ layout: "feed" })} className="kn-seg-btn" aria-current={feed ? "true" : undefined} data-active={feed ? "true" : undefined}>
              Feed
            </Link>
          </div>
        </Row>

        <div className="lib-scroll">
          {items.length === 0 ? (
            <EmptyList
              searching={Boolean(searchResults)}
              query={q}
              viewName={viewRow?.name ?? data.activeView}
              description={viewRow?.description}
              tag={tag}
              job={job}
              kind={kind}
              clearHref={withParams({ tag: null, job: null, kind: null })}
              allHref={withParams({ view: "all", tag: null, job: null, kind: null, item: null })}
            />
          ) : feed ? (
            <GroupedRows
              items={items}
              grouped={!searchResults}
              selectedId={activeId}
              now={clock}
              onOpen={openItem}
              onProcess={openProcess}
              onDeleted={refreshList}
            />
          ) : (
            <LibraryRegister items={items} activeId={activeId} now={clock} onOpen={openItem} onProcess={openProcess} onDeleted={refreshList} />
          )}
        </div>
      </section>

      {/* ---------------- reader ----------------
          Rendered ONLY when something is selected. The old layout kept an
          empty 605px reader permanently on screen showing a shortcut legend,
          so the list — the thing being scanned — got less than half the
          window. */}
      {selected || activeId ? (
        <section className="lib-reader">
          {/* Below 1241px the reader replaces the list, so it needs a way back (Escape does the same). */}
          <div className="lib-reader-bar">
            <Link className="lib-back" href={withParams({ item: null })} scroll={false} onClick={markReturn}>
              <Icon name="chevron" />
              <span>Back to the list</span>
            </Link>
          </div>
          <Reader
            item={(selected as unknown as Item) ?? null}
            render={render}
            loading={readerLoading}
            error={readerError}
            requested={activeId}
            onOpen={openItem}
            onCaptureBroken={(slug) => openCapture({ presetSlug: slug })}
            onMutated={refreshList}
            onReload={refreshAll}
            onStatusChanged={onStatusChanged}
          />
          {selected && selected.kind !== "inbox-item" ? (
            <div className="kn-engine" role="note">
              <b>Revisions and citations</b>
              <span>Revision history, restore and citation coverage arrive with the document engine. Nothing here edits a document&apos;s history yet.</span>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

/** Empty copy that says what this view holds and offers a way out.
 *  "Nothing here. Try a different view or clear filters." was the same string
 *  for a stale filter, a failed search, and a legitimately empty view. */
function EmptyList({
  searching,
  query,
  viewName,
  description,
  tag,
  job,
  kind,
  clearHref,
  allHref,
}: {
  searching: boolean;
  query: string;
  viewName: string;
  description?: string;
  tag: string;
  job: string;
  kind: string;
  clearHref: string;
  allHref: string;
}) {
  if (searching) {
    return (
      <Stack gap={4} className="s-empty">
        <Text role="body">No item matches “{query.trim()}”.</Text>
        <Text role="meta">
          Search covers titles, summaries and body text. Filters like <Mono>kind:mission</Mono> and{" "}
          <Mono>status:active</Mono> also work.
        </Text>
      </Stack>
    );
  }
  const filtered = Boolean(tag || job || kind);
  return (
    <Stack gap={4} className="s-empty">
      <Text role="body">
        {filtered ? `No item in ${viewName} matches the current filters.` : `${viewName} is empty right now.`}
      </Text>
      {description && <Text role="meta">{description}</Text>}
      <Row gap={5}>
        {filtered && (
          <Link className="s-btn" href={clearHref}>
            Clear filters
          </Link>
        )}
        <Link className="s-btn" href={allHref}>
          Browse all items
        </Link>
      </Row>
    </Stack>
  );
}

/** A row with its display strings already computed. */
interface Formatted {
  item: ScanItem;
  title: string;
  summary: string;
  summaryFull: string;
  kind: string;
  day: string;
  age: string;
  unread: boolean;
}

/** Rows grouped by day. Grouping is what keeps 300+ items scannable — the
 *  date is stated once per group instead of repeated on every row. */
function GroupedRows({
  items,
  grouped,
  selectedId,
  now,
  onOpen,
  onProcess,
  onDeleted,
}: {
  items: ScanItem[];
  /** False for search results, which are ranked by relevance rather than
   *  ordered by date — see the grouping note below. */
  grouped: boolean;
  selectedId: string | null;
  now: number;
  onOpen: (id: string) => void;
  onProcess: (id: string) => void;
  onDeleted: () => void;
}) {
  const zone = useWorkspaceZone();
  // Formatted ONCE per row, not once per use. The row called displayTitle
  // three times (text, title attribute, hit-area tooltip) and summaryText
  // three more (render guard, title attribute, content), each of the latter
  // running a dozen regexes over the markdown.
  //
  // Measured, not assumed — and it is NOT a speed fix. Under a production
  // build the render is near-flat in row count (19 rows 0.58s, 316 rows
  // 0.72s), so the redundant passes never cost anything worth reclaiming; the
  // page's time is the content scan. This is kept because computing a row's
  // display strings in one place reads better than scattering six calls
  // through the JSX, not because it made anything faster.
  const rows: Formatted[] = useMemo(
    () =>
      items.map((it) => ({
        item: it,
        title: displayTitle(it),
        summary: summaryText(it.summary),
        summaryFull: summaryText(it.summary, 400),
        kind: kindLabel(it.kind),
        day: dayLabel(it.date, it.mtime, now, zone),
        age: ago(it.mtime, now),
        unread: it.kind === "report" && !it.reviewed,
      })),
    [items, now, zone],
  );

  // Day grouping assumes the list is in date order, which every view is and
  // search results are not — they come back ranked by relevance. Grouping them
  // by day produced a run of one- and two-row groups whose headers ran
  // "April 28, April 9, April 8, April 23, April 8, April 10, August 5":
  // date headers that look like a chronology and are not one. A single
  // unheaded list is the honest rendering of a ranked result.
  const groups: { label: string; rows: Formatted[] }[] = grouped
    ? rows.reduce<{ label: string; rows: Formatted[] }[]>((acc, r) => {
        const last = acc[acc.length - 1];
        if (last && last.label === r.day) last.rows.push(r);
        else acc.push({ label: r.day, rows: [r] });
        return acc;
      }, [])
    : [{ label: "", rows }];

  return (
    <Stack gap={7}>
      {/* Keyed by position too: a list sorted by modification time can show
          the same day label twice (an item's date and mtime disagree). */}
      {groups.map((g, gi) => (
        <Stack key={`${g.label}:${gi}`} gap={0}>
          {g.label && <div className="lib-day">{g.label}</div>}
          <div className="lib-items">
            {g.rows.map(({ item: it, ...f }) => (
              <div key={it.id} data-item-id={it.id} className="lib-item" data-selected={it.id === selectedId ? "true" : undefined}>
                <button className="lib-row-hit" onClick={() => onOpen(it.id)} title={f.summaryFull || f.title}>
                  <Icon name={KIND_ICON[it.kind] ?? "file"} />
                  <span className="tx">
                    <b>{f.title}</b>
                    <small>
                      {f.kind}
                      {it.kind === "report" && it.job ? " · " + it.job : ""}
                      {it.status ? " · " + it.status : ""} · {f.age}
                    </small>
                  </span>
                </button>
                {it.kind === "inbox-item" ? (
                  <>
                    <button className="s-btn" data-variant="ghost" onClick={() => onProcess(it.id)}>
                      Process
                    </button>
                    {/^inbox\/[^/]+\.md$/.test(it.id) ? <DeleteNoteButton id={it.id} title={f.title} onDeleted={onDeleted} /> : null}
                  </>
                ) : null}
                {f.unread ? <span className="lib-unread" role="img" aria-label="unread" title="unread" /> : null}
              </div>
            ))}
          </div>
        </Stack>
      ))}
    </Stack>
  );
}

/** The feed's day heading, counted in the workspace's days (lib/zone-time.ts): a file without a date takes
 *  the day its change falls on there, not in UTC. Exported for the Library's browser test. */
export function dayLabel(date: string | undefined, mtime: number | undefined, now: number, zone?: string): string {
  const iso = (date || "").slice(0, 10) || (mtime ? dateInZone(mtime, zone) : "");
  if (!iso) return "Undated";
  const asDate = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(asDate.getTime())) return iso;
  const days = Math.round((Date.parse(`${dateInZone(now, zone)}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return weekdayName(asDate);
  return longDate(asDate);
}
