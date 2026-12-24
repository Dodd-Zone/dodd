"use client";

import { useLayoutEffect, type RefObject } from "react";

/**
 * `--room-above` on the page of a project: how much of the window its header still takes above the open tab. The record beside a list is as
 * high as what is left (app/styles/dodd-project.css), so its end is in view before anybody scrolls, and once the header is gone it has the whole window.
 */
export function useRoomAbove(page: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const at = page.current, view = at?.closest("main"), tab = at?.querySelector<HTMLElement>(":scope > [data-part='tab']");
    if (!at || !view || !tab) return;
    let asked = 0;
    const measure = () => {
      asked = 0;
      // Where the record begins: over the tab's own room, and under an alert that stands above the list.
      const list = tab.querySelector(":scope > .dodd-page");
      const top = list ? list.getBoundingClientRect().top - parseFloat(getComputedStyle(tab).paddingTop) : tab.getBoundingClientRect().top;
      at.style.setProperty("--room-above", `${Math.max(0, Math.round(top - view.getBoundingClientRect().top))}px`);
    };
    const later = () => { asked ||= requestAnimationFrame(measure); };
    measure();
    const sizes = new ResizeObserver(later);
    for (const part of [view, tab, ...at.children]) sizes.observe(part);
    view.addEventListener("scroll", later, { passive: true });
    return () => {
      cancelAnimationFrame(asked);
      sizes.disconnect();
      view.removeEventListener("scroll", later);
    };
  }, [page]);
}
