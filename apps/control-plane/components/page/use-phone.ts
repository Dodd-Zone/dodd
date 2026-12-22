"use client";

import { useSyncExternalStore } from "react";

const PHONE = "(max-width: 760px)";

/** For words that CSS can't change. The server doesn't know the width, so the first drawing is that of a desktop. */
export const usePhone = (): boolean => useSyncExternalStore(
  (changed) => {
    const q = window.matchMedia(PHONE);
    q.addEventListener("change", changed);
    return () => q.removeEventListener("change", changed);
  },
  () => window.matchMedia(PHONE).matches,
  () => false,
);
