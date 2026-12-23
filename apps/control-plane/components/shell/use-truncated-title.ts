"use client";

import { useEffect, useRef } from "react";

/** A title, a context line or a level of the trail cut short by the bar's width carries its whole text as a tooltip. */
export function useTruncatedTitle<T extends HTMLElement>(text: string) {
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
