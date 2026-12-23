"use client";

// What waits for the owner and which agents work (GET /api/ties, lib/ties.ts), beside what a page has read itself. That read can take over a
// second, so the page doesn't wait for it: `const ties = useTies()`, <TiesNote> into the notes of its ListPage, and `ties.now` into its rows.
// A record in the panel takes them from TiesContext.

import { createContext, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { InlineAlert } from "@dodd/ui";
import type { Ties } from "@/lib/ties";

/** What a source is called on the page. */
const SOURCES: Record<string, string> = {
  presence: "Working agents", review: "Review", question: "Questions", candidate: "Lessons to approve", lesson: "Lessons", activation: "Skills and checks to approve",
  proposal: "Ideas from sessions", update: "Knowledge updates", inbound: "Inbound", jobs: "Jobs", tasks: "Tasks", project: "Projects", mission: "Missions", roadmap: "Roadmaps",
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
export const TiesContext = createContext<Ties | null>(null);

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
      .catch(() => ({ error: "The dashboard could not be reached." }))
      .then((got) => {
        if (flight.current !== mine) return;
        flight.current = null;
        set((was) => ({ ...was, ...got, reading: false }));
        if (mine.again) read();
      });
  }, [query]);
  return { ...kept, read };
}

/** `asOf`: when the page was read; the ties are read with it. `named`: the sources that the page itself names when it can't read them. */
export function TiesNote({ ties: { now, error, reading, read }, asOf, named = [], focusAfter }: { ties: TiesRead; asOf: string; named?: readonly string[]; focusAfter?: RefObject<HTMLElement | null> }) {
  useEffect(() => {
    read();
    const ifSeen = () => { if (document.visibilityState === "visible") read(); };
    const clock = setInterval(ifSeen, AGAIN_MS);
    document.addEventListener("visibilitychange", ifSeen);
    return () => { clearInterval(clock); document.removeEventListener("visibilitychange", ifSeen); };
  }, [read, asOf]);
  const retry = { onRetry: read, retrying: reading, focusAfter };
  if (error) return <InlineAlert tone="error" text={`What waits for you and which agents work can't be read${now ? " now. What you see of it is from before." : ""}`} sources={[{ name: "Waiting and working", reason: error }]} {...retry} />;
  const lost = now?.unread.filter((u) => !named.includes(u.source)) ?? [];
  return lost.length ? <InlineAlert tone="partial" text="More may wait for you, or be worked on, than the rows say" sources={lost.map((u) => ({ name: SOURCES[u.source] ?? u.source, reason: u.reason }))} {...retry} /> : null;
}
