"use client";

// Leaving an open source (Back to sources, or the browser's Back) puts focus on that
// source's link in the list and scrolls it into view, as #334 does for the Library's
// reader. Next moves focus to the page root when the address changes; this runs after
// it, in the same commit. A group the link sits in is opened first: focus does not
// reach a link inside a shut <details>.

import { useEffect, useRef } from "react";

export function ReturnFocus({ sourceId }: { sourceId: string | null }) {
  const was = useRef<string | null>(sourceId);
  useEffect(() => {
    const left = was.current;
    was.current = sourceId;
    if (!left || sourceId) return;
    const link = [...document.querySelectorAll<HTMLAnchorElement>("a[data-source-id]")].find((a) => a.dataset.sourceId === left);
    if (!link) return;
    const group = link.closest("details");
    if (group) group.open = true;
    link.focus();
  }, [sourceId]);
  return null;
}
