"use client";

// For a dialog that belongs to the page under it: another page there closes it. The device's own Back closes it first where the browser
// asks (useCloseRequest in @dodd/ui); where it doesn't, on a desktop and on iOS, a step in the history changes the page under the dialog.

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

export function usePageLeft(left: () => void) {
  const pathname = usePathname();
  const openedOn = useRef(pathname);
  useEffect(() => {
    if (pathname !== openedOn.current) left();
  }, [pathname, left]);
  useEffect(() => {
    // A step in the history can also change the page without its path: a tab of System, the open record.
    const from = location.pathname + location.search;
    const step = () => { if (location.pathname + location.search !== from) left(); };
    window.addEventListener("popstate", step);
    return () => window.removeEventListener("popstate", step);
  }, [left]);
}
