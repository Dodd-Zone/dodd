"use client";

// The persistent Dodd shell (v0.53, frames 0149/0150): the 208px rail of six
// destinations on the left; the canvas with the 56px top bar (the page's
// title and context line, search, Quick capture), the destination's tab row,
// then the page. On a phone the rail gives way to the tab bar (PhoneTabs) and
// the top bar is the page header. Marked a client component because it owns
// active-page highlighting (usePathname) and the keyboard shortcuts. The
// palette opens from the top bar's search, from More on a phone, and with
// Ctrl K. Page content renders into {children}.

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ShellUIProvider, useShellUI } from "@/components/shell/shell-context";
import { configureAcronyms } from "@/lib/format/display";
import { configureContentView, type ContentView } from "@/lib/content-model-client";
import { Palette } from "@/components/shell/Palette";
import { CaptureModal } from "@/components/shell/CaptureModal";
import { AppDialogHost } from "@/components/shell/AppDialog";
import { ProcessModal } from "@/components/shell/ProcessModal";
import { PhoneTabs } from "@/components/shell/PhoneTabs";
import { RailNav } from "@/components/shell/RailNav";
import { DestinationTabs, TopBar, TopBarProvider, fallbackTitle } from "@/components/shell/TopBar";
import { activeDestinationId, activePageId, destinationForKey, type NavDestination, type NavPage } from "@/lib/nav";
import { NAVIGATING_EVENT, navigating } from "@/components/shell/navigating";
import { singleKeyAllowed } from "@/lib/shortcuts";

/** A navigation that never lands (an error page that keeps the path) stops showing as pending. */
const PENDING_GIVE_UP_MS = 15_000;

// Which pages the rail shows, and in what order, is resolved on the server from
// the core entries plus dodd.config.yaml display.pages (lib/nav.ts) and arrives
// as the `nav` prop.
// The Inbound nav badge and the status-strip counts come from the server too —
// see ShellSignals below.

// Shell signals (the Review and Inbound counts, and the workspace counts at the foot of the phone More).
//
// These used to be fetched here, by a client hook that called
// /api/reports, /api/items and /api/inbound on every
// page — duplicating what each page body was already fetching for itself.
// Because the two sets of fetches were independent, they could and did
// disagree: the strip rendered "— unread / — active" while the Overview
// body one line below rendered "8 unread reports / 24 active missions".
//
// They are now resolved once on the server (lib/data/server.ts,
// getShellSignals) and handed down as a promise, so the strip and the body
// are reading the same values by construction and the page does not wait for
// them. Refresh is a router.refresh(), which re-runs the server render; the
// old numbers stay until the new ones arrive.
//
// null means the source FAILED and must render differently from zero.
export interface ShellSignals {
  unreadReports: number | null;
  activeMissions: number | null;
  inboundItems: number | null;
  releasesWaiting: number | null;
  /** What waits for a decision on the Review page (null: it could not be counted). */
  reviewItems: number | null;
  /** The Review count is "at least": some of what it counts could not be read in full. */
  reviewPartial: boolean;
}

/** An installed pack (lib/data/packs.ts packNav): About first, then its pages. Listed on System > Packs and in More. */
export interface PackNavGroup {
  id: string;
  label: string;
  pages: { id: string; label: string; href: string }[];
}

/** Every count unknown: what a failed read shows, and what draws no badge before the first answer. */
const NO_SIGNALS: ShellSignals = { unreadReports: null, activeMissions: null, inboundItems: null, releasesWaiting: null, reviewItems: null, reviewPartial: false };

/** The counts once they have arrived (null before the first answer). After a refresh the old ones stay until the new ones are here. */
function useArrived(incoming: Promise<ShellSignals | null>): ShellSignals | null {
  const [arrived, setArrived] = useState<ShellSignals | null>(null);
  useEffect(() => {
    let stale = false;
    const show = (signals: ShellSignals | null) => {
      if (!stale) setArrived(signals ?? NO_SIGNALS);
    };
    // Both arguments to then(): a promise sent by the server is only a thenable.
    incoming.then(show, () => show(null));
    return () => {
      stale = true;
    };
  }, [incoming]);
  return arrived;
}

function ShellInner({
  children,
  signals: incoming,
  nav,
  packs,
  owner,
}: {
  children: React.ReactNode;
  signals: Promise<ShellSignals | null>;
  nav: NavDestination[];
  packs: PackNavGroup[];
  owner: string;
}) {
  const arrived = useArrived(incoming);
  const signals = arrived ?? NO_SIGNALS;
  const pathname = usePathname();
  const router = useRouter();
  const { openPalette, openCapture, closePalette, paletteOpen, fireRefresh } = useShellUI();
  // The page a click is taking you to, until it arrives. The nav pill moves
  // and a bar runs at the top at once: in dev mode even the loading screen
  // (components/shell/PageLoading.tsx) takes a server round trip, and a click looked ignored.
  // Same-page moves (?tab= on Inbound, ?job= on the Library) count too: the
  // pending state ends when the address changes, which happens once the new
  // data has arrived. A component that navigates with router.push instead of
  // a link announces it with the "dodd:navigating" event (see navigating()).
  const [pending, setPending] = useState<{ path: string; from: string } | null>(null);
  const pendingPath = pending?.path ?? null;
  const here = pendingPath ?? pathname;
  // The destination the page belongs to, and the page inside it (Work > Inbound).
  const current = activeDestinationId(nav, here);
  const currentPage = activePageId(nav.find((d) => d.id === current)?.children ?? [], here);

  useEffect(() => {
    setPending(null);
  }, [pathname]);

  // The rail's date, from the browser's clock (the server's zone may differ).
  const [date, setDate] = useState("");
  useEffect(() => {
    setDate(new Date().toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
  }, []);

  useEffect(() => {
    if (!pending) return;
    const give = setTimeout(() => setPending(null), PENDING_GIVE_UP_MS);
    const arrived = setInterval(() => {
      if (window.location.href !== pending.from) setPending(null);
    }, 80);
    return () => {
      clearTimeout(give);
      clearInterval(arrived);
    };
  }, [pending]);

  useEffect(() => {
    const start = (href: string) => {
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin || url.href === window.location.href) return;
      // Only dashboard pages: an /api/ download or a file link never "arrives".
      if (!activeDestinationId(nav, url.pathname)) return;
      setPending({ path: url.pathname, from: window.location.href });
    };
    // Capture phase: next/link calls preventDefault on its own click, so a
    // bubbling listener would see every in-app link as already handled.
    function onClick(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      start(a.href);
    }
    function onNavigating(e: Event) {
      const href = (e as CustomEvent<string>).detail;
      if (typeof href === "string") start(href);
    }
    document.addEventListener("click", onClick, true);
    window.addEventListener(NAVIGATING_EVENT, onNavigating);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(NAVIGATING_EVENT, onNavigating);
    };
  }, [nav]);
  // Live counts: Review (rail and phone tab) = what waits for a decision;
  // Inbound and Dodd status (their tabs) = actionable feed size and releases
  // waiting to be installed. Hidden when null (source failed) or 0.
  const badges: Record<string, number | null> = { inbound: signals.inboundItems, status: signals.releasesWaiting, review: signals.reviewItems };
  // Every entry for the palette's "Go to": the destinations, then their pages.
  const pages: NavPage[] = nav.flatMap(({ children, ...d }) => [d, ...children]);

  // Global keyboard: Ctrl/Cmd-K → palette, number keys → page nav, n → capture (the last two can be switched off, lib/shortcuts.ts).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      const modal = document.querySelector('[aria-modal="true"]');
      if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) {
        if (modal && modal.id !== "palette") return;
        e.preventDefault();
        if (paletteOpen) closePalette();
        else openPalette();
        return;
      }
      if (modal) return;
      // n and 1-6 are single-key shortcuts: off in a field, with a modifier, and when the owner turned them off.
      if (!singleKeyAllowed(e)) return;
      if (e.key === "n") {
        e.preventDefault();
        openCapture();
        return;
      }
      const page = destinationForKey(nav, e.key);
      if (page) {
        e.preventDefault();
        navigating(page.href);
        router.push(page.href);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPalette, openCapture, closePalette, paletteOpen, router, nav]);

  // Server-rendered data: re-running the server render is the refresh.
  function refresh() {
    router.refresh();
    fireRefresh();
  }

  return (
    <div className="app">
      <a id="skip-to-content" className="skip-to-content" href="#main-content">Skip to main content</a>
      {pendingPath ? <div className="nav-progress" role="progressbar" aria-label="Opening the page" /> : null}
      {/* ============== RAIL ============== */}
      {/* Labelled: pages with their own complementary region would otherwise have two unnamed ones (axe landmark-unique). */}
      <aside className="rail-col" aria-label="Navigation">
        <RailNav nav={nav} current={current} badges={badges} partial={{ review: signals.reviewPartial }} owner={owner} date={date} />
      </aside>

      <div className="canvas">
        {/* ============== TOP BAR + DESTINATION TABS ============== */}
        <TopBar title={fallbackTitle(nav, here)} onSearch={openPalette} onCapture={() => openCapture()} />
        <DestinationTabs nav={nav} pathname={here} badges={badges} awaiting={arrived ? undefined : "inbound"} />
        {/* ============== PAGES ============== */}
        <main id="main-content" className="page-container" tabIndex={-1}>{children}</main>
      </div>

      {/* ============== PHONE TAB BAR (760px and below) ============== */}
      <PhoneTabs nav={nav} current={current} currentPage={currentPage} badges={badges} owner={owner} date={date} counts={arrived} partial={{ review: signals.reviewPartial }} packs={packs} onCapture={openCapture} onSearch={openPalette} onRefresh={refresh} />

      {/* ============== MODALS (contract hooks) ============== */}
      <Palette nav={pages} />
      <CaptureModal />
      <ProcessModal />
      <AppDialogHost />
    </div>
  );
}

export function Shell({
  children,
  signals,
  acronyms,
  contentView,
  contentError,
  nav,
  navError,
  packs = [],
  owner,
}: {
  children: React.ReactNode;
  signals: Promise<ShellSignals | null>;
  acronyms: string[];
  contentView: ContentView;
  contentError: string | null;
  nav: NavDestination[];
  navError: string | null;
  packs?: PackNavGroup[];
  /** The workspace owner's name, for the rail foot and More. */
  owner: string;
}) {
  // Applied during render (not in an effect) so titles and chips rendered below
  // already use the workspace acronyms and content model, server pass and client.
  configureAcronyms(acronyms);
  configureContentView(contentView);
  return (
    <ShellUIProvider>
      <TopBarProvider nav={nav}>
        <ShellInner signals={signals} nav={nav} packs={packs} owner={owner}>
          {contentError && (
            <div className="card-empty" role="alert" style={{ color: "var(--danger)", whiteSpace: "pre-wrap" }}>
              {contentError}
            </div>
          )}
          {navError && (
            <div className="card-empty" role="alert" style={{ color: "var(--warn)", whiteSpace: "pre-wrap" }}>
              {navError}
            </div>
          )}
          {children}
        </ShellInner>
      </TopBarProvider>
    </ShellUIProvider>
  );
}
