"use client";

import { useState } from "react";
import type { PageView } from "@/lib/pages/page-view";
import { usePageView, type Loading } from "./use-page-view";

/** The last view that was read without an error, for what stands outside the list and needs it too. It stays while the next one is on its way. */
export function useLastView<T extends object>(view: Loading<T>, blank: T): PageView<T> | null {
  const arrived = usePageView(view, blank);
  const [last, setLast] = useState(arrived?.error ? null : arrived);
  if (arrived && !arrived.error && arrived !== last) setLast(arrived);
  return arrived && !arrived.error ? arrived : last;
}
