"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PanelState } from "@dodd/ui";
import type { PageError } from "@/lib/pages/page-view";
import type { RecordView } from "@/lib/pages/record-view";
import { notAnswering } from "./away";
import { askDashboard, untilBack } from "./page-asks";
import { usePageView, type Loading } from "./use-page-view";

interface Kept<T> {
  id: string;
  view: RecordView<T>;
  /** The last one that could be read. It stays when a later read fails or finds it gone, with everything typed into it. */
  good: RecordView<T> | null;
}

export interface ReadRecord<T> {
  record: RecordView<T> | null;
  state: PanelState;
  /** It is not there any more, and `record` is from before. */
  gone: boolean;
  /** Its title, where it is missing or gone because it lies in the trash. */
  trashed?: string;
  error?: PageError;
  asOf?: string;
  /** When the page around it was read (`first`), which is another request than the record's own. */
  pageAsOf?: string;
  reading: boolean;
  /** Reads it again. Done when the newest state is there. */
  read: () => Promise<void>;
}

/** What a new reading leaves of the last good one: "it was decided" takes nothing away from what is on the page. It also gets a reading
 *  that found nothing, and can return one: `missing` is then "gone". */
export type Follow<T> = (was: RecordView<T>, now: RecordView<T>) => RecordView<T>;

/**
 * One record, read from the route `from` (recordRoute). It is read again when the list beside it was (`listAsOf`), so both say the
 * same. `first`: what the record's own page has read on the server. `follow` is a function outside the component.
 */
export function useRecord<T extends object>(from: string, id: string, { first, listAsOf, follow }: { first?: Loading<T>; listAsOf?: string; follow?: Follow<T> } = {}): ReadRecord<T> {
  const [kept, setKept] = useState<Kept<T> | null>(null);
  const [reading, setReading] = useState(false);
  const take = useCallback((view: RecordView<T>) => {
    setKept((was) => {
      const before = was?.id === id ? was.good : null;
      const next = before && follow && !view.error ? follow(before, view) : view;
      return { id, view: next, good: next.missing || next.error ? before : next };
    });
  }, [id, follow]);

  const given: RecordView<T> | null = usePageView<T>(first, {} as T);
  const [seen, setSeen] = useState<RecordView<T> | null>(null);
  if (given && given !== seen) {
    setSeen(given);
    if (!(kept && kept.view.asOf > given.asOf)) take(given);
  }

  const flight = useRef<{ stop: AbortController; done?: Promise<void> } | null>(null);
  const shown = useRef<string | null>(null);
  const read = useCallback(async () => {
    if (shown.current !== id) return; // a change that ends after another record was opened, or after closing
    flight.current?.stop.abort();
    const mine: { stop: AbortController; done?: Promise<void> } = { stop: new AbortController() };
    flight.current = mine;
    setReading(true);
    let lost = false;
    const failed = (reason: string) => ({ partial: [], counts: {}, asOf: new Date().toISOString(), error: { name: "The dashboard", reason } }) as unknown as RecordView<T>;
    mine.done = fetch(`${from}?id=${encodeURIComponent(id)}`, { signal: mine.stop.signal })
      .then(async (res) => (res.ok ? ((await res.json()) as RecordView<T>) : failed(`It answered with an error (${res.status})`)))
      .catch(() => { lost = true; return failed(notAnswering()); })
      .then((view) => {
        if (flight.current !== mine) return flight.current?.done; // a later read has the newest state
        setReading(false);
        take(view);
        // Not every list beside a record hears when the dashboard is back, so the record asks for itself. A read that fails while it answers has Retry.
        if (lost) void askDashboard().then((now) => (now === "away" ? untilBack(false).then(() => { if (flight.current === mine) void read(); }) : undefined));
      });
    return mine.done;
  }, [from, id, take]);

  const had = useRef<{ listAsOf?: string } | null>(null);
  const loaded = first !== undefined;
  useEffect(() => {
    shown.current = id;
    return () => {
      flight.current?.stop.abort();
      flight.current = null;
      had.current = null;
      shown.current = null;
    };
  }, [read, id]);
  useEffect(() => {
    const before = had.current;
    had.current = { listAsOf };
    if (before ? before.listAsOf && before.listAsOf !== listAsOf : !loaded) void read();
  }, [read, listAsOf, loaded]);

  const mine = kept?.id === id ? kept : null;
  const gone = Boolean(mine?.view.missing && mine.good);
  const state = !mine ? "loading" : gone || mine.view.error ? "error" : mine.view.missing ? "missing" : "ready";
  return { record: mine?.good ?? null, state, gone, trashed: mine?.view.trashed, error: mine?.view.error, asOf: mine?.view.asOf, pageAsOf: given?.asOf, reading, read };
}
