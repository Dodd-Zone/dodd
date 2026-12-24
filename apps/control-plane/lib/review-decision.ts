// What the Decision bar of the Review page offers for an item, and what becomes of a press on it. Everything it says and sends comes from the
// item's own `actions` (lib/review-queue.ts): no kind has a route, a word or an effect of its own here, and none is looked up by its kind.
// Client-safe, and pure but for sendDecision(). Pinned by scripts/review-page.selftest.ts.

import type { Decision, DecisionBarProps, DecisionChoice } from "@dodd/ui";
import { PROMISED, reviewRequest, type ReviewAction, type ReviewCall, type ReviewFile, type ReviewInputs, type ReviewNeed, type ReviewQueueItem, type ReviewTarget } from "@/lib/review-queue";

/** The text that would be posted, as the preview gave it. Only this text can be sent. */
export interface Posting {
  title: string;
  body: string;
  repo: string;
  /** What the leak scan found in it, and where. */
  findings: number;
  lines: string[];
  expectedText: string;
  /** An attempt to post it before that nobody knows the end of, and what to look at first. */
  earlier?: { attempt: string; issues: string; words: string };
}
/** What the owner has chosen beside the bar's own fields. */
export interface Chosen {
  target: ReviewTarget | null;
  posting: Posting | null;
}
/** Leaves the text that would be posted, and posts nothing. */
export const NOT_POSTED = "not-posted";
/** Neither is what the item asks for: one closes it without an answer, the other decides nothing. */
const ASIDE = ["withdraw", "ask-changes"];
const TEXT_NEEDS: ReviewNeed[] = ["reason", "note"];
const REVIEWED = { id: "reviewed", label: "I reviewed this revision" };

const all = (action: ReviewAction) => [...action.needs, ...(action.optional ?? [])];
const joined = (words: string[]) => (words.length < 2 ? words.join() : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`);

/** Why nothing that needs a reading can be decided: a text of it isn't on the page in full. */
export function unshown(files: readonly ReviewFile[]): string | null {
  const file = files.find((f) => f.fault || f.cut);
  return file ? `${file.path} can't be shown in full` : null;
}

export function barOf(item: Pick<ReviewQueueItem, "actions">, files: readonly ReviewFile[], { target, posting }: Chosen): Pick<DecisionBarProps, "choices" | "checks" | "note"> & { picks: boolean } {
  // While a text to post is on the page, only that is asked. With a finding in it, only an action that says so can post it.
  const open = item.actions.filter((a) => (posting ? a.preview && Boolean(a.onlyWith) === posting.findings > 0 : !a.onlyWith));
  // One that needs a target is offered once there is one: its effect names it.
  const offered = open.filter((a) => target || !a.needs.includes("target"));
  const missing = unshown(files);
  const choices = offered.map((a): DecisionChoice => {
    const effect = (a.needs.includes("target") && target?.effect) || a.effect;
    return {
      id: a.id, label: a.label, effect: a.preview && !posting ? `${effect} You read the exact text first.` : effect,
      tone: a.forGood ? "destructive" : a.primary || posting ? "primary" : ASIDE.includes(a.id) ? "quiet" : "secondary",
      needs: a.needs.includes("reviewed") ? [REVIEWED.id] : [],
      needsNote: a.needs.some((need) => TEXT_NEEDS.includes(need)),
      field: a.needs.includes("text") ? { label: "Your answer", placeholder: "Your answer" } : undefined,
      blocked: a.needs.includes("reviewed") ? missing : null,
      confirm: a.needs.includes("confirm") && (posting || !a.preview) ? (posting ? `Post this text in ${posting.repo}${posting.earlier ? " again" : ""}?` : `${a.label}?`) : undefined,
    };
  });
  const noted = offered.filter((a) => all(a).some((need) => TEXT_NEEDS.includes(need)));
  return {
    choices: posting ? [...choices, { id: NOT_POSTED, label: "Back", effect: choices.length ? "Posts nothing." : "What the leak scan found can't be posted from here. Nothing is posted.", tone: "quiet" }] : choices,
    checks: offered.some((a) => a.needs.includes("reviewed")) ? [REVIEWED] : [],
    note: noted.length ? { label: "Your note", placeholder: `Your note, for ${joined(noted.map((a) => `“${a.label}”`))}` } : undefined,
    picks: open.some((a) => a.needs.includes("target")),
  };
}

/** What a decision puts into the request of its action. Throws while something is missing. */
export function requestOf(action: ReviewAction, decision: Pick<Decision, "checks" | "note" | "text">, { target, posting }: Chosen): ReviewCall {
  const inputs: ReviewInputs = {
    reviewed: decision.checks.includes(REVIEWED.id), reason: decision.note, note: decision.note, text: decision.text,
    // The bar asks before it calls: a choice with a question comes here only after the yes.
    confirm: true, target: target ?? undefined, preview: posting?.expectedText,
  };
  const call = reviewRequest(action, inputs);
  // Only the attempt that was read about: a later one is asked about again.
  return posting?.earlier && action.preview ? { ...call, body: { ...call.body, again: posting.earlier.attempt } } : call;
}

export type Outcome =
  /** `heed`: something about it didn't go as asked, so the page doesn't go on by itself. `link`: what came of it. */
  | { state: "applied"; message: string; heed?: boolean; link?: string }
  | { state: "already"; at: string | null }
  /** `changed`: the item isn't what was shown any more, so it has to be read again. `still`: it was done, and the item waits all the same. `details`: the exact words of a fault that `message` says plainly. */
  | { state: "failed"; message: string; changed?: boolean; still?: boolean; details?: string }
  | { state: "uncertain" };

const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);
/** An interrupted change of several files that is looked at again: only one of its three ends is a decision. */
const RECONCILED: Record<string, Outcome> = {
  reconciled: { state: "applied", message: "All of its files were written, so it is done." },
  returned_to_review: { state: "failed", still: true, message: "None of its files was written, so nothing is left to reconcile. It waits here as before." },
  needs_decision: { state: "failed", still: true, message: "Not every file has the proposed text, so it stays interrupted. “Compare files” shows each one, and “Propose restore” asks for the old texts back." },
};
/** What a good answer says about what was promised before the press: the part that came true, and what didn't (`heed`). */
function cameOf(effect: string, body: Record<string, unknown>): { words: string[]; heed: boolean } {
  const declined = body.declined as { warning?: unknown } | undefined, warning: string[] = [];
  if (typeof declined?.warning === "string" && declined.warning) warning.push(declined.warning);
  if (body.approvalError) {
    effect = effect.replace(PROMISED.approval, "Writes the lesson.");
    warning.push(`It isn't approved yet: ${sentence(String(body.approvalError))}`);
  }
  // Its own words can hold a path of this computer.
  if (body.memoryError) {
    effect = effect.replace(PROMISED.memory, "").trim();
    warning.push("The memory file it came from stays as it is: it was changed since, or it couldn't be written.");
  }
  // Other groups can have problems, too; "*" is all of them.
  if (Array.isArray(body.problems) && body.problems.some((p: { group?: unknown } | null) => typeof p?.group === "string" && (p.group === "*" || p.group === body.group || (Array.isArray(body.approved) && body.approved.includes(p.group))))) {
    return { words: ["The approval is kept, but the copy that agents get couldn't be updated now. Dodd tries again the next time it delivers."], heed: true };
  }
  return { words: [effect, ...warning].filter(Boolean), heed: warning.length > 0 };
}
/** What the lists of lesson candidates and ideas say when their file is damaged (packages/lessons/src/queue-state.mjs). */
const DAMAGED_LIST = /^(Invalid queue JSON|Unsupported or invalid queue state): /;
/** The same said plainly, without the path that is in it. Null for any other fault. */
export const damagedList = (error: unknown): { message: string; details: string } | null =>
  typeof error === "string" && DAMAGED_LIST.test(error) ? { message: "Nothing was decided: the file with this list is damaged. It has to be repaired first.", details: error } : null;
/** What the answer of a route means. `body`: null for one that isn't JSON, such as the page of a server in between. */
export function outcomeOf(action: Pick<ReviewAction, "label" | "effect">, status: number, body: Record<string, unknown> | null): Outcome {
  if (status >= 200 && status < 300 && body) {
    const again = typeof body.status === "string" && Object.hasOwn(RECONCILED, body.status) ? RECONCILED[body.status] : undefined;
    if (again) return again.state === "applied" ? { ...again, message: `${action.label}: ${again.message}` } : again;
    const came = body.outcome as { ref?: unknown } | undefined, { words, heed } = cameOf(action.effect, body);
    const link = typeof came?.ref === "string" && /^https?:\/\//i.test(came.ref) ? came.ref : undefined;
    return { state: "applied", message: `${action.label}: ${words.join(" ")}`, ...(heed ? { heed } : {}), ...(link ? { link } : {}) };
  }
  // Without words of the dashboard itself nobody knows how far it came.
  if (!body) return status >= 500 || status < 300 ? { state: "uncertain" } : { state: "failed", message: `The dashboard answered with an error (${status}).` };
  if (status === 409 && body.reason === "decided") return { state: "already", at: typeof body.at === "string" ? body.at : null };
  const damaged = damagedList(body.error);
  if (damaged) return { state: "failed", ...damaged };
  const message = typeof body.error === "string" && body.error ? sentence(body.error) : `The dashboard answered with an error (${status}).`;
  return { state: "failed", message, ...(status === 409 && body.reason === "changed" ? { changed: true } : {}) };
}

/** One reading of an open item, as far as it says whether the item still waits. */
interface Reading {
  item?: unknown;
  decided?: { at: string | null } | null;
  asOf: string;
  missing?: true;
}
/** A decision and the reading before it can be this close together, and still in this order. */
const NEAR_MS = 2_000;
/**
 * What a new reading leaves of an open item. A decision takes nothing away: what is on the page is still what was decided on. `here`: what
 * this page knows of a decision that it sent. "applied" also holds where the store keeps nothing of it, such as after the removal of a
 * lesson, and until the answer to a "busy" one is there, nothing is said. A store that says when something was decided last can mean an
 * older decision: a change that was taken back is gone, and nobody decided it.
 */
export function followed<T extends Reading>(was: T, now: T, here?: string): T {
  if (!was.item || now.item) return now;
  if (here === "busy") return was;
  const old = Date.parse(now.decided?.at ?? "") < Date.parse(was.asOf) - NEAR_MS;
  if (here === "applied" || was.decided || (now.decided && !old)) return { ...was, asOf: now.asOf, decided: now.decided ?? was.decided ?? { at: null } };
  return { ...now, missing: true };
}

/** Longer than anything takes that a decision does, such as opening an issue. Without an end nobody could go on. */
const GIVE_UP_MS = 60_000;
export async function send(call: ReviewCall): Promise<{ status: number; body: Record<string, unknown> | null } | null> {
  try {
    const res = await fetch(call.path, { method: call.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(call.body), signal: AbortSignal.timeout(GIVE_UP_MS) });
    const body: unknown = await res.json().catch((err: unknown) => { if (err instanceof SyntaxError) return null; throw err; });
    return { status: res.status, body: body !== null && typeof body === "object" ? (body as Record<string, unknown>) : null };
  } catch {
    return null;
  }
}

/** Sends one decision once, with what has to go before it. */
export async function sendDecision(action: ReviewAction, call: ReviewCall, effect: string): Promise<Outcome> {
  const said = { label: action.label, effect };
  if (action.first) {
    const first = await send(action.first);
    const before = first ? outcomeOf(said, first.status, first.body) : { state: "uncertain" as const };
    if (before.state !== "applied") return before;
  }
  const answer = await send(call);
  return answer ? outcomeOf(said, answer.status, answer.body) : { state: "uncertain" };
}

/** Reads the exact text that a choice would post. Changes nothing. */
export async function readPosting(preview: ReviewCall): Promise<Posting | Outcome> {
  const answer = await send(preview), body = answer?.body;
  if (!answer) return { state: "failed", message: "The text couldn't be read: the dashboard did not answer. Nothing was posted." };
  if (answer.status !== 200 || !body) {
    const outcome = outcomeOf({ label: "", effect: "" }, answer.status, body ?? null);
    return outcome.state === "already" || outcome.state === "failed" ? outcome : { state: "failed", message: "The text couldn't be read. Nothing was posted." };
  }
  const text = (name: string) => (typeof body[name] === "string" ? (body[name] as string) : "");
  // Without its repository or its digest it isn't the text that would be posted.
  if (!text("repo") || !text("expectedText") || !text("title") || typeof body.findings !== "number") return { state: "failed", message: "The text couldn't be read in full. Nothing was posted." };
  const earlier = (body.earlier ?? undefined) as Posting["earlier"];
  return {
    title: text("title"), body: text("body"), repo: text("repo"), findings: body.findings, lines: Array.isArray(body.lines) ? body.lines.map(String) : [], expectedText: text("expectedText"),
    ...(earlier ? { earlier } : {}),
  };
}

const ask = async (id: string) => (await (await fetch(`/api/review/item?${new URLSearchParams({ id })}`, { signal: AbortSignal.timeout(GIVE_UP_MS) })).json()) as { status?: string; decidedAt?: string | null };
/** Whether the item doesn't wait any more. No answer, or a store that can't be read, is no yes. */
export const isGone = (id: string) => ask(id).then(({ status }) => status === "decided" || status === "unknown", () => false);

/** What became of a decision whose answer never came. Only reads. */
export async function lookUp(id: string): Promise<Outcome> {
  try {
    const view = await ask(id);
    if (view.status === "decided") return { state: "already", at: view.decidedAt ?? null };
    if (view.status === "waiting") return { state: "failed", message: "It still waits, so nothing was decided." };
    if (view.status === "unknown") return { state: "failed", message: "It doesn't wait any more, and nothing says what became of it." };
  } catch { /* still not known */ }
  return { state: "uncertain" };
}
