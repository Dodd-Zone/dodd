// What waits on the owner in a roadmap, counted one way everywhere: the register, the heading, a stream
// card, the detail page and the brief. An item is an owner action or an open question asked by one of the
// roadmap's tasks (RoadmapWaitingItem); a question belongs to the stream whose step uses its task.
// Pure, so client components can import it as "@dodd/roadmaps/waiting".

import type { RoadmapSummary, RoadmapWaitingItem } from "./types.ts";

export interface WaitingTally {
  actions: number;
  decisions: number;
  total: number;
}

/** Owner actions and open questions in `items`; with `streamId`, only those that belong to that stream. */
export function tallyWaiting(items: readonly Pick<RoadmapWaitingItem, "kind" | "streamId">[], streamId?: string): WaitingTally {
  const t: WaitingTally = { actions: 0, decisions: 0, total: 0 };
  for (const w of items) {
    if (streamId !== undefined && w.streamId !== streamId) continue;
    if (w.kind === "decision") t.decisions += 1;
    else t.actions += 1;
    t.total += 1;
  }
  return t;
}

/** Whether a roadmap's waiting items count across roadmaps (the register heading, the "Waiting on you" list,
 *  the brief): a complete or archived roadmap's leftovers do not. Its own row and page still show them. */
export function countsAsWaiting(r: Pick<RoadmapSummary, "status">): boolean {
  return r.status !== "complete" && r.status !== "archived";
}

/** What waits on the owner across roadmaps: the sum over the ones countsAsWaiting keeps. A question asked by a
 *  task that two roadmaps use counts once. */
export function sumWaiting(summaries: readonly Pick<RoadmapSummary, "status" | "waiting" | "waitingDecisionIds">[]): WaitingTally {
  const seen = new Set<string>();
  const t: WaitingTally = { actions: 0, decisions: 0, total: 0 };
  for (const { waiting, waitingDecisionIds: ids = [] } of summaries.filter(countsAsWaiting)) {
    const repeats = ids.filter((id) => seen.has(id)).length;
    for (const id of ids) seen.add(id);
    t.actions += waiting.actions;
    t.decisions += waiting.decisions - repeats;
  }
  t.total = t.actions + t.decisions;
  return t;
}

const n = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;

/** "1 decision", "2 actions and 1 decision", or "" when nothing waits. */
export function waitingParts(t: WaitingTally): string {
  return [t.actions ? n(t.actions, "action") : "", t.decisions ? n(t.decisions, "decision") : ""].filter(Boolean).join(" and ");
}

/** "1 decision for you", "2 actions and 1 decision for you", or "nothing waiting on you". */
export function waitingText(t: WaitingTally): string {
  return t.total ? `${waitingParts(t)} for you` : "nothing waiting on you";
}
