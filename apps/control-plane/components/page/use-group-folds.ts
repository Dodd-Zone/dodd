"use client";

import { useLayoutEffect, useState } from "react";

const keyOf = (name: string) => `dodd.folds:${name}`;

/** A group that begins closed, and was opened by hand. */
const openedOf = (id: string) => `open:${id}`;

/**
 * Which groups of a list are closed, kept in this browser under `name`, not in the address. `begins`: the ones that are closed until
 * somebody opens them, or while `narrowed`, when a search or a filter looks for what is in them. The group of the open record (`holds`, for the record `because`) is open whatever is kept, until it is closed by
 * hand: a link to a record shows it.
 */
export function useGroupFolds(name: string | undefined, holds?: string, because?: string, begins: readonly string[] = [], narrowed = false) {
  const [kept, setKept] = useState<string[]>([]);
  const [refused, setRefused] = useState<string>();
  const [byHand, setByHand] = useState<string[]>([]);
  useLayoutEffect(() => {
    let stored: unknown;
    try {
      stored = JSON.parse((name && localStorage.getItem(keyOf(name))) || "[]");
    } catch { /* no storage, or not ours: every group is as it begins */ }
    setKept(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
  }, [name]);

  return {
    /** Opened by hand since the page was opened. A header that goes while its group is open stays then: it is what was pressed, and what closes it. */
    openedByHand: (id: string) => byHand.includes(id),
    isOpen: (id: string) => kept.includes(openedOf(id)) || (!kept.includes(id) && (narrowed || !begins.includes(id))) || (id === holds && because !== refused),
    fold: (id: string, open: boolean) => {
      const others = kept.filter((k) => k !== id && k !== openedOf(id));
      const next = open ? (begins.includes(id) ? [...others, openedOf(id)] : others) : begins.includes(id) && !narrowed ? others : [...others, id];
      if (id === holds) setRefused(open ? undefined : because);
      if (open) setByHand((was) => (was.includes(id) ? was : [...was, id]));
      setKept(next);
      try {
        if (name) localStorage.setItem(keyOf(name), JSON.stringify(next));
      } catch { /* it holds until the page is left */ }
    },
  };
}
