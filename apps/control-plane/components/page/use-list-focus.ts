"use client";

import { useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent } from "react";
import type { NavigationLike } from "@/lib/use-detail-param";

const LINK = "a[data-part='title']";
/** What scrolls a page: the page on a wide screen, the app on a phone. */
const SCROLLERS = [".page-container", ".app"];
const scrollers = () => SCROLLERS.map((s) => document.querySelector(s));

interface Place {
  href: string;
  limit: number;
  tops: number[];
}
/** Where a list was left, by its entry in the history: only Back and Forward come to the same entry again. */
const placeKey = () => {
  const key = (window as unknown as { navigation?: NavigationLike }).navigation?.currentEntry?.key;
  return key ? `dodd.list:${key}` : null;
};

const scrollTo = (place: Place) => scrollers().forEach((el, i) => { if (el) el.scrollTop = place.tops[i] ?? 0; });

/** Focus in a list, and how many of its rows are shown. `ready`: its rows have been read. Back returns to the row that was opened, and focus on a row that goes away moves to the next one. `open`: the record beside the list. */
export function useListFocus(pageSize: number, ready: boolean, open?: string | null) {
  const list = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(pageSize);
  const back = useRef<Place | null>(null);
  const held = useRef<{ in: Element; row: number } | null>(null);
  const was = useRef(open);
  const covered = useRef(false);
  const rows = () => Array.from(list.current?.querySelectorAll(".dodd-row") ?? []);

  useLayoutEffect(() => {
    const key = placeKey();
    const kept = key && sessionStorage.getItem(key);
    if (!kept) return;
    // It stays in the storage until a list has gone back to it: the copy that loading.tsx draws comes first and never has rows.
    back.current = JSON.parse(kept) as Place;
    setLimit(back.current.limit);
  }, []);

  useLayoutEffect(() => {
    const place = back.current;
    if (place && ready && limit >= place.limit) {
      back.current = null;
      sessionStorage.removeItem(placeKey() ?? "");
      rows().map((row) => row.querySelector<HTMLElement>(LINK)).find((a) => a?.getAttribute("href") === place.href)?.focus({ preventScroll: true });
      scrollTo(place);
    }
    // React reports no blur for an element it removes, so this still names one that is gone.
    const was = held.current;
    if (!was || was.in.isConnected) return;
    held.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const all = rows();
    (all[Math.min(was.row, all.length - 1)]?.querySelector<HTMLElement>(LINK) ?? list.current)?.focus({ preventScroll: true });
  });

  // On a phone a record lies over its list, and the shorter page loses the scroll. The Side panel gives the focus back.
  useLayoutEffect(() => {
    if (open) covered.current = !list.current?.offsetParent;
    const key = was.current && !open ? placeKey() : null;
    was.current = open;
    const kept = key && sessionStorage.getItem(key);
    if (!kept) return;
    sessionStorage.removeItem(key);
    if (covered.current) scrollTo(JSON.parse(kept) as Place);
  });

  return {
    list, limit, setLimit,
    watch: {
      onFocus: (e: FocusEvent) => { held.current = { in: e.target, row: rows().findIndex((row) => row.contains(e.target)) }; },
      onBlur: () => { held.current = null; },
      onClickCapture: (e: MouseEvent) => {
        const href = (e.target as Element).closest(LINK)?.getAttribute("href");
        const key = placeKey();
        if (open || !href || !key || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        sessionStorage.setItem(key, JSON.stringify({ href, limit, tops: scrollers().map((el) => el?.scrollTop ?? 0) } satisfies Place));
      },
    },
  };
}
