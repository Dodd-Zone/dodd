"use client";

import { useLayoutEffect, type MouseEvent, type RefObject } from "react";
import { placeKey } from "@/components/page/use-list-focus";

const ROW = "a[data-part='title']";
const keyOf = () => { const at = placeKey(); return at && `${at}:link`; };

/**
 * Back gives the focus to the link that was opened, also when it is no row: a number, a line of Health, the link beside a heading.
 * The rows, and how far the page was scrolled, are those of useListFocus, so this comes after it. `ready`: the page has been read.
 */
export function useLinkFocus(page: RefObject<HTMLElement | null>, ready: boolean) {
  useLayoutEffect(() => {
    const key = ready && page.current && keyOf(), kept = key && sessionStorage.getItem(key);
    if (!kept) return;
    sessionStorage.removeItem(key);
    if (document.activeElement?.matches("input")) return;
    const { href, words } = JSON.parse(kept) as { href: string; words: string };
    // The number in it may be another one by now.
    const same = [...page.current!.querySelectorAll<HTMLElement>("a[href]")].filter((a) => a.getAttribute("href") === href);
    (same.find((a) => a.textContent === words) ?? same[0])?.focus({ preventScroll: true });
  }, [page, ready]);

  return (e: MouseEvent) => {
    const link = (e.target as Element).closest("a[href]"), key = keyOf();
    if (!link || !key || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (link.matches(ROW)) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({ href: link.getAttribute("href"), words: link.textContent }));
  };
}
