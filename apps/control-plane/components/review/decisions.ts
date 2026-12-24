"use client";

// What was sent for each item of the Review page, kept above the panel: an answer that comes when another item is open belongs to the one
// it was sent for, and never to the one on the screen.

import { createContext, useMemo, useRef, useState } from "react";
import type { DecisionState } from "@dodd/ui";
import type { RecordView } from "@/lib/pages/record-view";
import type { OpenedItem } from "@/lib/pages/review";
import { followed } from "@/lib/review-decision";

export interface Sent {
  state: Exclude<DecisionState, "open">;
  message?: string;
  /** The exact words of a fault that the message says plainly. */
  details?: string;
  /** Something about it wants to be read, so the next item doesn't open by itself. */
  heed?: boolean;
  /** It was done, and the item waits all the same: why is said together with the new revision. */
  still?: boolean;
  /** The item was read again after it, so the page shows what became of it. */
  read?: boolean;
}

export interface Decisions {
  of: (id: string) => Sent | undefined;
  /** The same, as it is at this moment: also in work that began before the last drawing. */
  now: (id: string) => Sent | undefined;
  set: (id: string, sent: Sent | null) => void;
  /** Decided here, and perhaps still among the rows, until the list `asOf` has been read again. */
  decided: (id: string, asOf: string | undefined) => void;
  isDecided: (id: string, asOf: string | undefined) => boolean;
  /** Opens another item, or none. */
  go: (id: string | null) => void;
  /** On the page of one item: the queue it came from, with its filter. */
  queue?: string;
}

export function useDecisions(go: Decisions["go"], queue?: string): Decisions {
  const [sent, setSent] = useState<Readonly<Record<string, Sent>>>({});
  const live = useRef(sent);
  const done = useRef(new Map<string, string | undefined>());
  return useMemo(() => ({
    of: (id) => sent[id],
    now: (id) => live.current[id],
    set: (id, next) => {
      const { [id]: _old, ...others } = live.current;
      live.current = next ? { ...others, [id]: next } : others;
      setSent(live.current);
    },
    decided: (id, asOf) => void done.current.set(id, asOf),
    isDecided: (id, asOf) => done.current.has(id) && done.current.get(id) === asOf,
    go,
    queue,
  }), [sent, go, queue]);
}

/** What a new reading leaves of the open item, by what was sent here. `now` of any drawing says how it is at this moment. */
export function useFollow(decisions: Decisions) {
  const [follow] = useState(() => (was: RecordView<OpenedItem>, now: RecordView<OpenedItem>) => followed(was, now, decisions.now(was.item?.id ?? "")?.state));
  return follow;
}

export const DecisionsContext = createContext<Decisions | null>(null);
/** More may wait than the rows say, because a kind can't be read: then nobody may say that the queue is clear. */
export const AtLeast = createContext(false);
