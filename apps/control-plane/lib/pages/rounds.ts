// The loader of the page of one round of questions, /review/round/<id>. It only reads. Pinned by scripts/round-routes.selftest.ts.

import { RoundError } from "@dodd/tasks/rounds";
import { roundState, type RoundState } from "@/lib/data/rounds";
import { askedOf } from "@/lib/data/review-queue";
import type { ReviewAskedBy } from "@/lib/review-queue";
import { recordLoader } from "./record-view";

export interface RoundPage extends RoundState {
  askedBy: ReviewAskedBy;
  /** The canonical project key; null when there is none. */
  project: string | null;
}

/** `id` as Review names it, "round:R-…". null only for a round that isn't there. A file that is damaged or newer is named: it is never "no questions". */
export const loadRound = recordLoader<RoundPage>("This round", async (id) => {
  let state: RoundState;
  try {
    state = roundState(id.replace(/^round:/, ""));
  } catch (e) {
    if (!(e instanceof RoundError)) throw e;
    if (e.code === "missing") return null;
    throw new Error(`${e.message} Nothing was changed in it.${e.code !== "damaged" ? "" : e.message.includes(".draft.json") ? " It holds only what you typed and haven't sent: put it back from a backup, or delete it." : " Put it back from a backup."}`);
  }
  return { ...state, ...askedOf(state.round) };
});
