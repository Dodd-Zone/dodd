"use client";

import { useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState, useTransition } from "react";

/** Typing has paused, or the choice in an open list has. */
const PAUSE_MS = 250;
const AGAIN_MS = 250;

/**
 * Reads the page again when the address asks for something else than what is shown: the server filters the feed, and the page kit changes
 * the address without a read. `wanted` and `have` are the address and the rows' own, as JSON. Before a read it asks whether the dashboard
 * answers at all, because Next leaves the page for the browser's error page when it does not.
 */
export function useFeedRead(wanted: string | undefined, have: string | undefined, now: boolean) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [lost, setLost] = useState<string>();
  const asked = useRef<string>(undefined);
  const [, change] = useReducer((n: number) => n + 1, 0);

  const read = async () => {
    asked.current = wanted;
    try {
      await fetch("/icon.svg", { method: "HEAD", cache: "no-store" });
    } catch {
      return setLost(wanted);
    }
    setLost(undefined);
    if (asked.current === wanted) start(() => router.refresh());
  };
  useEffect(() => {
    if (!have || wanted === have || wanted === asked.current) return;
    const soon = setTimeout(() => void read(), now ? 0 : PAUSE_MS);
    return () => clearTimeout(soon);
  }, [wanted, have]); // eslint-disable-line react-hooks/exhaustive-deps -- a new address or a new answer, nothing else

  // Now and then React does not notice that the answer is there until something else on the page changes.
  useEffect(() => {
    if (!refreshing) return;
    const again = setInterval(change, AGAIN_MS);
    return () => clearInterval(again);
  }, [refreshing]);

  const failed = Boolean(have) && lost !== undefined && lost === wanted && wanted !== have;
  return { reading: Boolean(have) && wanted !== have && !failed, failed, retry: () => void read() };
}
