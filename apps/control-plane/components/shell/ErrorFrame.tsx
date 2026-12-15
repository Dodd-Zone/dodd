"use client";

// Pieces the error boundaries share (app/error.tsx, app/global-error.tsx).
//
// FocusFrame moves focus onto the error when it appears, so keyboard and
// screen-reader users start on it, not on the page they left.
//
// RetryRouteButton is "Try again" for a route error. Next's reset() alone
// re-renders the server response the boundary already holds, so a server
// error never clears (it failed again with the same payload). The retry
// refreshes the route first, to fetch a new render, and resets in the same
// transition. Pinned by scripts/state-kit.selftest.ts.

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";

export function FocusFrame({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} tabIndex={-1} className="st-focus">
      {children}
    </div>
  );
}

/** Refresh the route's server render, then clear the boundary, in one transition. */
export function retryRoute(router: { refresh: () => void }, reset: () => void) {
  startTransition(() => {
    router.refresh();
    reset();
  });
}

export function RetryRouteButton({ reset }: { reset: () => void }) {
  const router = useRouter();
  return (
    <Button variant="open" icon="refresh" onClick={() => retryRoute(router, reset)}>
      Try again
    </Button>
  );
}
