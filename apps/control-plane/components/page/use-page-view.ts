"use client";

import { useEffect, useReducer } from "react";
import type { PageView } from "@/lib/pages/page-view";

/** What a page hands to the kit: its loader's promise. Nothing at all while the page itself is on its way (loading.tsx). */
export type Loading<T> = PageView<T> | Promise<PageView<T>> | undefined;

/** The views that have arrived, by their promise. Next keeps the promise of a page for Back, which then shows its rows at once. */
const arrived = new WeakMap<object, unknown>();

/** The view, or null while it is read. A read that breaks off on the way, so that the loader could not say why, is `error` too. */
export function usePageView<T extends object>(view: Loading<T>, blank: T): PageView<T> | null {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const promise = view && "then" in view ? view : null;
  const got = promise && (arrived.get(promise) as PageView<T> | undefined);
  useEffect(() => {
    if (!promise) return;
    // It may have arrived after this was drawn, for another part of the page that waits for the same one.
    if (arrived.has(promise)) return got ? undefined : draw();
    let here = true;
    const settle = (v: PageView<T>) => {
      arrived.set(promise, v);
      if (here) draw();
    };
    promise.then(settle, () => settle({ ...blank, partial: [], counts: {}, asOf: new Date().toISOString(), error: { name: "This page", reason: "The connection ended before the data arrived" } }));
    return () => { here = false; };
  }, [promise]); // eslint-disable-line react-hooks/exhaustive-deps -- `blank` is only the shape
  return (promise ? got : (view as PageView<T> | undefined)) ?? null;
}
