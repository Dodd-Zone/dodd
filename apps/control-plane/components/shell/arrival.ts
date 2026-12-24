"use client";

// Whether the reader came to a page by a link inside the app, or the browser has just loaded it. A page can't tell by itself: parts of it
// are drawn only after it was loaded, as on a phone. The frame around the pages (Shell.tsx) is there from the start and sees each address.

import { useEffect } from "react";

let loaded: string | null = null;
let moved = false;

/** For the frame of the app: `path` is the page that is shown. */
export function useRememberMoves(path: string): void {
  useEffect(() => {
    loaded ??= path;
    if (path !== loaded) moved = true;
  }, [path]);
}

/** While the page at `path` is drawn: did a link inside the app lead there? False on the server and for the page that the browser loaded. */
export const cameByLink = (path: string): boolean => moved || (loaded !== null && path !== loaded);
