"use client";

import { useEffect, useRef, useState } from "react";
import { useRefresh } from "@/components/page/use-refresh";

/** Typing has paused, or the choice in an open list has. */
const PAUSE_MS = 250;

/**
 * Reads the page again when the address asks for something else than what is shown: the server filters the feed, and the page kit changes
 * the address without a read. `wanted` and `have` are the values of the address and the rows' own, as JSON; `query` is the address as it
 * stands. Before a read it asks whether the dashboard answers at all, because Next leaves the page for the browser's error page when it does not.
 */
export function useFeedRead(query: string, wanted: string | undefined, have: string | undefined, now: boolean) {
  const [, refresh] = useRefresh();
  const [lost, setLost] = useState<string>();
  const latest = useRef(query);
  /** Rows that are there at once are the ones Next kept for Back: what happened since is missing. */
  const kept = useRef(have !== undefined);

  /** Whether the dashboard answered. */
  const read = async () => {
    try {
      await fetch("/icon.svg", { method: "HEAD", cache: "no-store" });
    } catch {
      setLost(wanted);
      return false;
    }
    setLost(undefined);
    if (latest.current === query) refresh();
    return true;
  };
  // By the address as it stands, also when its values are the same as before (a space typed): Next drops a read on its way when it changes.
  useEffect(() => {
    latest.current = query;
    if (!have || (wanted === have && !kept.current)) return;
    const soon = setTimeout(() => {
      kept.current = false;
      void read();
    }, now || wanted === have ? 0 : PAUSE_MS);
    return () => clearTimeout(soon);
  }, [query, wanted, have]); // eslint-disable-line react-hooks/exhaustive-deps -- a new address or a new answer, nothing else

  const failed = Boolean(have) && lost !== undefined && lost === wanted && wanted !== have;
  return { reading: Boolean(have) && wanted !== have && !failed, failed, retry: read };
}
