"use client";

import { useLayoutEffect, useState } from "react";

/** What was opened while loading.tsx stood there, only until the page has taken its place. */
const early = new Map<string, unknown>();

/**
 * What a button of the page has opened, or null. The buttons are there before the page is (loading.tsx draws the same list), and the page
 * then takes the place of that list: what was opened in it is still open. Whoever goes to another page instead finds nothing open later.
 */
export function useOpenedEarly<T>(name: string, loading: boolean) {
  const [opened, setOpened] = useState<T | null>(null);
  // React takes the old list away and puts the page there in one go: first this cleanup, then the effect below, then the microtask.
  useLayoutEffect(() => {
    if (!loading || opened === null) return;
    return () => {
      early.set(name, opened);
      queueMicrotask(() => early.delete(name));
    };
  }, [name, loading, opened]);
  useLayoutEffect(() => {
    if (!loading && early.has(name)) setOpened(early.get(name) as T);
  }, [name, loading]);
  return [opened, setOpened] as const;
}
