"use client";

import { useLayoutEffect, type MouseEvent, type RefObject } from "react";
import { placeKey } from "@/components/page/use-list-focus";

const ROW = "a[data-part='title']";
/** `nth`: among those with the same address and words. "Tasks due this week" stands beside its heading and under a long list. */
interface Pressed { href: string; words: string; nth: number }
const twins = (page: Element, href: string, words: string) => [...page.querySelectorAll<HTMLElement>("a[href]")].filter((a) => a.getAttribute("href") === href && a.textContent === words);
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
    if (document.activeElement?.matches("input, textarea, select, [contenteditable]")) return;
    const { href, words, nth } = JSON.parse(kept) as Pressed;
    const same = twins(page.current!, href, words);
    // The number in it may be another one by now.
    (same[nth] ?? same[0] ?? page.current!.querySelector<HTMLElement>(`a[href="${CSS.escape(href)}"]`))?.focus({ preventScroll: true });
  }, [page, ready]);

  return (e: MouseEvent) => {
    const link = (e.target as Element).closest<HTMLElement>("a[href]"), key = keyOf();
    if (!link || !key || !page.current || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (link.matches(ROW)) sessionStorage.removeItem(key);
    else {
      const href = link.getAttribute("href")!, words = link.textContent;
      sessionStorage.setItem(key, JSON.stringify({ href, words, nth: twins(page.current, href, words).indexOf(link) } satisfies Pressed));
    }
  };
}
