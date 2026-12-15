// How a lesson reaches sessions, in words (frames 0099 and 0129, "Activation mechanism"): for the lesson as it is
// live now and as it would be after a pending change is approved. Pure and client-safe; pinned by
// scripts/lessons-workstation.selftest.ts and scripts/lessons-pending-sources.selftest.ts.

import type { ActivationRecord, PendingReview } from "@dodd/lessons";

/** How the lesson reaches a session, in words: the frames' "Activation mechanism" panel. */
export function deliveryOf(r: ActivationRecord | null): { word: string; text: string } {
  if (!r) return { word: "Not delivered", text: "No usable version of this lesson exists, so no session receives it." };
  if (r.status !== "active") return { word: "Not delivered", text: `Its status is ${r.status}, so no session receives it.` };
  const t = r.triggers;
  const when = [t.prompt.length ? `a prompt matches (${t.prompt.length})` : "", t.tools.length ? `a tool matches (${t.tools.length})` : "", t.input.length ? `a tool input matches (${t.input.length})` : ""].filter(Boolean);
  if (r.guard) return { word: r.guard === "deny" ? "Guard: refuses" : "Guard: asks", text: `Before a matching tool call the session is ${r.guard === "deny" ? "refused" : "asked to confirm"}${when.length ? `; it matches when ${when.join(", ")}` : ""}.` };
  if (r.always) return { word: "Always", text: "Injected at the start of every session on this machine." };
  return { word: "Advisory", text: when.length ? `Injected as advice when ${when.join(" or ")}. It does not enforce anything.` : "Advisory, with no trigger: it is never injected." };
}

/** What sessions get now, and what they would get once this change is approved (the frames' "Active revision remains live"). */
export function deliveryPair(p: Pick<PendingReview, "kind" | "approved" | "current" | "errors">): { live: { word: string; text: string }; after: { word: string; text: string } } {
  const live = p.kind === "new" ? { word: "Not delivered", text: "Nothing is delivered until this lesson is approved." } : p.kind === "damaged" || p.kind === "too-large" ? { word: "Withheld", text: "Its approval record is unusable, so no session receives it." } : deliveryOf(p.approved);
  const after = p.kind === "removal" ? { word: "Removed", text: "Once approved, no session receives it." } : p.current ? deliveryOf(p.current) : { word: "Cannot be approved", text: p.errors.length ? "The lesson file does not validate; fix it first." : "There is no usable file." };
  return { live, after };
}
