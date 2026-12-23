"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import type { NavigationLike } from "@/lib/use-detail-param";

const EVENT = "a[data-event]";
const leftKey = () => `dodd.feed:${(window as unknown as { navigation?: NavigationLike }).navigation?.currentEntry?.key}`;

function scrollerOf(el: HTMLElement): HTMLElement {
  for (let up = el.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return document.documentElement;
}

/**
 * Keeps the reader's place in the feed, `root`.
 * - New rows come in at the top. The browser keeps a scrolled page still, but not one at its very top, and not when a row leaves the middle
 *   for the top (a job that ran again). So the row under the pointer, else the one with the focus, else the first in view stays where it is.
 * - The page kit finds the row to go Back to by its address, and several events can have the same record: this one goes by the event.
 * `chosen`: the filters the rows were read for. With others the rows are others, and nothing is held.
 * The answer says whether somebody is on a row or has gone down the list.
 */
export function useFeedPlace(root: RefObject<HTMLElement | null>, chosen: string | undefined): () => boolean {
  /** The row to keep, and after it the others in view, for when it goes away itself. */
  const held = useRef<{ row: Element; top: number }[]>([]);
  const start = useRef<() => void>(undefined);

  useLayoutEffect(() => {
    const page = root.current!;
    const rows = page.querySelector<HTMLElement>("[data-part='rows']")!;
    const scroller = scrollerOf(page);
    const topOf = (row: Element) => row.getBoundingClientRect().top - rows.getBoundingClientRect().top;
    /** Scrolls to `top`. A list that does not reach that far gets the room for it below, and only as long as it needs it. */
    const scrollTo = (top: number) => {
      page.style.paddingBlockEnd = "";
      const short = top - (scroller.scrollHeight - scroller.clientHeight);
      if (top > 0 && short > 0) page.style.paddingBlockEnd = `${parseFloat(getComputedStyle(page).paddingBlockEnd) + short + Math.max(0, scroller.getBoundingClientRect().bottom - page.getBoundingClientRect().bottom)}px`;
      scroller.scrollTop = top;
    };
    const hold = () => {
      const { top, bottom } = scroller.getBoundingClientRect();
      const inView = Array.from(rows.querySelectorAll(".dodd-row")).filter((r) => { const at = r.getBoundingClientRect(); return at.bottom > top && at.top < bottom; });
      const on = inView.find((r) => r.matches(":hover")) ?? inView.find((r) => r.matches(":focus-within"));
      held.current = (on ? [on, ...inView] : scroller.scrollTop > 0 ? inView : []).map((row) => ({ row, top: topOf(row) }));
    };
    const changed = new MutationObserver(() => {
      const was = held.current.find(({ row }) => row.isConnected);
      const by = was ? topOf(was.row) - was.top : 0;
      if (Math.abs(by) >= 1) scrollTo(scroller.scrollTop + by);
      hold();
    });
    changed.observe(rows, { childList: true, subtree: true });
    // A day that is folded, another width: the rows stand elsewhere, and no row is new.
    const resized = new ResizeObserver(hold);
    resized.observe(rows);
    const scrolled = () => {
      if (page.style.paddingBlockEnd) scrollTo(scroller.scrollTop);
      hold();
    };
    start.current = () => {
      page.style.paddingBlockEnd = "";
      hold();
    };

    const goBack = (to: Element | null) => {
      const left = sessionStorage.getItem(leftKey());
      const link = to?.closest<HTMLElement>(EVENT);
      if (!left || !link || !rows.contains(link)) return;
      sessionStorage.removeItem(leftKey());
      if (link.dataset.event !== left) Array.from(rows.querySelectorAll<HTMLElement>(EVENT)).find((a) => a.dataset.event === left)?.focus({ preventScroll: true });
    };
    const focused = (e: FocusEvent) => { goBack(e.target as Element); hold(); };
    const leave = (e: MouseEvent) => {
      const event = (e.target as Element).closest<HTMLElement>(EVENT)?.dataset.event;
      if (event && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) sessionStorage.setItem(leftKey(), event);
    };
    goBack(document.activeElement); // the list may have been there, and gone back, before this
    rows.addEventListener("pointerover", hold);
    rows.addEventListener("pointerleave", hold);
    rows.addEventListener("focusin", focused);
    rows.addEventListener("click", leave, true);
    scroller.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      changed.disconnect();
      resized.disconnect();
      rows.removeEventListener("pointerover", hold);
      rows.removeEventListener("pointerleave", hold);
      rows.removeEventListener("focusin", focused);
      rows.removeEventListener("click", leave, true);
      scroller.removeEventListener("scroll", scrolled);
    };
  }, [root]);

  // Before the observer hears of the new rows, which then stand where they are held.
  useLayoutEffect(() => start.current?.(), [chosen]);
  return () => held.current.length > 0;
}
