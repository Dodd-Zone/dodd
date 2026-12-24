"use client";

import { useEffect, useRef, useState } from "react";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { UpdatedLine } from "./UpdatedLine";
import type { Loading } from "./use-page-view";
import { useLastView } from "./use-last-view";
import { sameDashboard, useRefresh } from "./use-refresh";

const MINUTE = 60_000;

/**
 * "Updated 1 min ago", for the line beside a page's title, on a page whose data changes without an event that says so. It is read again
 * every minute while the page is visible, and at once when the page is visible again after longer than that. What the browser holds
 * (focus, scroll, typed text, what is open) stays. While the dashboard doesn't answer, or a new build does, the line says for how long.
 */
export function PageUpdated({ view }: { view?: Loading<object> }) {
  const [, refresh] = useRefresh();
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  const timeZone = useWorkspaceZone() ?? "UTC";
  const asOf = useLastView<object>(view, {})?.asOf;
  const [tick, setTick] = useState(0);
  const asked = useRef(0);

  useEffect(() => {
    asked.current = Date.now();
    let here = true;
    const turn = async () => {
      setTick(Date.now());
      if (document.visibilityState !== "visible" || Date.now() - asked.current < MINUTE - 1000) return;
      asked.current = Date.now();
      if (await sameDashboard() && here) latest.current();
    };
    const every = setInterval(turn, MINUTE);
    document.addEventListener("visibilitychange", turn);
    return () => {
      here = false;
      clearInterval(every);
      document.removeEventListener("visibilitychange", turn);
    };
  }, [view]);

  if (!asOf) return "\u00a0";
  return <UpdatedLine asOf={asOf} now={Math.max(tick, Date.parse(asOf))} timeZone={timeZone} />;
}
