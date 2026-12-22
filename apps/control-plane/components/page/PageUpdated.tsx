"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Freshness } from "@dodd/ui";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { Loading } from "./use-page-view";
import { useLastView } from "./use-last-view";

const MINUTE = 60_000;

/**
 * "Updated 1 min ago", for the line beside a page's title, on a page whose data changes without an event that says so. It is read again
 * every minute while the page is visible, and at once when the page is visible again after longer than that. What the browser holds
 * (focus, scroll, typed text, what is open) stays. After a few reads that failed the line says that the page is old.
 */
export function PageUpdated({ view }: { view?: Loading<object> }) {
  const router = useRouter();
  const timeZone = useWorkspaceZone() ?? "UTC";
  const asOf = useLastView<object>(view, {})?.asOf;
  const [tick, setTick] = useState(0);
  const asked = useRef(0);

  useEffect(() => {
    asked.current = Date.now();
    const turn = () => {
      setTick(Date.now());
      if (document.visibilityState !== "visible" || Date.now() - asked.current < MINUTE - 1000) return;
      asked.current = Date.now();
      router.refresh();
    };
    const every = setInterval(turn, MINUTE);
    document.addEventListener("visibilitychange", turn);
    return () => {
      clearInterval(every);
      document.removeEventListener("visibilitychange", turn);
    };
  }, [view, router]);

  if (!asOf) return "\u00a0";
  return <Freshness updatedAt={asOf} now={Math.max(tick, Date.parse(asOf))} timeZone={timeZone} exact={false} staleAfter={5} />;
}
