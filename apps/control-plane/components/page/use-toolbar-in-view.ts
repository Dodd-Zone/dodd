"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { BESIDE } from "./use-list-steps";

/**
 * Beside an open record the toolbar stays in view (app/styles/dodd-page.css), and the rows go under it. Its height is `--toolbar-height`
 * on the list, so that a row which is scrolled to stops below it, however many lines it has. `chosen()`: a filter or the search is about
 * to change by hand. In a list that is scrolled down its first row comes into view then, as the page has no other sign of what was found.
 */
export function useToolbarInView(list: RefObject<HTMLElement | null>, open: string | null | undefined, values: unknown) {
  const column = () => list.current?.closest<HTMLElement>("[data-part='list']");
  const bar = () => column()?.querySelector<HTMLElement>(":scope > .dodd-toolbar");
  const measure = () => column()?.style.setProperty("--toolbar-height", `${bar()?.offsetHeight ?? 0}px`);
  useLayoutEffect(() => {
    const toolbar = bar();
    if (!toolbar) return;
    measure(); // a record that opens narrows it, and scrolls its row into view before the observer says so
    const watch = new ResizeObserver(measure);
    watch.observe(toolbar);
    return () => watch.disconnect();
  }, [list, open]); // eslint-disable-line react-hooks/exhaustive-deps -- `measure` reads the page

  const byHand = useRef(false);
  const now = JSON.stringify(values);
  useLayoutEffect(() => {
    if (!byHand.current) return;
    byHand.current = false;
    const toolbar = bar();
    if (!open || !toolbar || !window.matchMedia(BESIDE).matches) return;
    measure(); // the search takes the whole line with the focus, and "Clear" comes with the first filter
    if (list.current!.getBoundingClientRect().top < toolbar.getBoundingClientRect().bottom - 1) list.current!.scrollIntoView({ block: "start" });
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each change
  return () => { byHand.current = true; };
}
