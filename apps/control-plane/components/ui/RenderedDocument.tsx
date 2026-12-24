"use client";

// The Document of the package for HTML from renderMarkdown (lib/markdown.ts), as RenderedMarkdown is for the old pages: the placeholders for
// pictures from other websites work in it (lib/outside-pictures.ts). scripts/outside-pictures.selftest.ts fails when a page uses Document itself.

import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { Document } from "@dodd/ui";
import { watchPictures } from "@/lib/outside-pictures";

export function RenderedDocument(props: Omit<ComponentProps<typeof Document>, "ref">) {
  const { html, headingLevel } = props;
  const text = useRef<HTMLElement>(null);
  useLayoutEffect(() => (text.current ? watchPictures(text.current) : undefined), [html, headingLevel]);
  return <Document {...props} ref={text} />;
}
