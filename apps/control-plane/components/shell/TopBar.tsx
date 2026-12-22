"use client";

// The top bar and the destination tabs (v0.53 shell, frames 0149/0150; owner
// decisions Q83 and Q90). One 56px bar on every page: the page title, its
// context line in mono, "Search workspace… Ctrl K" (the palette) and the
// platinum Quick capture (the capture dialog). Under it, on Work, Knowledge,
// Activity and System, the row of that destination's pages as tabs.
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
// line at the right. Back is the page before when that was one of ours (lib/page-back.ts). Search and capture are not drawn there (the tab
// bar's Capture and More's search replace them; 0150 erratum). The tab row is
// one horizontally scrolling chip row.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon as UiIcon } from "@dodd/ui/icons/react";
import { navigating } from "@/components/shell/navigating";
import { DoddMark } from "@/components/shell/RailNav";
import { Icon } from "@/components/ui/Icon";
import { TabStrip } from "@/components/ui/TabStrip";
import { goBack } from "@/lib/page-back";
import { activeDestinationId, activePageId, isTabPath, type NavDestination } from "@/lib/nav";

interface TopBarState {
  nav: NavDestination[];
  slot: HTMLElement | null;
  setSlot: (el: HTMLElement | null) => void;
}

const TopBarCtx = createContext<TopBarState | null>(null);

export function TopBarProvider({ nav, children }: { nav: NavDestination[]; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return <TopBarCtx.Provider value={{ nav, slot, setSlot }}>{children}</TopBarCtx.Provider>;
}

/** The title a pathname shows before its page's heading arrives: the destination, or nothing. */
export function fallbackTitle(nav: NavDestination[], pathname: string): string {
  return nav.find((d) => d.id === activeDestinationId(nav, pathname))?.label ?? "";
}

export function TopBar({ title, onSearch, onCapture }: { title: string; onSearch: () => void; onCapture: () => void }) {
  const ctx = useContext(TopBarCtx);
  return (
    <header className="topbar">
      <Link href="/" className="dodd-phone-brand dodd-focus" aria-label="Dōdd, Today">
        <DoddMark size={28} />
        <span>Dōdd</span>
      </Link>
      {/* The page's PageTitle lands here; empty, it shows the destination (CSS ::before). */}
      <div className="tb-slot" data-part="slot" ref={ctx?.setSlot} data-fallback={title} />
      <div className="tb-tools">
        <button type="button" className="tb-search" onClick={onSearch} title="Search, jump to a page, or run a command">
          <Icon name="search" />
          <span>Search workspace…</span>
          <kbd>Ctrl K</kbd>
        </button>
        {/* At 1024px and below only the icon shows; the name stays for screen readers. */}
        <button type="button" className="c-btn c-btn--open tb-capture" onClick={() => onCapture()} aria-label="Quick capture" title="Capture a thought to the Inbox (n)">
          <Icon name="plus" />
          <span aria-hidden="true">Quick capture</span>
        </button>
      </div>
    </header>
  );
}

/** useLayoutEffect in the browser; the server runs no effects. */
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** A title or context line cut short by the bar's width carries its whole text as a tooltip. */
function useTruncatedTitle<T extends HTMLElement>(text: string) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const check = () => {
      if (el.scrollWidth > el.clientWidth + 1) el.setAttribute("title", text || el.textContent || "");
      else el.removeAttribute("title");
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  });
  return ref;
}

/** A plain click on Back returns to the page before; a click that opens a tab, or one with nothing before it, follows the link. */
function onBack(e: MouseEvent<HTMLAnchorElement>, href: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const to = goBack();
  if (to) e.preventDefault();
  navigating(to ?? href);
}

/** The page's title and context line, in the top bar. Rendered by PageHeading. */
export function PageTitle({ title, sub, back }: { title: ReactNode; sub?: ReactNode; back?: { href: string; label: string } }) {
  const ctx = useContext(TopBarCtx);
  // false for the server render and the hydration render, so both draw the same in-page heading.
  const [mounted, setMounted] = useState(false);
  useBeforePaint(() => setMounted(true), []);
  const pathname = usePathname() ?? "";
  const nav = ctx?.nav ?? [];
  const dest = nav.find((d) => d.id === activeDestinationId(nav, pathname));
  const shown = isTabPath(dest, pathname) ? dest!.label : title;
  const titleRef = useTruncatedTitle<HTMLHeadingElement>(typeof shown === "string" ? shown : "");
  const subRef = useTruncatedTitle<HTMLParagraphElement>("");
  const heading = (
    <div className="pf-head" data-part="heading">
      {back ? (
        <Link className="dodd-phone-back dodd-focus" data-part="back" href={back.href} onClick={(e) => onBack(e, back.href)}>
          <UiIcon name="chevron-left" />
          <span>Back</span>
        </Link>
      ) : null}
      <h1 className="pf-title" ref={titleRef}>{shown}</h1>
      {sub ? (
        <p className="pf-sub" ref={subRef}>
          <span>{sub}</span>
        </p>
      ) : null}
    </div>
  );
  if (mounted && ctx?.slot) return createPortal(heading, ctx.slot);
  // Server render and first paint: in the page, for screen readers only, until the bar can take it.
  return <div className="sr-only">{heading}</div>;
}

/** The destination's pages as tabs, under the top bar (Work, Knowledge, Activity, System). */
export function DestinationTabs({ nav, pathname, badges }: { nav: NavDestination[]; pathname: string; badges: Record<string, number | null> }) {
  const dest = nav.find((d) => d.id === activeDestinationId(nav, pathname));
  if (!dest || dest.children.length < 2) return null;
  const current = activePageId(dest.children, pathname);
  // A page under a tab (/projects/ATLAS, /tasks/settings) is a detail: on a phone its Back is the way out, so the chip row hides (shell.css).
  return (
    <TabStrip className="dest-tabs" label={`${dest.label} pages`} current={current} detail={!isTabPath(dest, pathname)}>
      {dest.children.map((p) => {
        const n = badges[p.id];
        return (
          <Link key={p.id} href={p.href} className="dest-tab" data-page={p.id} aria-current={p.id === current ? "page" : undefined}>
            <span>{p.label}</span>
            {n != null && n > 0 ? <span className="dest-tab-count">{n > 99 ? "99+" : n}</span> : null}
          </Link>
        );
      })}
    </TabStrip>
  );
}
