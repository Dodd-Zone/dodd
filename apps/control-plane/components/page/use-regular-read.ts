"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Reads a page again every `everyMs` while somebody can see it, and when they come back to it, for a page that also shows what no
 * event stream tells of. Before that it asks whether Dodd answers: Next leaves the page when a refresh finds no server, and what was
 * read before would be gone. `retry` is the same, at once. `asking` is on from the press until the refresh begins.
 */
export function useRegularRead(asOf: string | undefined, refresh: () => void, everyMs: number): { asking: boolean; retry: () => void } {
  const [asking, setAsking] = useState(false);
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  const read = useCallback(async () => {
    const answers = await fetch("/api/health?scope=web", { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
    if (answers) latest.current();
  }, []);

  useEffect(() => {
    if (!asOf) return;
    let last = Date.parse(asOf);
    const due = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < everyMs) return;
      last = Date.now();
      void read();
    };
    const clock = setInterval(due, Math.min(everyMs, 30_000));
    document.addEventListener("visibilitychange", due);
    return () => {
      clearInterval(clock);
      document.removeEventListener("visibilitychange", due);
    };
  }, [asOf, everyMs, read]);

  const retry = useCallback(() => {
    setAsking(true);
    void read().finally(() => setAsking(false));
  }, [read]);
  return { asking, retry };
}
