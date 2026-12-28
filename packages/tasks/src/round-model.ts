// A round of questions (docs/tasks-and-mcp.md, "Rounds of questions"): its format, and what can be said about it
// without reading a file. No Node import, so the page in the browser uses it as well.

import { z } from "zod";

export const ROUND_SCHEMA = 1;
export const ROUND_ID = /^R-[0-9a-z]{6,20}$/;
/** Lengths in characters; `waiting`: rounds that may be open at a time. */
export const ROUND_LIMITS = { title: 160, settles: 1000, questions: 30, options: 10, label: 200, line: 300, points: 5, text: 5000, note: 2000, reply: 4000, reason: 300, talk: 40, waiting: 20 } as const;

const L = ROUND_LIMITS;
const time = z.string().refine((t) => Number.isFinite(Date.parse(t)), "not a time");

/** The path under content/ of a document beside a question; null for anything but a Markdown file there. */
export function documentId(path: string): string | null {
  const [top, ...rest] = path.split("/");
  return top === "content" && /^[^\\:\p{Cc}]+\.md$/iu.test(path) && rest.every((part) => part && part !== "." && part !== "..") ? rest.join("/") : null;
}

// ---- what an agent sends

const OptionInput = z.strictObject({
  label: z.string().trim().min(1).max(L.label).describe("The answer in a few words."),
  detail: z.string().trim().min(1).max(L.line).optional().describe("One line that explains it."),
  for: z.array(z.string().trim().min(1).max(L.line)).max(L.points).optional().describe("What speaks for it."),
  against: z.array(z.string().trim().min(1).max(L.line)).max(L.points).optional().describe("What speaks against it."),
  recommended: z.boolean().optional().describe("You recommend it. Not more than one option of a single choice."),
});
const DocumentInput = z.strictObject({ path: z.string().trim().min(1).max(L.line).refine((p) => documentId(p) !== null, "a Markdown file under content/, without . or .. in its path"), title: z.string().trim().min(1).max(L.label) });
const QuestionInput = z.strictObject({
  section: z.string().trim().min(1).max(L.label).optional().describe("Heading it stands under. Questions of one section stand together."),
  question: z.string().trim().min(3).max(500),
  kind: z.enum(["one", "many", "text"]).describe("one: a single choice. many: several may be chosen. text: the user's own words."),
  help: z.string().trim().min(1).max(L.settles).optional().describe("What the user needs to know to answer."),
  options: z.array(OptionInput).min(2).max(L.options).optional().describe("The answers on offer. Not for kind text."),
  recommended: z.string().trim().min(1).max(L.settles).optional().describe("Only for kind text: the text you recommend."),
  document: DocumentInput.optional().describe("Only for this question: a Markdown file under content/ that is shown beside it, e.g. content/missions/x/evidence/costs.md."),
});
export const RoundInputShape = {
  title: z.string().trim().min(3).max(L.title).describe("What the round is about, e.g. 'Reading list app: how version 2 starts'."),
  settles: z.string().trim().min(3).max(L.settles).describe("What the answers settle, in one or two sentences."),
  document: DocumentInput.optional().describe("What the whole round is about, such as the plan: a Markdown file under content/. It is linked above the questions."),
  project: z.string().trim().min(1).max(60).optional().describe("A project key from project_list."),
  asked_by: z.strictObject({ kind: z.enum(["task", "job", "session"]), ref: z.string().trim().min(1).max(120) }).describe("Who asks: a task id, a job name, or this session's id."),
  questions: z.array(QuestionInput).min(1).max(L.questions),
};
/** Two labels that read the same can't be told apart in an answer. */
const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
export const RoundInputSchema = z.strictObject(RoundInputShape).superRefine((round, ctx) => {
  round.questions.forEach((q, i) => {
    const wrong = (field: string, message: string) => ctx.addIssue({ code: "custom", path: ["questions", i, field], message });
    if (q.kind === "text") {
      if (q.options) wrong("options", "a question of kind text has no options");
      return;
    }
    if (!q.options) return wrong("options", "give 2 to 10 options, or use kind text");
    if (q.recommended) wrong("recommended", "mark the option as recommended instead");
    if (new Set(q.options.map((o) => fold(o.label))).size !== q.options.length) wrong("options", "two options read the same");
    if (q.kind === "one" && q.options.filter((o) => o.recommended).length > 1) wrong("options", "recommend one option of a single choice");
  });
});
export type RoundInput = z.input<typeof RoundInputSchema>;

// ---- what is stored. Loose: a later Dodd may add fields, and a rewrite keeps them.

const Answer = z.looseObject({
  choices: z.array(z.string()).optional(),
  text: z.string().optional(),
  note: z.string().optional(),
  at: time,
  /** "me" only from the dashboard's own page, after its check. Nothing else writes an answer. */
  by: z.literal("me"),
  /** It replaced one that was sent earlier and not read. */
  changed: z.boolean().optional(),
  read: z.looseObject({ at: time, by: z.string() }).optional(),
});
const Said = z.looseObject({ by: z.enum(["me", "agent"]), name: z.string().optional(), text: z.string(), at: time, read: z.looseObject({ at: time, by: z.string() }).optional() });
const Closed = z.looseObject({ at: time, reason: z.string(), by: z.enum(["me", "agent"]), name: z.string().optional() });
const StoredOption = z.looseObject({ label: z.string(), detail: z.string().optional(), for: z.array(z.string()).optional(), against: z.array(z.string()).optional(), recommended: z.boolean().optional() });
const StoredDocument = z.looseObject({ path: z.string(), title: z.string() });
const Question = z.looseObject({
  id: z.string().regex(/^\d{1,3}$/),
  section: z.string().optional(),
  question: z.string(),
  kind: z.enum(["one", "many", "text"]),
  help: z.string().optional(),
  options: z.array(StoredOption).optional(),
  recommended: z.string().optional(),
  document: StoredDocument.optional(),
  answer: Answer.optional(),
  /** What was said about it before it was decided, oldest first. */
  talk: z.array(Said).optional(),
  withdrawn: Closed.optional(),
  /** The draft that was sent last: when it is still in the file of drafts, it isn't open any more. */
  sent_key: z.string().optional(),
}).refine((q) => q.kind === "text" || (q.options?.length ?? 0) > 0, "a choice without options");
export const RoundSchema = z.looseObject({
  schema: z.literal(ROUND_SCHEMA),
  id: z.string().regex(ROUND_ID),
  title: z.string(),
  settles: z.string(),
  document: StoredDocument.optional(),
  project: z.string().optional(),
  asked_by: z.looseObject({ kind: z.enum(["task", "job", "session"]), ref: z.string() }),
  /** The name of the agent's program, as its connection says it. */
  agent: z.string().optional(),
  created: time,
  questions: z.array(Question).min(1).refine((all) => new Set(all.map((q) => q.id)).size === all.length, "two questions have the same id"),
  withdrawn: Closed.optional(),
});
export type Round = z.infer<typeof RoundSchema>;
export type RoundQuestion = Round["questions"][number];
export type RoundAnswer = z.infer<typeof Answer>;

/** What the owner typed for a question and hasn't sent. `key` is new with every change. */
const Draft = z.looseObject({
  key: z.string(),
  choices: z.array(z.string()).optional(),
  text: z.string().optional(),
  note: z.string().optional(),
  discuss: z.boolean().optional(),
  /** It came with "Take all recommendations" and is still that. */
  taken: z.boolean().optional(),
  /** The answer that stood beside a wish to discuss: only the note was sent, and this stays for the decision. */
  beside: z.boolean().optional(),
  /** The note of the sent answer that goes back into discussion: `note` is what the owner wants to discuss, and this returns with the answer. */
  answer_note: z.string().optional(),
});
export const DraftsSchema = z.looseObject({ schema: z.literal(ROUND_SCHEMA), id: z.string().regex(ROUND_ID), drafts: z.record(z.string(), Draft) });
export type RoundDraft = z.infer<typeof Draft>;
export type RoundDrafts = Record<string, RoundDraft>;
/** What the owner's page sends for one question. */
export const DraftInputSchema = z.strictObject({ choices: z.array(z.string()).optional(), text: z.string().optional(), note: z.string().optional(), discuss: z.boolean().optional() });
export type DraftInput = z.infer<typeof DraftInputSchema>;

// ---- what can be said about it

/** The owner wanted to talk about it. A message that an agent put there unasked doesn't make it a discussion. */
const isDiscussed = (q: RoundQuestion) => q.talk?.some((said) => said.by === "me") ?? false;
/** withdrawn; read: its answer can't be changed any more; sent: it can; discussing: talked about and not decided; open. */
export type QuestionState = "withdrawn" | "read" | "sent" | "discussing" | "open";
export function stateOf(q: RoundQuestion): QuestionState {
  if (q.withdrawn) return "withdrawn";
  if (q.answer) return q.answer.read ? "read" : "sent";
  return isDiscussed(q) ? "discussing" : "open";
}
/** It still waits for the owner's decision. */
export const isUndecided = (q: RoundQuestion) => !q.withdrawn && !q.answer;
/** The round waits for the owner. */
export const isRoundOpen = (r: Round) => !r.withdrawn && r.questions.some(isUndecided);

/** When something of it was decided last: an answer, or a question taken back; null: nothing yet. */
export function lastDecided(r: Round): string | null {
  const times = [r.withdrawn?.at, ...r.questions.map((q) => q.withdrawn?.at ?? q.answer?.at)].filter((t) => t !== undefined);
  return times.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
}
/** Since when it no longer waits, as far as that is known; null while it does. An answer that was changed keeps only its later time, so
 *  the others tell: this may be too early, and never too late. */
export function closedSince(r: Round): string | null {
  if (isRoundOpen(r)) return null;
  const firsts = r.questions.filter((q) => q.withdrawn || !q.answer?.changed);
  return firsts.length ? lastDecided({ ...r, questions: firsts }) : r.created;
}

/** The owner wants to talk about it, and the agent has not replied yet. */
export const awaitsReply = (q: RoundQuestion) => isUndecided(q) && q.talk?.at(-1)?.by === "me";

/** What is typed for a question and not sent yet. Of one that was sent to discuss, the answer beside it is left, under a key of its own.
 *  That is worked out from the draft itself, so it holds also when the file could not be tidied after sending. */
export const draftOf = (q: RoundQuestion, drafts: RoundDrafts): RoundDraft | null => {
  const d = Object.hasOwn(drafts, q.id) ? drafts[q.id]! : null;
  if (!d) return null;
  const key = `${d.key}+`;
  if (d.discuss && q.sent_key === key) return null; // what was left of it is sent as well
  if (d.key !== q.sent_key) return d;
  if (!d.discuss || !(d.choices?.length || d.text)) return null;
  const { note: _sent, discuss: _done, taken: _taken, answer_note: note, ...left } = d;
  return { ...left, ...(note ? { note } : {}), key, beside: true };
};
export const holdsAnswer = (d: DraftInput | null) => Boolean(d && (d.choices?.length || d.text?.trim()));
/** An answer that waits for the agent's reply: until then it isn't one. */
const isHeld = (q: RoundQuestion, d: RoundDraft | null) => Boolean(d?.beside && awaitsReply(q));
/** What "Look and send" takes along: an answer, or a wish to talk about it. */
export const isReady = (q: RoundQuestion, d: RoundDraft | null) => Boolean(d && !q.withdrawn && !q.answer?.read && (d.discuss || holdsAnswer(d)) && !isHeld(q, d));
export function recommendationOf(q: RoundQuestion): DraftInput | null {
  if (q.kind === "text") return q.recommended ? { text: q.recommended } : null;
  const choices = (q.options ?? []).filter((o) => o.recommended).map((o) => o.label);
  return choices.length ? { choices } : null;
}
/** What "Take all recommendations" fills: open, without an answer or a wish to talk, and with a recommendation. */
export const canTake = (q: RoundQuestion, d: RoundDraft | null) => stateOf(q) === "open" && !holdsAnswer(d) && !d?.discuss && recommendationOf(q) !== null;

export interface RoundCounts { total: number; answered: number; discuss: number; sent: number; ready: number }
/** "3 of 8 answered, 1 to discuss": what is typed counts as answered. A withdrawn question isn't counted at all. */
export function countsOf(questions: readonly RoundQuestion[], drafts: RoundDrafts): RoundCounts {
  const c: RoundCounts = { total: 0, answered: 0, discuss: 0, sent: 0, ready: 0 };
  for (const q of questions) {
    if (q.withdrawn) continue;
    const d = draftOf(q, drafts);
    c.total++;
    if (q.answer) c.sent++;
    if (isReady(q, d)) c.ready++;
    if (d?.discuss && !q.answer?.read) c.discuss++;
    else if (q.answer || (holdsAnswer(d) && !isHeld(q, d))) c.answered++;
    else if (isDiscussed(q)) c.discuss++;
  }
  return c;
}
/** The first question that waits for the owner and has nothing chosen yet; one that the agent has replied to counts again. */
export const nextOpen = (r: Round, drafts: RoundDrafts) => r.questions.find((q) => {
  const d = draftOf(q, drafts);
  return isUndecided(q) && !awaitsReply(q) && (!isReady(q, d) || d?.beside);
}) ?? null;
