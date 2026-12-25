"use client";

// The top bar and the destination tabs (component sheet 0009, parts 2 to 4; app/styles/dodd-topbar.css). One bar on
// every page: the page's title with one line beside it, the trail above it on a nested page (Trail.tsx), "Search
// everything" with Ctrl K (the palette) and Capture (the capture dialog). Under it, on Review, Work, Knowledge, Activity
// and System, that destination's pages as text tabs.
//
// The title and context line belong to the page: its PageHeading renders
// PageTitle, which moves into the bar's slot with a portal once it has
// mounted. Until then (the server render, and the hydration render, which must
// match it) the heading stays in the page, visually hidden, and the bar shows
// the destination's name, so the HTML always has its h1 and the bar is never
// empty. The move happens in a layout effect, before the browser paints.
//
// A page that is a destination's tab (/tasks, /library/lessons) is titled
// with the destination (Work, Knowledge), as the frames draw it; the tab row
// says which page it is. Any other page (/projects/ATLAS, /tasks/settings)
// keeps its own title.
//
// On a phone (760px and below; component sheet 0009, frames 0039 and 0040, app/styles/dodd-phone.css)
// the bar is the page header: the mark, or Back on a detail page, and the title with its context
// line at the right. Back is the page before when that was one of ours (lib/page-back.ts), else the last page of
// the trail. Search and Capture are not drawn there (the tab bar's Capture and More's search replace them). The
// tabs are one row that scrolls sideways.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "@dodd/ui/button";
import { Icon } from "@dodd/ui/icons/react";
import { navigating } from "@/components/shell/navigating";
import { DoddMark } from "@/components/shell/RailNav";
import { Trail, type Crumb } from "@/components/shell/Trail";
import { useTruncatedTitle } from "@/components/shell/use-truncated-title";
import { TabStrip } from "@/components/ui/TabStrip";
import { goBack } from "@/lib/page-back";
import { activeDestinationId, activePageId, isTabPath, type NavDestination } from "@/lib/nav";

interface TopBarState {
  nav: NavDestination[];
  slot: HTMLElement | null;
  setSlot: (el: HTMLElement | null) => void;
  /** On a phone, the record that lies over its list: Back closes it. */
  over: Over | null;
  setOver: (over: Over | null) => void;
}
interface Over {
  href: string;
  close: () => void;
}

const TopBarCtx = createContext<TopBarState | null>(null);

export function TopBarProvider({ nav, children }: { nav: NavDestination[]; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  return <TopBarCtx.Provider value={{ nav, slot, setSlot, over, setOver }}>{children}</TopBarCtx.Provider>;
}

/** The title a pathname shows before its page's heading arrives: the destination, or nothing. */
export function fallbackTitle(nav: NavDestination[], pathname: string): string {
  return nav.find((d) => d.id === activeDestinationId(nav, pathname))?.label ?? "";
}

export function TopBar({ title, onSearch, onCapture }: { title: string; onSearch: () => void; onCapture: () => void }) {
  const ctx = useContext(TopBarCtx);
  return (
    <header className="topbar">
      <Link href="/" className="dodd-phone-brand dodd-focus" aria-label="Dōdd, Overview">
        <DoddMark size={28} />
        <span>Dōdd</span>
      </Link>
      {/* The page's PageTitle lands here; empty, it shows the destination (CSS ::before). */}
      <div data-part="slot" ref={ctx?.setSlot} data-fallback={title} />
      <div data-part="tools">
        {/* `tb-search` is only a name: ops/scripts/acceptance-runner.mjs opens the palette by it. */}
        <button type="button" className="tb-search dodd-focus" data-part="search" onClick={onSearch} aria-label="Search everything" aria-keyshortcuts="Control+K">
          <Icon name="search" />
          <span>Search everything</span>
          <kbd>Ctrl K</kbd>
        </button>
        <Button icon="plus" onClick={() => onCapture()} aria-keyshortcuts="n">Capture</Button>
      </div>
    </header>
  );
}

/** useLayoutEffect in the browser; the server runs no effects. */
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** A plain click on Back returns to the page before; a click that opens a tab, or one with nothing before it, follows the link. */
function onBack(e: MouseEvent<HTMLAnchorElement>, href: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const to = goBack();
  if (to) e.preventDefault();
  navigating(to ?? href);
}

function closeOver(e: MouseEvent, over: Over) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  over.close();
}

/** While a record lies over its list on a phone, `href` is the list's address and the top bar has Back, which calls `close`. Null: nothing lies over it. */
export function usePhoneBack(href: string | null, close: () => void) {
  const setOver = useContext(TopBarCtx)?.setOver;
  const latest = useRef(close);
  useEffect(() => { latest.current = close; });
  useBeforePaint(() => {
    if (!setOver || href === null) return;
    setOver({ href, close: () => latest.current() });
    return () => setOver(null);
  }, [setOver, href]);
}

/**
 * The page's title and context line, in the top bar. Rendered by PageHeading. `inPage`: a record's page draws its title itself, however long
 * it is. The bar then ends its trail with it, and on a phone names the destination beside Back (frames 0054 and 0040). While a record lies
 * over that page, its title is covered and the destination is the first heading.
 */
export function PageTitle({ title, sub, trail = [], inPage = false }: { title: ReactNode; sub?: ReactNode; trail?: Crumb[]; inPage?: boolean }) {
  const ctx = useContext(TopBarCtx);
  // false for the server render and the hydration render, so both draw the same in-page heading.
  const [mounted, setMounted] = useState(false);
  useBeforePaint(() => setMounted(true), []);
  const pathname = usePathname() ?? "";
  const nav = ctx?.nav ?? [];
  const dest = nav.find((d) => d.id === activeDestinationId(nav, pathname));
  const shown = dest?.children.length && isTabPath(dest, pathname) ? dest.label : title;
  const over = ctx?.over ?? null;
  const back = over ?? trail.at(-1);
  const titleRef = useTruncatedTitle<HTMLHeadingElement>(typeof shown === "string" ? shown : "");
  const subRef = useTruncatedTitle<HTMLParagraphElement>("");
  const heading = (
    <div data-part="heading">
      {trail.length ? <Trail crumbs={trail} current={inPage && typeof title === "string" ? title : undefined} /> : null}
      {back ? (
        <Link className="dodd-phone-back dodd-focus" data-part="back" href={back.href} onClick={(e) => (over ? closeOver(e, over) : onBack(e, back.href))}>
          <Icon name="chevron-left" />
          <span>Back</span>
        </Link>
      ) : null}
      {!inPage ? <h1 ref={titleRef}>{shown}</h1> : over ? <h1 data-part="place">{dest?.label}</h1> : <span data-part="place">{dest?.label}</span>}
      {/* Under a record that lies over the list the line isn't seen, but goes on working: PageUpdated reads the page again every minute. */}
      {sub && over ? <div hidden>{sub}</div> : null}
      {sub && !over ? (
        <p ref={subRef}>
          <span>{sub}</span>
        </p>
      ) : null}
    </div>
  );
  if (mounted && ctx?.slot) return createPortal(heading, ctx.slot);
  // Server render and first paint: in the page, for screen readers only, until the bar can take it.
  return <div className="sr-only">{heading}</div>;
}

/**
 * The destination's pages as tabs, under the top bar (Review, Work, Knowledge, Activity, System). `address` is the pathname, with its query for a `?tab=` page.
 * From tab to tab the history entry is replaced, so Back leaves the destination.
 */
export function DestinationTabs({ nav, address, badges, atLeast, awaiting = [] }: {
  nav: NavDestination[];
  address: string;
  badges: Record<string, number | null>;
  /** The tab whose count may be more, because a part of it can't be read: "4+". */
  atLeast?: string;
  /** The tabs whose count has not arrived yet: they keep one digit's width, so the row does not move when it does. */
  awaiting?: readonly string[];
}) {
  // `address` can be a page that is still on its way. The entry in the history is that of the page that is open: replaced only when that is a tab here.
  const open = usePathname() ?? "";
  const dest = nav.find((d) => d.id === activeDestinationId(nav, address));
  if (!dest || dest.children.length < 2) return null;
  const current = activePageId(dest.children, address);
  // A page with a trail (/tasks/settings, /packs/<pack>) hides them: the trail, or Back on a phone, is its way out (dodd-topbar.css).
  return (
    <TabStrip className="dodd-tabs" label={`${dest.label} pages`} current={current}>
      {dest.children.map((p) => {
        const n = badges[p.id];
        // While the count is on its way, a figure space: as wide as a digit, nothing to see or read.
        // A count that could not be read, or none found with a part unread: said as in the menu. Versions' has no room kept, so one that is
        // on its way can't be told from it there.
        const unread = !awaiting.includes(p.id) && ((n === null && p.id !== "versions") || (n === 0 && p.id === atLeast));
        const count = unread ? "–" : n != null && n > 0 ? `${n}${p.id === atLeast ? "+" : ""}` : awaiting.includes(p.id) ? "\u2007" : null;
        return (
          <Link key={p.id} href={p.href} replace={isTabPath(dest, open)} data-page={p.id} aria-current={p.id === current ? "page" : undefined}>
            <span>{p.label}</span>
            {count != null ? <span data-part="count" aria-hidden={unread || undefined}>{count}</span> : null}
            {unread ? <span className="sr-only">count unavailable</span> : null}
          </Link>
        );
      })}
    </TabStrip>
  );
}
