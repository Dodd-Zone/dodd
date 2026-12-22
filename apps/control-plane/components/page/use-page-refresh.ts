"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { sameDashboard, useRefresh } from "./use-refresh";

/** Changes that come together are one refresh. */
const TOGETHER_MS = 150;

/**
 * Reads the page again when `events`, an event stream, says that something changed, and when it is back after it was lost, if the
 * same dashboard still answers. What the browser holds (focus, scroll, typed text) stays. `now` moves on by itself, for the times in the rows.
 */
export function usePageRefresh(asOf: string | undefined, events?: string) {
  const query = useSearchParams().toString();
  const [refreshing, refresh] = useRefresh();
  const [tick, setTick] = useState(0);
  const [changes, setChanges] = useState(0);
  const asked = useRef(0);
  const read = useRef(0);
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });

  useEffect(() => {
    if (!events) return;
    const stream = new EventSource(events);
    let lost = false;
    stream.onmessage = () => setChanges((n) => n + 1);
    stream.onerror = () => { lost = true; };
    stream.onopen = () => {
      if (lost) setChanges((n) => n + 1);
      lost = false;
    };
    return () => stream.close();
  }, [events]);

  useEffect(() => {
    read.current = asked.current;
    const clock = setInterval(() => setTick(Date.now()), 60_000);
    return () => clearInterval(clock);
  }, [asOf]);

  // Next drops a refresh on its way when the address changes (a letter typed in the search), so it is asked for again.
  useEffect(() => {
    if (changes === read.current) return;
    let dropped = false;
    const soon = setTimeout(async () => {
      asked.current = changes;
      if (await sameDashboard() && !dropped) latest.current();
    }, TOGETHER_MS);
    return () => {
      dropped = true;
      clearTimeout(soon);
    };
  }, [changes, query]);

  return { now: Math.max(tick, asOf ? Date.parse(asOf) : 0), refreshing, refresh };
}
