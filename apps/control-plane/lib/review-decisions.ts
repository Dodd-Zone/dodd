// The owner's decisions on the Review page that reach into more than one store or route. Each writes through the
// store's own function, bound to the item as it was shown (`expected`). The routes call these only after their check
// that the request is the owner's click (lib/dashboard-request.ts): that alone makes `decidedBy: "me"`.

import { publishOutcome } from "@dodd/core-lib/outcomes";
import { askCandidateChanges, askProposalChanges, changesAskedOf, NOTE_MAX, readProposals, readQueue, rejectCandidate, rejectionOutcomeOf, rejectProposal, shownDigest, ShownStateError, type DecidedBy, type ExpectedItem, type QueueWait } from "@dodd/lessons";
import { createProjectContextService, ProjectContextError, type ChangesAsked } from "@dodd/project-context";
import { z } from "zod";
import { WORKSPACE_ROOT } from "@/lib/config";
import { updateRefusal } from "@/lib/knowledge-updates-api";
import { makeLogger } from "@/lib/logger";
import { parseReviewId } from "@/lib/review-queue";
import { RefusedError } from "@/lib/review-refusal";

const log = makeLogger("review");
type Rejection = { note?: string } & ExpectedItem & DecidedBy;

/** The tracked outcome of a rejected candidate; undefined when there is none to publish. */
function publishRejection(cid: string): { status: string; path: string } | { status: "failed" } | undefined {
  try {
    const input = rejectionOutcomeOf(WORKSPACE_ROOT, cid);
    return input ? publishOutcome(WORKSPACE_ROOT, input) : undefined;
  } catch {
    return { status: "failed" }; // the rejection stands; repeating it publishes the outcome
  }
}
/** Reject a lesson candidate. The private rejection is saved first; a repeat publishes the tracked outcome if this try could not. */
export function rejectCandidateItem(cid: string, opts: Rejection) {
  const rejected = rejectCandidate(WORKSPACE_ROOT, cid, opts), outcome = publishRejection(cid);
  return { ...rejected, ...(outcome ? { outcome } : {}) };
}
interface Rejectable {
  reject(cid: string, opts: Rejection & QueueWait): unknown;
  /** The reason, who took it and the version, as a rejected item has them stored; undefined for one that isn't rejected. */
  stored(cid: string): { note?: string; by?: string; shown: string } | undefined;
  /** False when the tracked outcome couldn't be written. */
  publish(cid: string): boolean;
}
const REJECT: Record<string, Rejectable> = {
  candidate: {
    reject: (cid, opts) => rejectCandidate(WORKSPACE_ROOT, cid, opts),
    stored: (cid) => {
      const i = readQueue(WORKSPACE_ROOT).items.find((x) => x.cid === cid);
      return i?.status === "rejected" ? { note: i.decisionNote, by: i.decidedBy, shown: shownDigest("candidate", i) } : undefined;
    },
    publish: (cid) => ["created", "same", "updated", undefined].includes(publishRejection(cid)?.status),
  },
  proposal: {
    reject: (cid, { note, ...opts }) => rejectProposal(WORKSPACE_ROOT, cid, note, opts),
    stored: (cid) => {
      const i = readProposals(WORKSPACE_ROOT).items.find((x) => x.cid === cid);
      return i?.status === "rejected" ? { note: i.outcome?.note, by: i.decidedBy, shown: shownDigest("proposal", i) } : undefined;
    },
    publish: () => true, // an idea has none
  },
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
export interface RejectedSeveral {
  done: string[];
  refused: { id: string; reason: "changed" | "decided" | "error"; message: string }[];
  /** The ones of `done` whose tracked outcome couldn't be written: the rejection stands, and the same request again writes it. */
  outcomeFailed: string[];
}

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

const LOCKED = "It wasn't rejected. Something else is writing to the list, or it can't be written to. Try again.";
/** As many single rejections as items, each with the reason. One that isn't as it was shown stays and is named; none undoes another.
 *  `done` means that the item is stored with this reason, by the owner, so the same request again changes nothing. A list that stays
 *  locked ends it: the wait blocks the dashboard, so the rest isn't tried. */
export function rejectSeveral({ items, reason }: z.infer<typeof RejectSeveral>, { waitMs }: QueueWait = {}): RejectedSeveral {
  const out: RejectedSeveral = { done: [], refused: [], outcomeFailed: [] };
  let locked = false;
  for (const { id, expected } of items) {
    const { kind, ref } = parseReviewId(id)!, item = REJECT[kind];
    const asAsked = () => { const s = item.stored(ref); return s?.note === reason && s.by === "me" && s.shown === expected; };
    const refuse = (why: RejectedSeveral["refused"][number]["reason"], message: string) => out.refused.push({ id, reason: why, message });
    if (locked) {
      refuse("error", LOCKED);
      continue;
    }
    try {
      try {
        item.reject(ref, { expected, note: reason, decidedBy: "me", waitMs });
      } catch (e) {
        if (!(e instanceof ShownStateError && e.reason === "decided" && asAsked())) throw e;
      }
      // The store gives no error for a candidate that was rejected before.
      if (!asAsked()) throw new ShownStateError("decided", "This lesson candidate was already decided (rejected). Nothing was done.");
      out.done.push(id);
      if (!item.publish(ref)) out.outcomeFailed.push(id);
    } catch (e) {
      if (e instanceof ShownStateError) refuse(e.reason, e.message);
      else {
        log.warn("an item couldn't be rejected", { id, error: (e as Error).message });
        locked = (e as { code?: string }).code === "QUEUE_LOCKED";
        refuse("error", locked ? LOCKED : "It couldn't be rejected. The dashboard's log says why.");
      }
    }
  }
  return out;
}
