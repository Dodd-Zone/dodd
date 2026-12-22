// The owner's decisions on the Review page that reach into more than one store or route. Each writes through the
// store's own function, bound to the item as it was shown (`expected`). The routes call these only after their check
// that the request is the owner's click (lib/dashboard-request.ts): that alone makes `decidedBy: "me"`.

import { publishOutcome } from "@dodd/core-lib/outcomes";
import { NOTE_MAX, rejectCandidate, rejectionOutcomeOf, rejectProposal, ShownStateError, type DecidedBy, type ExpectedItem } from "@dodd/lessons";
import { z } from "zod";
import { WORKSPACE_ROOT } from "@/lib/config";
import { makeLogger } from "@/lib/logger";
import { parseReviewId } from "@/lib/review-queue";

const log = makeLogger("review");
type Rejection = { note?: string } & ExpectedItem & DecidedBy;

/** Reject a lesson candidate. The private rejection is saved first; a repeat publishes the tracked outcome if this try could not. */
export function rejectCandidateItem(cid: string, opts: Rejection) {
  const rejected = rejectCandidate(WORKSPACE_ROOT, cid, opts);
  let outcome: { status: string; path: string } | { status: "failed" } | undefined;
  try {
    const input = rejectionOutcomeOf(WORKSPACE_ROOT, cid);
    outcome = input ? publishOutcome(WORKSPACE_ROOT, input) : undefined;
  } catch {
    outcome = { status: "failed" }; // the rejection stands; repeating it publishes the outcome
  }
  return { ...rejected, ...(outcome ? { outcome } : {}) };
}
const REJECT: Record<string, (cid: string, opts: Rejection) => unknown> = {
  candidate: rejectCandidateItem, proposal: (cid, { note, ...opts }) => rejectProposal(WORKSPACE_ROOT, cid, note, opts),
};

/** What `ref` a body names, for one of `kinds`; undefined for anything else. */
const refOf = (id: string, kinds: string[]) => { const p = parseReviewId(id); return p && kinds.includes(p.kind) ? p : undefined; };
const digest = z.string().regex(/^[0-9a-f]{64}$/, "expected must be the digest the item was shown with");
/** The owner's own words: over the limit they are refused, never cut. */
const words = (what: string) => z.string(`The ${what} is required.`).trim().min(1, `The ${what} is required.`)
  .refine((s) => s.length <= NOTE_MAX, { error: (i) => `The ${what} must be at most ${NOTE_MAX} characters; this one has ${String(i.input).length}.` });

export const RejectSeveral = z.object({
  items: z.array(z.object({ id: z.string().max(500).refine((id) => refOf(id, Object.keys(REJECT)), "Only lesson candidates and ideas can be rejected together."), expected: digest }).strict())
    .min(1, "Choose 1 to 50 items.").max(50, "Choose 1 to 50 items.")
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, "An item is named twice."),
  reason: words("reason"),
}).strict();
export interface RejectedSeveral { done: string[]; refused: { id: string; reason: "changed" | "decided" | "error"; message: string }[] }

/** As many single rejections as items, each with the reason. One that isn't as it was shown stays and is named; none undoes another. */
export function rejectSeveral({ items, reason }: z.infer<typeof RejectSeveral>): RejectedSeveral {
  const out: RejectedSeveral = { done: [], refused: [] };
  for (const { id, expected } of items) {
    const { kind, ref } = parseReviewId(id)!;
    try {
      REJECT[kind](ref, { expected, note: reason, decidedBy: "me" });
      out.done.push(id);
    } catch (e) {
      if (e instanceof ShownStateError) out.refused.push({ id, reason: e.reason, message: e.message });
      else {
        log.warn("an item couldn't be rejected", { id, error: (e as Error).message });
        out.refused.push({ id, reason: "error", message: "It couldn't be rejected. The dashboard's log says why." });
      }
    }
  }
  return out;
}
