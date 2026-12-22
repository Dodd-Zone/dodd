"use client";

// The one place where HTML from renderMarkdown (lib/markdown.ts) enters a page. It makes the placeholders
// for pictures from other websites work (lib/outside-pictures.ts). scripts/outside-pictures.selftest.ts
// fails when a page sets such HTML itself.

import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { watchPictures } from "@/lib/outside-pictures";

export function RenderedMarkdown({ html, className, as: Tag = "article", bodyRef }: {
  html: string;
  className?: string;
  as?: "article" | "div";
  /** The element, for a page that adds its own behaviour to it. */
  bodyRef?: RefObject<HTMLDivElement | null>;
}) {
  const own = useRef<HTMLDivElement>(null);
  const ref = bodyRef ?? own;
  // React 19 writes innerHTML again whenever this object is a new one, which would undo a loaded picture.
  const inner = useMemo(() => ({ __html: html }), [html]);
  useLayoutEffect(() => (ref.current ? watchPictures(ref.current) : undefined), [ref, inner]);
  return <Tag ref={ref} className={className} dangerouslySetInnerHTML={inner} />;
}
