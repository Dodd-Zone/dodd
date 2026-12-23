"use client";

import { useEffect, useState } from "react";

const KEY = "dodd.overview.seen";
const MARKED_MS = 10 * 60_000;

/** `at`: when the page was last seen. `until`: how long each new entry keeps its mark, so that a reload doesn't end it early. */
interface Seen { at: string; until: Record<string, number> }

function stored(): Seen | null {
  try {
    const seen = JSON.parse(localStorage.getItem(KEY) ?? "null") as Seen | null;
    return seen && typeof seen.at === "string" && seen.until && typeof seen.until === "object" ? seen : null;
  } catch {
    return null;
  }
}

/**
 * Which entries came after the page was last seen: each is marked for 10 minutes. Kept in this browser only. The first visit marks
 * nothing, as everything would be new. A page in a tab that is not shown has not been seen.
 */
export function useNewMarks(items: readonly { id: string; at: string }[] | null, asOf: string | undefined, now: number): (id: string) => boolean {
  const [until, setUntil] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!items || !asOf) return;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      const seen = stored(), at = Date.parse(asOf);
      const kept = Object.fromEntries(Object.entries(seen?.until ?? {}).filter(([, end]) => end > at));
      for (const { id, at: when } of seen ? items : []) if (Date.parse(when) > Date.parse(seen!.at) && !(id in kept)) kept[id] = at + MARKED_MS;
      setUntil(kept);
      try {
        localStorage.setItem(KEY, JSON.stringify({ at: seen && Date.parse(seen.at) > at ? seen.at : asOf, until: kept } satisfies Seen));
      } catch { /* storage is full or off: nothing is marked at the next visit */ }
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [asOf]); // eslint-disable-line react-hooks/exhaustive-deps -- `items` belong to this read
  return (id) => (until[id] ?? 0) > now;
}
