"use client";

// What waits for the owner and which agents work (GET /api/ties, lib/ties.ts), beside what a page has read itself. That read can take over a
// second, so the page doesn't wait for it: `const ties = useTies()`, <TiesNote> into the notes of its ListPage, and `ties.now` into its rows.
// A record in the panel takes them from TiesContext.

import { createContext, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { InlineAlert, RowFact } from "@dodd/ui";
import { firstNames } from "@/lib/pages/words";
import { KIND_NAMES } from "@/lib/review-queue";
import type { Ties, TieWaiting } from "@/lib/ties";
import { notAnswering } from "./away";

/** What a source is called on the page. */
const SOURCES: Record<string, string> = {
  ...Object.fromEntries(Object.entries(KIND_NAMES).map(([kind, [, many]]) => [kind, many])),
  presence: "Agents", review: "Waiting on me", jobs: "Jobs", tasks: "Tasks", project: "Projects", mission: "Missions", roadmap: "Roadmaps",
};

/** An agent begins and ends without a file of the page changing. */
const AGAIN_MS = 60_000;
/** An answer that never comes would hold back every later question. */
const ANSWER_MS = 20_000;

export interface TiesRead {
  /** Null until they are read. After a failure, the ones from before. */
  now: Ties | null;
  error: string | null;
  reading: boolean;
  read: () => void;
}
export const TiesContext = createContext<(Pick<Ties, "missions"> & Partial<Pick<Ties, "steps">>) | null>(null);

/** What a roadmap step waits for, in its row. An action of the owner can't be decided in Review: it is done, and the row opens its task already. */
export const StepWaits = ({ waiting, of }: { waiting: TieWaiting; of: string }) =>
  waiting.kind === "owner" ? <RowFact tone="attention" text="Waiting on you" /> : <RowFact as={Link} tone="attention" text="Decide in Review" href={waiting.href} of={of} />;

/** `query`: the part a page needs, as the route takes it: "roadmap=<slug>". */
export function useTies(query = ""): TiesRead {
  const [kept, set] = useState<Omit<TiesRead, "read">>({ now: null, error: null, reading: false });
  const flight = useRef<{ again: boolean } | null>(null);
  useEffect(() => () => { flight.current = null; }, []);
  const read = useCallback(() => {
    // One at a time: where the page is read again every second, one that starts anew each time would never end.
    if (flight.current) { flight.current.again = true; return; }
    const mine = (flight.current = { again: false });
    set((was) => ({ ...was, reading: true }));
    fetch(query ? `/api/ties?${query}` : "/api/ties", { signal: AbortSignal.timeout(ANSWER_MS) })
      .then(async (res) => (res.ok ? { now: (await res.json()) as Ties, error: null } : { error: `The dashboard answered with an error (${res.status}).` }))
      .catch(() => ({ error: notAnswering(false) }))
      .then((got) => {
        if (flight.current !== mine) return;
        flight.current = null;
        set((was) => ({ ...was, ...got, reading: false }));
        if (mine.again) read();
      });
  }, [query]);
  return { ...kept, read };
}

/** `asOf`: when the page was read; the ties are read with it. `sources`: those that can say something of this page and that it doesn't name itself. Of any other one there is nothing to tell here. */
export function TiesNote({ ties: { now, error, reading, read }, asOf, sources, focusAfter }: { ties: TiesRead; asOf: string; sources: readonly string[]; focusAfter?: RefObject<HTMLElement | null> }) {
  useEffect(() => {
    read();
    const ifSeen = () => { if (document.visibilityState === "visible") read(); };
    const clock = setInterval(ifSeen, AGAIN_MS);
    document.addEventListener("visibilitychange", ifSeen);
    return () => { clearInterval(clock); document.removeEventListener("visibilitychange", ifSeen); };
  }, [read, asOf]);
  const retry = { onRetry: read, retrying: reading, focusAfter };
  if (error) return <InlineAlert tone="error" text={`Some of this page can't be read: what waits for you and which agents work${now ? ". What you see of them is from before." : ""}`} sources={[{ name: "What waits for you and which agents work", reason: error }]} {...retry} />;
  const lost = (now?.unread ?? []).filter((u) => sources.includes(u.source)).map((u) => ({ name: SOURCES[u.source] ?? u.source, reason: u.reason }));
  return lost.length ? <InlineAlert tone="partial" text={`Some of this page can't be read: ${firstNames([...new Set(lost.map((u) => u.name))])}`} sources={lost} {...retry} /> : null;
}
