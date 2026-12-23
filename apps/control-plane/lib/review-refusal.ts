// Why a route of the Review page's actions refuses a click with 409 (docs/dashboard.md, "Review"): the stored item
// isn't what was shown any more ("changed"), or it was decided meanwhile ("decided", with the time when the store
// keeps one). Decided wins over changed. A refusal without a `reason` is another one and says itself what to do.

import { NextResponse } from "next/server";
import { ShownStateError, entryProblem, readActivationState, type ApprovalEntry } from "@dodd/lessons";
import { effectiveDigest, pendingGroups, readActivation } from "@dodd/activation";

export type Refusal = { reason: "changed" } | { reason: "decided"; at: string | null };

export const CHANGED: Refusal = { reason: "changed" };
export const decidedAt = (at: unknown): Refusal => ({ reason: "decided", at: typeof at === "string" && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null });

export class BadDigestError extends Error {
  constructor(field: string) { super(`${field} must be the digest the item was shown with`); }
}
/** Refused for another reason than the shown state: 409 without a `reason`, and the message says what to do. */
export class RefusedError extends Error {}
/** A digest the list gave with an action, or undefined when the request has none. Throws on anything else. */
export function digestField(body: Record<string, unknown>, field: string): string | undefined {
  const v = body[field];
  if (v !== undefined && (typeof v !== "string" || !/^[0-9a-f]{64}$/.test(v))) throw new BadDigestError(field);
  return v;
}

/** The answer to a click on an item that isn't as it was shown, or null when the error is another one. */
export function shownStateResponse(e: unknown): NextResponse | null {
  if (e instanceof BadDigestError) return NextResponse.json({ error: e.message }, { status: 400 });
  if (e instanceof RefusedError) return NextResponse.json({ error: e.message }, { status: 409 });
  if (e instanceof ShownStateError) return NextResponse.json({ error: e.message, ...(e.reason === "decided" ? decidedAt(e.at) : CHANGED) }, { status: 409 });
  return null;
}

/** A lesson approval refused as stale: another approval came first, or the lesson changed. */
export function lessonRefusal(ws: string, id: string, expectedApproved: string | null): Refusal {
  const state = readActivationState(ws), entry = state.status === "ok" && Object.hasOwn(state.lessons, id) ? state.lessons[id] : undefined;
  const approved = entry !== undefined && !entryProblem(entry) ? (entry as ApprovalEntry) : null;
  return (approved?.digest ?? null) !== expectedApproved ? decidedAt(approved?.approvedAt) : CHANGED;
}

/** The same for a skill, check or app. `restore`: approve-restore compares the recorded revision, a removal included. */
export function activationRefusal(ws: string, group: string, expectedApproved: string | null, restore: boolean): Refusal {
  const read = readActivation(ws), entry = read.status === "ok" ? read.state.groups[group] : undefined;
  // A damaged revision counts as none; only the pending list knows that it is damaged.
  const damaged = !restore && pendingGroups(ws).groups.some((g) => g.group === group && g.state === "damaged");
  const approved = damaged ? null : restore ? entry?.digest ?? null : effectiveDigest(entry);
  return approved !== expectedApproved ? decidedAt(entry?.approvedAt) : CHANGED;
}

/** The first approval of a whole set, refused because there is one already. */
export function setRefusal(ws: string, kind: "lesson" | "activation"): Refusal {
  if (kind === "lesson") {
    const state = readActivationState(ws);
    return decidedAt(state.status === "ok" ? state.baselineAt : null);
  }
  const read = readActivation(ws);
  return decidedAt(read.status === "ok" ? read.state.baselineAt : null);
}
