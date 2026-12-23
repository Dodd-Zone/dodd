"use client";

import { useEffect } from "react";

/** Goes to the part that the address names. The browser looks for it before the tab has arrived. */
export function ToAnchor({ id }: { id: string }) {
  useEffect(() => {
    if (window.location.hash !== `#${id}`) return;
    const part = document.getElementById(id);
    part?.scrollIntoView();
    part?.focus({ preventScroll: true });
  }, [id]);
  return null;
}
