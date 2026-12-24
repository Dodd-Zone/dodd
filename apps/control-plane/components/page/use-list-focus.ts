"use client";

import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent } from "react";
import type { NavigationLike } from "@/lib/use-detail-param";
import { RECORD } from "./use-list-steps";

const LINK = "a[data-part='title']";
/** What scrolls a page: the page on a wide screen, the app on a phone. */
const SCROLLERS = [".page-container", ".app"];
const scrollers = () => SCROLLERS.map((s) => document.querySelector(s));

interface Place {
  /** The address it is of. */
  at: string;
  /** The row to focus: the one that was opened last. */
  href: string;
  limit: number;
  tops: number[];
  /** Its title, for rows with the same address, such as the steps of a roadmap. */
  title?: string;
}
const linkOf = (a: Element): Pick<Place, "href" | "title"> => ({ href: a.getAttribute("href") ?? "", title: a.textContent ?? undefined });
/** The row that was opened; one with its address when its title is gone. */
const openedRow = (rows: Element[], { href, title }: Pick<Place, "href" | "title">) => {
  const same = rows.map((row) => row.querySelector<HTMLElement>(LINK)).filter((a) => a?.getAttribute("href") === href);
  return same.find((a) => a!.textContent === title) ?? same[0];
};
/** Where a list was left, by its entry in the history: Back and Forward come to the same entry again. So does a change of tab, with another address. */
export const placeKey = () => {
  const key = (window as unknown as { navigation?: NavigationLike }).navigation?.currentEntry?.key;
  return key ? `dodd.list:${key}` : null;
};
/** The page, and which of its tabs: what a change of tab changes, and a filter or an open record does not. */
const pageAddress = () => `${window.location.pathname}?${new URLSearchParams(window.location.search).get("tab") ?? ""}`;
/** What was kept under `key` for the page that is open. What another tab left there is thrown away. */
function keptPlace(key: string | null): Place | null {
  const kept = key && sessionStorage.getItem(key);
  if (!kept) return null;
  const place = JSON.parse(kept) as Place;
  if (place.at === pageAddress()) return place;
  sessionStorage.removeItem(key);
  return null;
}

const scrolled = () => scrollers().map((el) => el?.scrollTop ?? 0);
const scrollTo = (tops: number[]) => scrollers().forEach((el, i) => { if (el) el.scrollTop = tops[i] ?? 0; });
const topOf = (el: Element) => el.getBoundingClientRect().top;
/** How far a list can grow before the page around it does: the panel beside it can be higher. */
function roomBelow(rows: Element): number {
  const [page, column, around] = [scrollers()[0], rows.closest("[data-part='list']"), rows.closest(".dodd-page")];
  if (!page || !column || !around) return 0;
  const end = topOf(page) - page.scrollTop + page.scrollHeight - parseFloat(getComputedStyle(around).paddingBottom);
  return Math.max(0, end - column.getBoundingClientRect().bottom);
}

/** Focus in a list, and how many of its rows are shown. `ready`: its rows have been read. Back returns to the row that was opened, and focus on a row that goes away moves to the next one. `open`: the record beside the list. */
export function useListFocus(pageSize: number, ready: boolean, open?: string | null) {
  const list = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(pageSize);
  const back = useRef<Place | null>(null);
  const held = useRef<{ in: Element; row: number } | null>(null);
  /** What took the focus of a row that went away, until the focus goes on from there. */
  const movedTo = useRef<Element | null>(null);
  const rows = () => Array.from(list.current?.querySelectorAll(RECORD) ?? []);

  const path = usePathname();
  const last = useRef<Pick<Place, "href" | "title">>({ href: "" });
  /** `limit`: null while there is no place to keep. */
  const leaving = useRef<{ key: string; at: string; limit: number | null } | null>(null);
  useLayoutEffect(() => {
    const kept = keptPlace(placeKey());
    if (!kept) return;
    // It stays in the storage until a list has gone back to it: the copy that loading.tsx draws comes first and never has rows.
    back.current = kept;
    setLimit(kept.limit);
  }, []);

  useLayoutEffect(() => {
    const place = back.current;
    if (place && ready && limit >= place.limit) {
      back.current = null;
      last.current = { href: place.href, title: place.title };
      sessionStorage.removeItem(placeKey() ?? "");
      // Whoever types in the search by now stays there.
      if (!document.activeElement?.matches("input")) {
        openedRow(rows(), place)?.focus({ preventScroll: true });
        scrollTo(place.tops);
        // A record covered the tabs of the top bar on a phone. They come back right after this, and the browser scrolls on by their height.
        queueMicrotask(() => scrollTo(place.tops));
      }
    }
    // React reports no blur for an element it removes, so this still names one that is gone.
    const was = held.current;
    if (!was || was.in.isConnected) return;
    held.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const all = rows();
    const next = all[Math.min(was.row, all.length - 1)]?.querySelector<HTMLElement>(LINK) ?? list.current;
    movedTo.current = next;
    next?.focus({ preventScroll: true });
  });

  // Whoever leaves without a press on a row, such as with Forward, comes back to the place, too. Not from a list without rows, and not
  // under the key of the page that comes next: the address changes before the list goes.
  useLayoutEffect(() => {
    const key = window.location.pathname === path ? placeKey() : null;
    if (key) leaving.current = { key, at: pageAddress(), limit: ready && !back.current ? limit : null };
  });
  useLayoutEffect(() => () => {
    if (!leaving.current) return;
    const { key, at, limit } = leaving.current;
    // Another tab has this entry now. Nobody comes back to this one with Back, and a press on its tab starts at the top.
    if (key === placeKey() && at !== pageAddress()) return sessionStorage.removeItem(key);
    if (limit === null) return;
    const row = list.current?.contains(document.activeElement) ? document.activeElement!.closest(RECORD)?.querySelector(LINK) : null;
    sessionStorage.setItem(key, JSON.stringify({ at, ...(row ? linkOf(row) : last.current), limit, tops: scrolled() } satisfies Place));
  }, []);

  // Beside a record the list is narrower and its rows are higher; on a phone the record lies over it. The open row stays where it stood,
  // and once the record is closed, whoever has not scrolled meanwhile has the old place again, to the pixel.
  // One record can stand in several lists of a page: then it is the row that was pressed.
  const marked = () => {
    const open = [...(list.current?.querySelectorAll(`${RECORD}[data-selected]`) ?? [])];
    return (last.current.href && openedRow(open, last.current)?.closest(RECORD)) || (open[0] ?? null);
  };
  const shown = useRef(open);
  const before = useRef<{ covered: boolean; tops: number[]; rows: Map<Element, number>; marked: Element | null } | null>(null);
  const opened = useRef<{ id: string; was: number[]; now?: number[] } | null>(null);
  // While drawing: after that the old places are gone.
  if (!shown.current !== !open && list.current) before.current = { covered: !list.current.offsetParent, tops: scrolled(), rows: new Map(rows().map((row) => [row, topOf(row)])), marked: marked() };
  useLayoutEffect(() => {
    const id = shown.current;
    shown.current = open;
    const old = before.current;
    before.current = null;
    if (!old) return;
    const keep = (row: Element | null) => {
      const top = row && old.rows.get(row);
      if (typeof top !== "number") return;
      const back = () => scrollers().forEach((el) => { if (el) el.scrollTop += topOf(row!) - top; });
      back();
      const rest = topOf(row!) - top;
      if (rest < 1 || !open) return;
      // A short list ends before the page has scrolled that far. It gets the room below its rows for as long as a record is open.
      list.current!.style.paddingBottom = `${Math.ceil(rest + roomBelow(list.current!))}px`;
      back();
    };
    // Each after the panel has moved the focus, which may scroll too, and before anything is painted.
    if (open) {
      const now: { id: string; was: number[]; now?: number[] } = { id: open, was: old.tops };
      opened.current = now;
      queueMicrotask(() => {
        if (!list.current?.offsetParent) return;
        keep(marked());
        // Not under the toolbar, which stays in view beside a record.
        marked()?.scrollIntoView({ block: "nearest" });
        now.now = scrolled();
      });
      return;
    }
    const key = placeKey();
    const kept = keptPlace(key);
    if (kept) sessionStorage.removeItem(key!);
    const beside = opened.current?.id === id ? opened.current : null;
    const place = beside?.was ?? kept?.tops ?? null;
    queueMicrotask(() => {
      list.current?.style.removeProperty("padding-bottom");
      // The focus was in the record: it goes to the row of that one, not to the row that was opened first.
      if (!document.activeElement || document.activeElement === document.body) old.marked?.querySelector<HTMLElement>(LINK)?.focus({ preventScroll: true });
      if (place && (old.covered || String(beside?.now) === String(old.tops))) scrollTo(place);
      else keep(old.marked);
    });
  });

  return {
    list, limit, setLimit, movedTo,
    watch: {
      onFocus: (e: FocusEvent) => {
        held.current = { in: e.target, row: rows().findIndex((row) => row.contains(e.target)) };
        // The same one again, such as after another window, is still the one that the focus was moved to.
        if (movedTo.current !== e.target) movedTo.current = null;
      },
      onBlur: () => { held.current = null; },
      onClickCapture: (e: MouseEvent) => {
        const link = (e.target as Element).closest(LINK);
        const key = placeKey();
        if (link?.getAttribute("href")) last.current = linkOf(link);
        if (open || !link?.getAttribute("href") || !key || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        sessionStorage.setItem(key, JSON.stringify({ at: pageAddress(), ...linkOf(link), limit, tops: scrolled() } satisfies Place));
      },
    },
  };
}
