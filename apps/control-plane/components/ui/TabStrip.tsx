"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** A navigation strip that follows its selected link without scrolling the page. */
export function TabStrip({ label, current, section, className, children }: {
  label: string;
  current: string;
  /** What the tabs belong to, drawn before the first one (dodd-topbar.css). `label` says it to a screen reader. */
  section?: string;
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);

  function reveal(strip: HTMLElement, link: HTMLElement | null) {
    if (!link || strip.clientWidth === 0 || strip.scrollWidth <= strip.clientWidth) return;
    const start = strip.getBoundingClientRect().left + strip.clientLeft;
    const end = start + strip.clientWidth;
    const tab = link.getBoundingClientRect();
    // Keep the current link clear of the edge fade when more tabs follow it.
    if (tab.left < start + 16 || tab.width > strip.clientWidth - 32) strip.scrollLeft += tab.left - start - 16;
    else if (tab.right > end - 16) strip.scrollLeft += tab.right - end + 16;
  }

  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const updateCue = () => {
      strip.toggleAttribute("data-earlier-tabs", strip.scrollLeft > 1);
      strip.toggleAttribute("data-more-tabs", strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1);
    };
    const update = () => {
      reveal(strip, strip.querySelector('[aria-current="page"]'));
      updateCue();
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(strip);
    for (const tab of strip.children) observer.observe(tab);
    strip.addEventListener("scroll", updateCue, { passive: true });
    return () => {
      observer.disconnect();
      strip.removeEventListener("scroll", updateCue);
    };
  }, [current]);

  return (
    <nav
      ref={ref}
      aria-label={label}
      data-section={section}
      className={className}
      onFocus={(event) => reveal(event.currentTarget, event.target.closest("a"))}
    >
      {children}
    </nav>
  );
}
