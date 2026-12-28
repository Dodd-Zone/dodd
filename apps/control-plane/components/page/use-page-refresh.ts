"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { dateInZone } from "@/lib/zone-time";
import { LOOK_MS } from "./page-asks";
import { mayRead, refreshWhenBack, sameDashboard, useRefresh } from "./use-refresh";

/** Changes that come together are one refresh. */
const TOGETHER_MS = 150;

/**
 * Reads the page again when `events`, an event stream, says that something changed, and when it is back after it was lost or the page was hidden, if the same
 * dashboard still answers. What the browser holds (focus, scroll, typed text) stays. `now` moves on by itself, for the times in the rows. `changed` says that this
 * page changed something itself: it is read again at once, and once more where Next dropped that, because the address or the page changed in the meantime.
 * The stream begins with the time of the last change: one after this page was read, and before the stream was open, counts too.
 * While the dashboard is away the page stays as it is, and catches up when it is back.
 * After midnight it is read again, too: what was due today is overdue then. `source`: what the page handed over, a new one for each reading.
 */
export function usePageRefresh(asOf: string | undefined, events?: string, source?: unknown) {
  const router = useRouter();
  const query = useSearchParams().toString();
  const timeZone = useWorkspaceZone();
  const [refreshing, refresh, refreshNow] = useRefresh();
  const [tick, setTick] = useState(0);
  const [changes, setChanges] = useState(0);
  const asked = useRef(0);
  /** What stood here when the page was last asked for: its rows may arrive after that, and know nothing of the change. */
  const before = useRef<unknown>(null);
  const newest = useRef(source);
  useEffect(() => { newest.current = source; });
  const readAt = useRef(asOf);
  useEffect(() => { readAt.current = asOf; });
  const read = useRef(0);
  const latest = useRef(refreshNow);
  useEffect(() => { latest.current = refreshNow; });
  const here = useRef(false);
  /** A change of our own that this page has not read yet. */
  const own = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // The page that comes next, such as the list behind Back, may be drawn from before the change. In a turn of its own, as in lib/use-detail-param.ts.
      if (own.current) setTimeout(() => void refreshWhenBack(router), 0);
    };
  }, [router]);
  const changed = useCallback(() => {
    if (!here.current) return void refreshWhenBack(router); // the page that is there by now
    own.current = true;
    setChanges((n) => n + 1);
  }, [router]);

  // Only while the page is seen: a browser opens six connections to one address for all its tabs together, and with a stream in each
  // hidden tab the next request, a save too, would wait until one is closed. Seen again, the page is read as after a lost stream.
  useEffect(() => {
    if (!events) return;
    let stream: EventSource | null = null;
    let lost = false;
    let first = true;
    const turn = () => {
      if (document.hidden) {
        stream?.close();
        stream = null;
        lost = true;
      } else if (!stream) {
        stream = new EventSource(events);
        stream.onmessage = ({ data }) => {
          const known = first && Number(data) < Date.parse(readAt.current ?? "");
          first = false;
          if (!known) setChanges((n) => n + 1);
        };
        stream.onerror = () => { lost = true; };
        stream.onopen = () => {
          if (lost) setChanges((n) => n + 1);
          lost = false;
          first = true;
        };
      }
    };
    turn();
    document.addEventListener("visibilitychange", turn);
    return () => {
      document.removeEventListener("visibilitychange", turn);
      stream?.close();
    };
  }, [events]);

  useEffect(() => {
    if (source === undefined || source !== before.current) {
      read.current = asked.current;
      if (changes === asked.current) own.current = false;
    }
    const clock = setInterval(() => {
      setTick(Date.now());
      if (asOf && dateInZone(Date.now(), timeZone) !== dateInZone(asOf, timeZone)) setChanges((n) => n + 1);
    }, 60_000);
    return () => clearInterval(clock);
  }, [asOf]); // eslint-disable-line react-hooks/exhaustive-deps -- `changes` as it is when the page has been read

  // Next drops a refresh on its way when the address changes (a letter typed in the search), so it is asked for again.
  useEffect(() => {
    if (changes === read.current) return;
    let dropped = false;
    const look = async () => {
      const now = await (own.current ? mayRead : sameDashboard)();
      if (dropped) return;
      if (now) {
        asked.current = changes;
        before.current = newest.current;
        latest.current();
      } else if (own.current) soon = setTimeout(look, LOOK_MS); // the event stream, which asks again for the others, is not on every page
    };
    let soon = setTimeout(look, own.current ? 0 : TOGETHER_MS);
    return () => {
      dropped = true;
      clearTimeout(soon);
    };
  }, [changes, query]);

  return { now: Math.max(tick, asOf ? Date.parse(asOf) : 0), refreshing, refresh, changed };
}
