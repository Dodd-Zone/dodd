// What the Decision bar of the Review page offers for an item, and what becomes of a press on it. Everything it says and sends comes from the
// item's own `actions` (lib/review-queue.ts): no kind has a route, a word or an effect of its own here, and none is looked up by its kind.
// Client-safe, and pure but for sendDecision(). Pinned by scripts/review-page.selftest.ts.

import type { Decision, DecisionBarProps, DecisionChoice } from "@dodd/ui";
import { reviewRequest, type ReviewAction, type ReviewCall, type ReviewFile, type ReviewInputs, type ReviewNeed, type ReviewQueueItem, type ReviewTarget } from "@/lib/review-queue";

/** The text that would be posted, as the preview gave it. Only this text can be sent. */
export interface Posting {
  title: string;
  body: string;
  repo: string;
  /** What the leak scan found in it, and where. */
  findings: number;
  lines: string[];
  expectedText: string;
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
      tone: a.primary || posting ? "primary" : ASIDE.includes(a.id) ? "quiet" : "secondary",
      needs: a.needs.includes("reviewed") ? [REVIEWED.id] : [],
      needsNote: a.needs.some((need) => TEXT_NEEDS.includes(need)),
      field: a.needs.includes("text") ? { label: "Your answer", placeholder: "Your answer" } : undefined,
      blocked: a.needs.includes("reviewed") ? missing : null,
      confirm: a.needs.includes("confirm") && (posting || !a.preview) ? (posting ? `Post this text in ${posting.repo}?` : `${a.label}?`) : undefined,
    };
  });
  const noted = offered.filter((a) => all(a).some((need) => TEXT_NEEDS.includes(need)));
  return {
    choices: posting ? [...choices, { id: NOT_POSTED, label: "Back", effect: choices.length ? "Posts nothing." : "What the leak scan found can't be posted from here. Nothing is posted.", tone: "quiet" }] : choices,
    checks: offered.some((a) => a.needs.includes("reviewed")) ? [REVIEWED] : [],
    note: noted.length ? { label: "Your note", placeholder: `Your note, for “${joined(noted.map((a) => a.label))}”` } : undefined,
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
  return reviewRequest(action, inputs);
}

export type Outcome =
  /** `heed`: something about it didn't go as asked, so the page doesn't go on by itself. `link`: what came of it. `deleted`: its store keeps
   *  nothing of the item, so no later reading can say that it was decided. */
  | { state: "applied"; message: string; heed?: boolean; link?: string; deleted?: boolean }
  | { state: "already"; at: string | null }
  /** `changed`: the item isn't what was shown any more, so it has to be read again. */
  | { state: "failed"; message: string; changed?: boolean }
  | { state: "uncertain" };

const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);
/** What the answer of a route means. `body`: null for one that isn't JSON, such as the page of a server in between. */
export function outcomeOf(action: Pick<ReviewAction, "label" | "effect">, status: number, body: Record<string, unknown> | null): Outcome {
  if (status >= 200 && status < 300 && body) {
    const declined = body.declined as { warning?: unknown } | undefined, came = body.outcome as { ref?: unknown } | undefined;
    const warning = [declined?.warning, body.approvalError && `It isn't approved yet: ${sentence(String(body.approvalError))}`].filter((w): w is string => typeof w === "string" && w !== "");
    const link = typeof came?.ref === "string" && /^https?:\/\//i.test(came.ref) ? came.ref : undefined;
    return { state: "applied", message: [`${action.label}: ${action.effect}`, ...warning].join(" "), ...(warning.length ? { heed: true } : {}), ...(link ? { link } : {}), ...(body.deleted === true ? { deleted: true } : {}) };
  }
  // Without words of the dashboard itself nobody knows how far it came.
  if (!body) return status >= 500 || status < 300 ? { state: "uncertain" } : { state: "failed", message: `The dashboard answered with an error (${status}).` };
  if (status === 409 && body.reason === "decided") return { state: "already", at: typeof body.at === "string" ? body.at : null };
  const message = typeof body.error === "string" && body.error ? sentence(body.error) : `The dashboard answered with an error (${status}).`;
  return { state: "failed", message, ...(status === 409 && body.reason === "changed" ? { changed: true } : {}) };
}

/** Longer than anything takes that a decision does, such as opening an issue. Without an end nobody could go on. */
const GIVE_UP_MS = 60_000;
async function send(call: ReviewCall): Promise<{ status: number; body: Record<string, unknown> | null } | null> {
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
  return { title: text("title"), body: text("body"), repo: text("repo"), findings: body.findings, lines: Array.isArray(body.lines) ? body.lines.map(String) : [], expectedText: text("expectedText") };
}

/** What became of a decision whose answer never came. Only reads. */
export async function lookUp(id: string): Promise<Outcome> {
  try {
    const res = await fetch(`/api/review/item?${new URLSearchParams({ id })}`, { signal: AbortSignal.timeout(GIVE_UP_MS) });
    const view = (await res.json()) as { status?: string; decidedAt?: string | null; reason?: string };
    if (view.status === "decided") return { state: "already", at: view.decidedAt ?? null };
    if (view.status === "waiting") return { state: "failed", message: "It still waits, so nothing was decided." };
    if (view.status === "unknown") return { state: "failed", message: "It doesn't wait any more, and nothing says what became of it." };
  } catch { /* still not known */ }
  return { state: "uncertain" };
}
