"use client";

// The panel of the old pages, for a list on the page kit whose record has no side panel of its own yet. It is one file, so it can go with the last of them.

import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { Inspector } from "@/components/ui/Inspector";

export function OldPanel({ actions, ...props }: ComponentProps<typeof Inspector>) {
  return <Inspector {...props} actions={actions ? <>{actions}<ToastsAbove /></> : undefined} />;
}

/** Toasts stand above the buttons at the foot of the panel instead of on them, as with the Side panel and a Save bar. */
function ToastsAbove() {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const foot = mark.current!.parentElement!;
    const page = document.documentElement.style;
    let ours = "";
    const measure = () => {
      ours = `calc(max(${Math.round(innerHeight - foot.getBoundingClientRect().top)}px, var(--keyboard, 0px)) + var(--dodd-space-lg))`;
      page.setProperty("--toast-bottom", ours);
    };
    const size = new ResizeObserver(measure);
    size.observe(foot);
    addEventListener("resize", measure);
    return () => {
      size.disconnect();
      removeEventListener("resize", measure);
      if (page.getPropertyValue("--toast-bottom") === ours) page.removeProperty("--toast-bottom");
    };
  }, []);
  return <span ref={mark} hidden />;
}
