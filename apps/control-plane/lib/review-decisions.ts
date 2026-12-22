// The owner's decisions on the Review page that reach into more than one store or route. Each writes through the
// store's own function, bound to the item as it was shown (`expected`). The routes call these only after their check
// that the request is the owner's click (lib/dashboard-request.ts): that alone makes `decidedBy: "me"`.

import { publishOutcome } from "@dodd/core-lib/outcomes";
import { askCandidateChanges, askProposalChanges, changesAskedOf, NOTE_MAX, rejectCandidate, rejectionOutcomeOf, rejectProposal, ShownStateError, type DecidedBy, type ExpectedItem } from "@dodd/lessons";
import { createProjectContextService, ProjectContextError, type ChangesAsked } from "@dodd/project-context";
import { z } from "zod";
import { WORKSPACE_ROOT } from "@/lib/config";
import { updateRefusal } from "@/lib/knowledge-updates-api";
import { makeLogger } from "@/lib/logger";
import { parseReviewId } from "@/lib/review-queue";
import { RefusedError } from "@/lib/review-refusal";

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

const askUpdate = (ref: string, expected: string, note: string) => {
  const at = ref.lastIndexOf("/"), project = ref.slice(0, at), proposalId = ref.slice(at + 1);
  try {
    return createProjectContextService({ workspaceRoot: WORKSPACE_ROOT }).askUpdateChanges({ project, proposalId, expected, note });
  } catch (e) {
    if (!(e instanceof ProjectContextError)) throw e;
    const why = e.code === "update_conflict" || e.code === "update_unavailable" ? updateRefusal(WORKSPACE_ROOT, project, proposalId) : null;
    throw why ? new ShownStateError(why.reason, e.message, "at" in why ? why.at : null) : new RefusedError(e.message);
  }
};
/** The kinds an agent reads again before the owner decides, so that somebody gets the note. */
const ASK: Record<string, (ref: string, expected: string, note: string) => ChangesAsked | null | undefined> = {
  candidate: (cid, expected, note) => changesAskedOf("candidate", askCandidateChanges(WORKSPACE_ROOT, cid, note, { expected })),
  proposal: (cid, expected, note) => changesAskedOf("proposal", askProposalChanges(WORKSPACE_ROOT, cid, note, { expected })),
  update: askUpdate,
};
export const AskForChanges = z.object({
  id: z.string().max(500).refine((id) => refOf(id, Object.keys(ASK)), "Changes can be asked for lesson candidates, ideas and knowledge updates only."), expected: digest, note: words("note"),
}).strict();

/** Keep the owner's note with an item that waits. It decides nothing: the item waits as before, as the same version. */
export function askForChanges({ id, expected, note }: z.infer<typeof AskForChanges>): { id: string; changesAsked: ChangesAsked } {
  const { kind, ref } = parseReviewId(id)!;
  return { id, changesAsked: ASK[kind](ref, expected, note)! };
}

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
