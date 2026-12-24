// How a lesson reaches sessions, in words (frames 0059, 0099 and 0129): for the lesson as it is live now, as it would be
// after a pending change is approved, and why it should be made stronger. Pure and client-safe; pinned by
// scripts/lessons-workstation.selftest.ts and scripts/lessons-pending-sources.selftest.ts.

import type { ActivationRecord, Escalation, PendingReview } from "@dodd/lessons";

/** How the lesson reaches a session, in words. */
export function deliveryOf(r: ActivationRecord | null): { word: string; text: string } {
  if (!r) return { word: "Not delivered", text: "No usable version of this lesson exists, so no session gets it." };
  if (r.status !== "active") return { word: "Not delivered", text: `It is ${r.status}, so no session gets it.` };
  if (r.guard) return { word: r.guard === "deny" ? "Guard: refuses" : "Guard: asks", text: r.guard === "deny" ? "A tool call that matches it is refused." : "A tool call that matches it waits until you allow it." };
  if (r.always) return { word: "Always", text: `Every session ${r.triggers.cwd.length ? "in one of its folders" : "on this machine"} gets it at its start.` };
  const when = [r.triggers.prompt.length ? "a message" : "", r.triggers.tools.length ? "a tool call" : ""].filter(Boolean);
  return { word: "Advisory", text: when.length ? `A session gets it as advice when ${when.join(" or ")} matches it. It stops nothing.` : "It has no trigger, so no session gets it by itself." };
}

/** What sets a lesson off, as its file says it. One of the `words` in a message is enough. A tool call has to match one of the `tools`, and one of the `inputs` where there are any; both are patterns. */
export interface SetOff { words: string[]; tools: string[]; inputs: string[]; folders: string[] }
/** Nothing for one that no session gets, and only the folders for one that every session there gets at its start. */
export function setOffBy({ status, guard, always, triggers: { prompt, tools, input, cwd } }: ActivationRecord): SetOff {
  const matched = status === "active" && (guard || !always);
  return { words: matched ? prompt.filter((word) => word.trim()) : [], tools: matched ? tools : [], inputs: matched && tools.length ? input : [], folders: status === "active" ? cwd : [] };
}

/** What sessions get now, and what they would get once this change is approved (the frames' "Active revision remains live"). */
export function deliveryPair(p: Pick<PendingReview, "kind" | "approved" | "current" | "errors">): { live: { word: string; text: string }; after: { word: string; text: string } } {
  const live = p.kind === "new" ? { word: "Not delivered", text: "No session gets it before this lesson is approved." } : p.kind === "damaged" || p.kind === "too-large" ? { word: "Withheld", text: "Its approval record is unusable, so no session gets it." } : deliveryOf(p.approved);
  const after = p.kind === "removal" ? { word: "Removed", text: "Once approved, no session gets it." } : p.current ? deliveryOf(p.current) : { word: "Cannot be approved", text: p.errors.length ? "The lesson file does not validate; fix it first." : "There is no usable file." };
  return { live, after };
}

const times = (n: number) => (n === 1 ? "once" : `${n} times`);
/** Why a lesson should be made stronger. What one press does about it, its button says; the rest is said here. */
export function whyStronger({ rung, recurrences, afterFire, unfired, unknown, proposal }: Escalation): string {
  if (afterFire) return `Its problem came back ${recurrences > afterFire ? `${times(recurrences)}, ` : ""}${times(afterFire)} after a session got it, so a reminder alone is not enough.${proposal!.auto ? "" : " To make it a guard, add a tool trigger to its file first."}`;
  return `Its problem came back ${times(unfired + unknown)}${unknown ? "" : " in sessions that did not get it"}. Add ${rung === 1 ? "words of a message" : "a tool call"} to its triggers, in its file.`;
}
