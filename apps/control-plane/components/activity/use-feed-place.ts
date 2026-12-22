"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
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
 * `asks`: what the address asks for. After a change of it the rows are others, and nothing is held.
 */
export function useFeedPlace(root: RefObject<HTMLElement | null>, asks: string | undefined) {
  const held = useRef<{ row: Element; top: number } | null>(null);
  useEffect(() => { held.current = null; }, [asks]);

  useLayoutEffect(() => {
    const page = root.current!;
    const rows = page.querySelector<HTMLElement>("[data-part='rows']")!;
    const scroller = scrollerOf(page);
    const topOf = (row: Element) => row.getBoundingClientRect().top - rows.getBoundingClientRect().top;
    const hold = () => {
      const edge = scroller.getBoundingClientRect().top;
      const row = rows.querySelector(".dodd-row:hover") ?? rows.querySelector(".dodd-row:focus-within")
        ?? (scroller.scrollTop > 0 ? Array.from(rows.querySelectorAll(".dodd-row")).find((r) => r.getBoundingClientRect().bottom > edge) : null);
      held.current = row ? { row, top: topOf(row) } : null;
    };
    const changed = new MutationObserver(() => {
      const was = held.current;
      const by = was?.row.isConnected ? topOf(was.row) - was.top : 0;
      if (Math.abs(by) >= 1) {
        const short = scroller.scrollTop + by - (scroller.scrollHeight - scroller.clientHeight);
        // A list that does not fill the page can't be scrolled: it gets the room for it.
        if (short > 0) page.style.paddingBlockEnd = `${parseFloat(getComputedStyle(page).paddingBlockEnd) + short + Math.max(0, scroller.getBoundingClientRect().bottom - page.getBoundingClientRect().bottom)}px`;
        scroller.scrollTop += by;
      }
      if (was) hold();
    });
    changed.observe(rows, { childList: true, subtree: true });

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
    scroller.addEventListener("scroll", hold, { passive: true });
    return () => {
      changed.disconnect();
      rows.removeEventListener("pointerover", hold);
      rows.removeEventListener("pointerleave", hold);
      rows.removeEventListener("focusin", focused);
      rows.removeEventListener("click", leave, true);
      scroller.removeEventListener("scroll", hold);
    };
  }, [root]);
}
