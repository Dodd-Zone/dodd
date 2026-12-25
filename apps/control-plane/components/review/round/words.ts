// The words on the page of a round of questions. Pure; pinned by scripts/round-page.selftest.ts.

import { timeWords } from "@dodd/ui/time/html";
import { SESSION_AGENTS } from "@dodd/tasks/session-agents";
import { awaitsReply, countsOf, draftOf, holdsAnswer, isReady, isUndecided, stateOf, type DraftInput, type Round, type RoundDraft, type RoundDrafts, type RoundQuestion } from "@dodd/tasks/round-model";
import { clean } from "@/lib/review-queue";
import { counted } from "@/lib/pages/words";
import type { StatusName } from "@dodd/ui";

export interface Clock { now: string; timeZone: string }
/** "14:32", and on another day "24 Dec 14:32". */
export function atWords(value: string, clock: Clock): string {
  return timeWords({ value, ...clock, format: "clock" })?.text.replace(/^today /, "") ?? "";
}
/** Text of an agent with several lines, without what can't be seen or turns the direction. */
export const lines = (text: string) => text.split(/\r?\n/).map(clean).join("\n").replace(/\n{3,}/g, "\n\n").trim();

/** The program that asked, by its name; "the agent" where nobody said it. */
export const agentOf = ({ agent }: { agent?: string }): string => SESSION_AGENTS.find((a) => a.harness === agent)?.label ?? (clean(agent ?? "").slice(0, 60) || "the agent");
/** At the beginning of a sentence. */
export const Agent = (by: { agent?: string }) => agentOf(by).replace(/^the agent$/, "The agent");

/** The answer in one line. */
export const answerWords = (a: DraftInput) => [...(a.choices ?? []).map(clean), ...(a.text?.trim() ? [a.text.trim()] : [])].join(" · ");

/** Its answer stands beside a wish to discuss that was sent, and the reply isn't there yet. */
export const isKept = (q: RoundQuestion, draft: RoundDraft | null): boolean => Boolean(draft?.beside && awaitsReply(q));

/** All of an answer: what was chosen or written, the note, and whether it is to be discussed. "" when there is nothing. */
export function wholeWords(d: DraftInput | null | undefined): string {
  if (!d) return "";
  const answer = answerWords(d), note = d.note?.trim();
  return [answer && `“${answer}”`, note && `${answer ? "with " : ""}the note “${note}”`, d.discuss && "to discuss before deciding"].filter(Boolean).join(", ");
}
/** Both versions whole, before one of them is given up. */
export function changedWords(mine: DraftInput, stored: DraftInput | null, sent: DraftInput | undefined): string {
  const other = wholeWords(stored) || (sent ? `${wholeWords(sent)}, already sent` : "empty");
  return `Another window changed this answer. Yours: ${wholeWords(mine) || "empty"}. The other: ${other}.`;
}

export function statusOf(q: RoundQuestion, draft: RoundDraft | null, clock: Clock): { kind: StatusName; label: string } {
  const state = stateOf(q);
  if (state === "withdrawn") return { kind: "off", label: "Withdrawn" };
  if (state === "read") return { kind: "done", label: `Sent ${atWords(q.answer!.at, clock)}` };
  if (draft?.discuss) return { kind: "waiting", label: "To discuss" };
  if (isKept(q, draft)) return { kind: "waiting", label: "Sent, to discuss" };
  if (draft?.beside) return { kind: "waiting", label: "Answered before the reply" };
  if (holdsAnswer(draft)) return state === "sent" ? { kind: "waiting", label: "Changed, not sent" } : { kind: "done", label: draft?.taken ? "Recommendation taken" : "Answered" };
  if (state === "sent") return { kind: "done", label: `Sent ${atWords(q.answer!.at, clock)}` };
  if (awaitsReply(q)) return { kind: "waiting", label: "Sent, to discuss" };
  return { kind: "todo", label: q.talk?.length ? "Open, with a reply" : "Open" };
}

/** The questions under their headings, in the order the headings come. Without any heading there is one group without a name. */
export function groupsOf(questions: readonly RoundQuestion[]): { name: string | null; questions: RoundQuestion[] }[] {
  const by = new Map<string, RoundQuestion[]>();
  for (const q of questions) by.set(clean(q.section ?? ""), [...(by.get(clean(q.section ?? "")) ?? []), q]);
  return [...by].map(([name, all]) => ({ name: name || (by.size > 1 ? "More questions" : null), questions: all }));
}
/** "2 of 3" of one group. */
export function groupFigure(questions: readonly RoundQuestion[], drafts: RoundDrafts): string {
  const { answered, total } = countsOf(questions, drafts);
  return `${answered} of ${total}`;
}

/** What is taken along when it is sent, and what stays. */
export function partsOf(round: Round, drafts: RoundDrafts) {
  const all = round.questions.map((q) => ({ q, draft: draftOf(q, drafts) }));
  const ready = all.filter(({ q, draft }) => isReady(q, draft));
  return {
    ready,
    taken: ready.filter(({ draft }) => draft!.taken && !draft!.discuss),
    own: ready.filter(({ draft }) => !draft!.taken && !draft!.discuss),
    discuss: ready.filter(({ draft }) => draft!.discuss),
    open: all.filter(({ q, draft }) => isUndecided(q) && !isReady(q, draft)),
  };
}
/** "3 of 8 answered, 1 to discuss". */
export function progressWords(round: Round, drafts: RoundDrafts): string {
  const { answered, total, discuss } = countsOf(round.questions, drafts);
  return `${answered} of ${total} answered${discuss ? `, ${discuss} to discuss` : ""}`;
}
/** The bar of the look: what goes, and what becomes of the rest. */
export function lookWords(round: Round, drafts: RoundDrafts): { goes: string; rest: string; send: string } {
  const { ready, discuss, open } = partsOf(round, drafts), answers = ready.length - discuss.length, { total } = countsOf(round.questions, {});
  const goes = [answers || !discuss.length ? counted(answers, "answer") : null, discuss.length ? `${discuss.length} to discuss` : null].filter(Boolean).join(" and ");
  return {
    goes: `${goes} for ${agentOf(round)}`,
    rest: open.length ? `${open.length === 1 ? "1 stays here until you answer it." : `${open.length} stay here until you answer them.`}` : discuss.length ? "What you want to discuss comes back to you here." : "Then this round is finished.",
    send: `Send ${ready.length} of ${total}`,
  };
}
/** What was sent and isn't read yet, and when the agent will see it; null when there is nothing to say. */
export function sentWords(round: Round, clock: Clock): string | null {
  const all = round.questions.filter((q) => !q.withdrawn), sent = all.filter((q) => q.answer || awaitsReply(q));
  const times = sent.map((q) => ({ at: q.answer?.at ?? q.talk!.at(-1)!.at, read: q.answer ? q.answer.read : q.talk!.at(-1)!.read }));
  if (!times.length) return null;
  const last = times.map((t) => t.at).sort().at(-1)!, unread = times.some((t) => !t.read), left = all.length - sent.length;
  const lastRead = times.flatMap((t) => t.read?.at ?? []).sort().at(-1);
  return [
    `You sent ${sent.length} of ${all.length}, the last at ${atWords(last, clock)}.`.replace(times.every((t) => t.at === last) ? ", the last at" : "\0", " at"),
    unread ? `${Agent(round)} reads ${sent.length === 1 ? "it" : "them"} when its session goes on; Dodd can't wake it.` : `${Agent(round)} read ${sent.length === 1 ? "it" : "them"} at ${atWords(lastRead!, clock)}.`,
    left ? (left === 1 ? "The other one stays here for you." : `The other ${left} stay here for you.`) : null,
  ].filter(Boolean).join(" ");
}
/** The question before a round is dismissed. A change of an answer that was sent can still go afterwards. */
export function dismissWords(round: Round, drafts: RoundDrafts): string {
  const lost = partsOf(round, drafts).ready.filter(({ q }) => isUndecided(q)).length;
  return `Dismiss this round? The open questions close without an answer.${lost ? ` ${lost} of them ${lost === 1 ? "is" : "are"} filled in but not sent, and won't go out.` : ""} What you sent stays.`;
}
/** What the owner puts into the agent's own thread, as Dodd can't wake it. */
export const lineFor = (round: Pick<Round, "id">) => `The answers to ${round.id} are in Dodd: read them with round_get.`;

/** Why nothing was sent, with each question that stopped it. */
export function refusedWords(error: string | undefined, refused: readonly { question: string; why: string }[] = []): string {
  const WHY: Record<string, string> = { changed: "was changed in another window or by the agent", read: "was read by the agent", withdrawn: "was withdrawn", empty: "has nothing to send" };
  return [error ?? "Nothing was sent.", ...refused.map((r) => `Question ${r.question} ${WHY[r.why] ?? "can't be sent"}.`), refused.length ? "Look through it again." : null].filter(Boolean).join(" ");
}
