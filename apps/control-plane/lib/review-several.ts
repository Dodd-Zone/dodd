// What the Review page does to several items at once: rejecting the chosen ones with one reason, and closing the updates that can't be applied any
// more. Each item is decided by itself, as it was shown, so one that fails takes no other with it. Client-safe. Pinned by scripts/review-page.selftest.ts.

import { firstNames } from "@/lib/pages/words";
import { outcomeOf, requestOf, send, sendDecision } from "@/lib/review-decision";
import type { ReviewQueueItem } from "@/lib/review-queue";

/** `expected`: the item as it was shown when it was chosen. A later reading doesn't change that. */
export interface Chosen { id: string; title: string; expected: string }
/** `done`: how many went through. `left`: the ones to try again. `named`: what didn't go through as asked, by the item's title. */
export interface Came { done: number; left: Chosen[]; named: { name: string; reason: string }[] }

/** The most that the route takes at once. */
const MOST = 50;

/** What is sent for an item that may be rejected with others; null for any other. */
export function chosenOf(item: ReviewQueueItem): Chosen | null {
  const call = item.rejectTogether ? item.actions.find((a) => a.id === "reject")?.call : undefined;
  return call && "body" in call && typeof call.body.expected === "string" ? { id: item.id, title: item.title, expected: call.body.expected } : null;
}

/** The same request twice changes nothing more: what is rejected with this reason stays, and is `done` again. */
export async function rejectChosen(chosen: readonly Chosen[], reason: string): Promise<Came> {
  const came: Came = { done: 0, left: [], named: [] };
  for (let at = 0; at < chosen.length; at += MOST) {
    const part = chosen.slice(at, at + MOST);
    const answer = await send({ method: "POST", path: "/api/review/reject-several", body: { items: part.map(({ id, expected }) => ({ id, expected })), reason } });
    const body = answer?.body as { done?: unknown; refused?: { id: string; reason: string; message: string }[]; outcomeFailed?: string[] } | null | undefined;
    if (answer?.status !== 200 || !Array.isArray(body?.done)) {
      const outcome = answer ? outcomeOf({ label: "", effect: "" }, answer.status, answer.status === 200 ? null : answer.body) : null;
      const why = outcome?.state === "failed" ? outcome.message : "No answer came, so it is not known whether it was rejected. Reject it again: nothing happens twice.";
      const rest = chosen.slice(at);
      came.left.push(...rest);
      came.named.push(...rest.map(({ title }) => ({ name: title, reason: why })));
      return came;
    }
    const refused = new Map((body.refused ?? []).map((r) => [r.id, r])), unwritten = new Set(body.outcomeFailed), done = new Set(body.done);
    for (const one of part) {
      const no = refused.get(one.id);
      if (done.has(one.id)) came.done += 1;
      // It isn't what was chosen any more: whoever wants to reject it reads it again first.
      if (no && no.reason !== "error") came.named.push({ name: one.title, reason: no.message });
      else if (no || !done.has(one.id)) (came.left.push(one), came.named.push({ name: one.title, reason: no?.message ?? "The answer doesn't say what became of it." }));
      else if (unwritten.has(one.id)) (came.left.push(one), came.named.push({ name: one.title, reason: "It is rejected, but the file that keeps this in the workspace couldn't be written. Reject it again to write it." }));
    }
  }
  return came;
}

const NOTHING = { target: null, posting: null };
/** How many of the chosen the list doesn't show: a filter hides them, or they are gone. */
export const notAmong = (chosen: readonly Chosen[], items: readonly ReviewQueueItem[]) => {
  const seen = new Set(items.map((i) => i.id));
  return chosen.filter((c) => !seen.has(c.id)).length;
};
/** The updates of a list that can only be closed. */
export const closable = (items: readonly ReviewQueueItem[]) => items.filter((i) => i.leftover && i.actions.some((a) => a.id === "decline"));
/** Declines each of them, one after the other. Without an answer the rest isn't sent. */
export async function declineEach(items: readonly ReviewQueueItem[]): Promise<Omit<Came, "left">> {
  const came: Omit<Came, "left"> = { done: 0, named: [] };
  for (const [i, item] of items.entries()) {
    const action = item.actions.find((a) => a.id === "decline")!;
    const outcome = await sendDecision(action, requestOf(action, { checks: [], note: "", text: "" }, NOTHING), action.effect);
    if (outcome.state === "applied") came.done += 1;
    if (outcome.state === "failed" || (outcome.state === "applied" && outcome.heed)) came.named.push({ name: item.title, reason: outcome.message });
    if (outcome.state === "already") came.named.push({ name: item.title, reason: "It was already decided. Nothing was written again." });
    if (outcome.state === "uncertain") {
      came.named.push({ name: item.title, reason: "No answer came, so it is not known whether it was declined." }, ...items.slice(i + 1).map((rest) => ({ name: rest.title, reason: "It wasn't sent." })));
      break;
    }
  }
  return came;
}

/** What didn't go through, in one line: one item with its reason, several by their names; their reasons stand in the fold of the alert. */
export function cameWords({ named }: Pick<Came, "named">, of: number): string {
  if (named.length === 1) return `${named[0]!.name}${named[0]!.name.endsWith("?") ? "" : ":"} ${named[0]!.reason}`; // most titles are questions
  return `${named.length} of ${of} didn't go through as asked: ${firstNames(named.map((n) => n.name))}`;
}
