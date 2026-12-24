"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * A change of only the `#…` part of an address (a link to a section of this page) makes a history entry that Next did not write, and
 * Next ignores Back onto such an entry: the panel of a record opened from there would stay open. Writing the address again,
 * unchanged, hands the entry to Next. Only this page's own entries: written from here, another page's would show this one.
 */
export function useAdoptedEntries() {
  const path = usePathname();
  useEffect(() => {
    const adopt = () => {
      if (window.history.state === null && window.location.pathname === path) window.history.replaceState(null, "", window.location.href);
    };
    window.addEventListener("popstate", adopt);
    return () => window.removeEventListener("popstate", adopt);
  }, [path]);
}
