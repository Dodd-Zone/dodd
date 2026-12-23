"use client";

import { useLayoutEffect, useState } from "react";

const keyOf = (name: string) => `dodd.folds:${name}`;

/**
 * Which groups of a list are closed, kept in this browser under `name`, not in the address. The group of the open record
 * (`holds`, for the record `because`) is open whatever is kept, until it is closed by hand: a link to a record shows it.
 */
export function useGroupFolds(name: string | undefined, holds?: string, because?: string) {
  const [closed, setClosed] = useState<string[]>([]);
  const [refused, setRefused] = useState<string>();
  useLayoutEffect(() => {
    let kept: unknown;
    try {
      kept = JSON.parse((name && localStorage.getItem(keyOf(name))) || "[]");
    } catch { /* no storage, or not ours: every group is open */ }
    setClosed(Array.isArray(kept) ? kept.filter((id) => typeof id === "string") : []);
  }, [name]);

  return {
    isOpen: (id: string) => !closed.includes(id) || (id === holds && because !== refused),
    fold: (id: string, open: boolean) => {
      const next = open ? closed.filter((c) => c !== id) : [...new Set([...closed, id])];
      if (id === holds) setRefused(open ? undefined : because);
      setClosed(next);
      try {
        if (name) localStorage.setItem(keyOf(name), JSON.stringify(next));
      } catch { /* it holds until the page is left */ }
    },
  };
}
