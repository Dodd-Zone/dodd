"use client";

import { useEffect, useRef, useState } from "react";

/** Which sides of the board's scroller hold more columns. Measured again when `count` changes. */
export function useScrollEdges(count: number) {
  // Columns past either edge of the scrolling grid: an edge fade and a line of text say so (V60-76).
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setMore((m) => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      return m.left === left && m.right === right ? m : { left, right };
    });
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro.disconnect(); };
  }, [count]);
  return { scroller, more };
}
