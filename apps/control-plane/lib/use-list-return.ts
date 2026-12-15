"use client";

// Coming back from the Library reader to its list (the "Back to the list" link
// or Escape): the list is where it was, and focus is on the row that was open.
// Below 1180px the reader replaces the list, and a hidden list loses its scroll
// position and the focus that was on it. On a phone the page is the scroller,
// so the scroll offsets of the list pane, the page body and the app are all kept.

import { useCallback, useEffect, useRef } from "react";

const SCROLLERS = [".lib-scroll", ".libpage-body", ".app"];

export function useListReturn(selectedId: string | null) {
  const saved = useRef<number[] | null>(null);
  const returning = useRef(false);
  const lastId = useRef<string | null>(null);

  /** Call when an item opens from the list. */
  const remember = useCallback(() => {
    if (selectedId) return; // already reading: the list's place was kept when the reader opened
    saved.current = SCROLLERS.map((s) => document.querySelector(s)?.scrollTop ?? 0);
  }, [selectedId]);

  /** Call when the reader is closed to get back to the list (Back, Escape). */
  const markReturn = useCallback(() => {
    returning.current = true;
  }, []);

  // The browser's own Back (or a phone's back gesture) from the reader is a return too.
  // Only while an item is open: Forward into the reader is not a return.
  const current = useRef(selectedId);
  useEffect(() => {
    current.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    const onPop = () => {
      if (current.current) returning.current = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (selectedId) {
      lastId.current = selectedId;
      returning.current = false; // reader to reader (Back from item B to item A) is not a return
      return;
    }
    const offsets = saved.current;
    const id = lastId.current;
    saved.current = null;
    lastId.current = null;
    if (!returning.current) return;
    returning.current = false;
    if (offsets) SCROLLERS.forEach((s, i) => {
      const el = document.querySelector(s);
      if (el) el.scrollTop = offsets[i];
    });
    const row = id ? document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"] .lib-row-hit`) : null;
    (row ?? document.querySelector<HTMLElement>(".lib-list"))?.focus();
  }, [selectedId]);

  return { remember, markReturn };
}
