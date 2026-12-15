"use client";
// Keeps the tab title true on a page that opens its records by shallow routing (Today, Tasks, Missions,
// Sessions): the address changes through the browser's own pushState/replaceState, so Next does not re-run
// the page's metadata. The title is made from the live address by the same function the server used
// (lib/page-titles.ts), so opening a record names it and closing it drops the name, with no state of its own.
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { fullTitle } from "@/lib/page-titles";

export function RecordTitle() {
  const path = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    const title = fullTitle(path, Object.fromEntries(params.entries()));
    if (document.title !== title) document.title = title;
  }, [path, params]);
  return null;
}
