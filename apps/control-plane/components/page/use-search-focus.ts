"use client";

import { useLayoutEffect, type RefObject } from "react";

/** The search field that went away with the focus in it, and where its cursor stood. */
let left: { start: number | null; end: number | null } | null = null;

/** The list that loading.tsx draws gives way to the real one while somebody types: the real search takes over the focus and the cursor. */
export function useSearchFocus(search: RefObject<HTMLInputElement | null>) {
  useLayoutEffect(() => {
    const box = search.current;
    if (!box) return;
    if (left) {
      box.focus({ preventScroll: true });
      box.setSelectionRange(left.start, left.end);
      left = null;
    }
    return () => {
      if (document.activeElement !== box) return;
      left = { start: box.selectionStart, end: box.selectionEnd };
      queueMicrotask(() => { left = null; }); // the other list comes in the same turn, or not at all
    };
  }, [search]);
}
