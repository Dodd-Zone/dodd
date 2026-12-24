"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { untilBack } from "./page-asks";
import { sameDashboard } from "./use-refresh";

/**
 * Reads a page again every `everyMs` while somebody can see it, and when they come back to it, for a page that also shows what no
 * event stream tells of. As every read that nobody asked for, it first asks whether the same dashboard answers. `retry` was pressed, so
 * it reads from a new build, too. Without an answer a message says so, and it reads when the dashboard is back.
 * `asking` is on from the press until the refresh begins.
 */
export function useRegularRead(asOf: string | undefined, refresh: () => void, everyMs: number): { asking: boolean; retry: () => void } {
  const [asking, setAsking] = useState(false);
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  useEffect(() => {
    if (!asOf) return;
    let last = Date.parse(asOf);
    const due = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < everyMs) return;
      last = Date.now();
      void sameDashboard().then((same) => { if (same) latest.current(); });
    };
    const clock = setInterval(due, Math.min(everyMs, 30_000));
    document.addEventListener("visibilitychange", due);
    return () => {
      clearInterval(clock);
      document.removeEventListener("visibilitychange", due);
    };
  }, [asOf, everyMs]);

  const retry = useCallback(async () => {
    setAsking(true);
    const answers = await fetch("/api/health?scope=web", { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
    if (answers) latest.current();
    else void untilBack().then(() => latest.current());
    setAsking(false);
  }, []);
  return { asking, retry };
}
