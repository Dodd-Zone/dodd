"use client";

import { useRouter } from "next/navigation";
import { useEffect, useReducer, useTransition } from "react";

const AGAIN_MS = 250;

/**
 * router.refresh() that always arrives. Now and then React does not notice that the answer it waits for is there: the refresh stays
 * suspended, and the page on "Retrying…", until something else on the page changes. So something changes while it is on its way.
 */
export function useRefresh(): [refreshing: boolean, refresh: () => void] {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [, change] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!refreshing) return;
    const again = setInterval(change, AGAIN_MS);
    return () => clearInterval(again);
  }, [refreshing]);
  return [refreshing, () => start(() => router.refresh())];
}
