// Rounds of questions, the side of the owner: what is typed, "Take all recommendations", and sending. Only the
// dashboard's routes import this, after their check that the request is a press on the dashboard's own page. No tool for
// agents may import it.

import { createHash, randomUUID } from "node:crypto";
import type { z } from "zod";
import { recordActivity } from "./activity.ts";
import { canTake, DraftInputSchema, draftOf, DraftsSchema, holdsAnswer, isReady, recommendationOf, ROUND_LIMITS, ROUND_SCHEMA, type DraftInput, type Round, type RoundDraft, type RoundDrafts, type RoundQuestion } from "./round-model.ts";
import { addressOf, changeRound, getRound, readStored, RoundError, writeStored } from "./rounds.ts";
import { withStoreWrite } from "./write-lock.ts";

type Refusal = RoundError["refused"][number];
type DraftFile = z.infer<typeof DraftsSchema>;

/** The file of what is typed, with what a later Dodd added; an empty one when nothing was typed yet. Throws when it is there and can't be read. */
function draftFile(stateDir: string, id: string): DraftFile {
  try {
    return readStored(stateDir, id, ".draft", DraftsSchema);
  } catch (error) {
    if (error instanceof RoundError && error.code === "missing") return { schema: ROUND_SCHEMA, id, drafts: {} };
    throw error;
  }
}
/** What is typed; {} when nothing was typed yet. Throws when the file is there and can't be read. */
export const readDrafts = (stateDir: string, id: string): RoundDrafts => draftFile(stateDir, id).drafts;

/** The caller holds the lock and has read `file` under it. */
const writeDrafts = (stateDir: string, file: DraftFile, drafts: RoundDrafts) => writeStored(stateDir, file.id, ".draft", { ...file, drafts });

/** What a later Dodd put into a draft: it goes on into the draft that replaces it. */
function later(draft: RoundDraft | null): object {
  if (!draft) return {};
  const { key: _key, choices: _choices, text: _text, note: _note, discuss: _discuss, taken: _taken, beside: _beside, answer_note: _answerNote, ...rest } = draft;
  return rest;
}

/** Everything about a question that the look before sending shows. That an agent has read a message isn't shown there. */
export function lookDigest(q: RoundQuestion, draft: RoundDraft | null): string {
  const { sent_key: _key, talk, ...shown } = q;
  return createHash("sha256").update(JSON.stringify([shown, talk?.map(({ read: _read, ...said }) => said), draft])).digest("hex");
}

/** Only what the question can take, without what is empty; null when nothing is left. */
function cleaned(q: RoundQuestion, given: unknown): DraftInput | null {
  const wrong = (message: string) => new RoundError("invalid", message), parsed = DraftInputSchema.safeParse(given);
  if (!parsed.success) throw wrong(`This isn't an answer: the field ${parsed.error.issues[0]?.path.join(".") || "input"} is wrong.`);
  const input = parsed.data, choices = input.choices ?? [];
  if (q.kind === "text" ? choices.length : input.text) throw wrong("This question takes another kind of answer.");
  const labels = (q.options ?? []).map((o) => o.label);
  if (choices.some((c) => !labels.includes(c)) || new Set(choices).size !== choices.length || (q.kind === "one" && choices.length > 1)) throw wrong("Choose from the answers of this question.");
  if ((input.text?.length ?? 0) > ROUND_LIMITS.text) throw wrong(`Keep the answer under ${ROUND_LIMITS.text} characters.`);
  if ((input.note?.length ?? 0) > ROUND_LIMITS.note) throw wrong(`Keep the note under ${ROUND_LIMITS.note} characters.`);
  const left: DraftInput = {
    ...(choices.length ? { choices: labels.filter((l) => choices.includes(l)) } : {}), // in the order of the question
    ...(input.text ? { text: input.text } : {}), ...(input.note ? { note: input.note } : {}), ...(input.discuss ? { discuss: true } : {}),
  };
  return Object.keys(left).length ? left : null;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Keeps what is typed for one question. `expected` is the key of the draft it was typed over, null for none: with
 *  another one there by now (a second window), nothing is written and the refusal says "changed". */
export function saveDraft(stateDir: string, id: string, question: string, expected: string | null, input: DraftInput): RoundDraft | null {
  return withStoreWrite(stateDir, "decision", () => {
    const round = getRound(stateDir, id), file = draftFile(stateDir, id), q = round.questions.find((x) => x.id === question);
    if (!q) throw new RoundError("invalid", "This round has no such question.");
    const was = draftOf(q, file.drafts), next = cleaned(q, input);
    if (next && q.withdrawn) throw new RoundError("refused", "The question was withdrawn, so nothing can be answered.", [{ question, why: "withdrawn", at: q.withdrawn.at }]);
    if (next && q.answer?.read) throw new RoundError("refused", "The agent has read this answer, so it can't be changed any more.", [{ question, why: "read", at: q.answer.read.at }]);
    if (next?.discuss && round.withdrawn) throw new RoundError("refused", "The round was withdrawn, so nothing can be discussed any more. The answer you sent stays.", [{ question, why: "withdrawn", at: round.withdrawn.at }]);
    if ((was?.key ?? null) !== expected) throw new RoundError("refused", "This answer was changed in another window.", [{ question, why: "changed" }]);
    const { [question]: old, ...others } = file.drafts;
    if (!next) {
      if (old) writeDrafts(stateDir, file, others);
      return null;
    }
    const taken = was?.taken && !next.discuss && same(was.choices, next.choices) && same(was.text, next.text);
    const draft: RoundDraft = { ...later(was), key: randomUUID(), ...next, ...(taken ? { taken: true } : {}) };
    writeDrafts(stateDir, file, { ...others, [question]: draft });
    return draft;
  });
}

/** Fills the open questions that have a recommendation. Never one with an answer or one to discuss; a note stays. */
export function takeRecommendations(stateDir: string, id: string): string[] {
  return withStoreWrite(stateDir, "decision", () => {
    const round = getRound(stateDir, id), file = draftFile(stateDir, id), drafts = { ...file.drafts }, filled: string[] = [];
    for (const q of round.questions) {
      const was = draftOf(q, drafts);
      if (!canTake(q, was)) continue;
      drafts[q.id] = { ...later(was), ...(was?.note ? { note: was.note } : {}), ...recommendationOf(q)!, key: randomUUID(), taken: true };
      filled.push(q.id);
    }
    if (filled.length) writeDrafts(stateDir, file, drafts);
    return filled;
  });
}

/** Takes back what the button filled, as far as it is still that. */
export function undoRecommendations(stateDir: string, id: string): string[] {
  return withStoreWrite(stateDir, "decision", () => {
    const round = getRound(stateDir, id), file = draftFile(stateDir, id), drafts = { ...file.drafts }, emptied: string[] = [];
    for (const q of round.questions) {
      const was = draftOf(q, drafts);
      if (!was?.taken) continue;
      const left = { ...later(was), ...(was.note ? { note: was.note } : {}) };
      if (Object.keys(left).length) drafts[q.id] = { ...left, key: randomUUID() };
      else delete drafts[q.id];
      emptied.push(q.id);
    }
    if (emptied.length) writeDrafts(stateDir, file, drafts);
    return emptied;
  });
}

/** Sends what the look showed: `looked` has a lookDigest for each question. When one of them is another by now, was read
 *  or was withdrawn, nothing at all is sent, and the refusal names each. The caller has checked that the owner pressed it. */
export function sendAnswers(stateDir: string, id: string, looked: Readonly<Record<string, string>>): Round {
  const asked = Object.entries(looked);
  if (!asked.length) throw new RoundError("invalid", "There is nothing to send.");
  const { round } = changeRound(stateDir, id, (r) => {
    const file = draftFile(stateDir, id), refused: Refusal[] = [], at = new Date().toISOString(), beside: RoundDrafts = {};
    let nobody = false; // is there to discuss with: the round was withdrawn
    for (const [qid, digest] of asked) {
      const q = r.questions.find((x) => x.id === qid);
      if (!q) throw new RoundError("invalid", "This round has no such question.");
      const draft = draftOf(q, file.drafts);
      nobody ||= Boolean(draft?.discuss && r.withdrawn);
      if (q.withdrawn) refused.push({ question: qid, why: "withdrawn", at: q.withdrawn.at });
      else if (q.answer?.read) refused.push({ question: qid, why: "read", at: q.answer.read.at });
      else if (draft?.discuss && r.withdrawn) refused.push({ question: qid, why: "withdrawn", at: r.withdrawn.at });
      else if (lookDigest(q, draft) !== digest) refused.push({ question: qid, why: "changed" });
      else if (!isReady(q, draft)) refused.push({ question: qid, why: "empty" });
      else {
        const note = draft!.note?.trim();
        if (draft!.discuss) {
          if ((q.talk?.length ?? 0) >= ROUND_LIMITS.talk) throw new RoundError("full", `Question ${qid} has ${ROUND_LIMITS.talk} messages, as many as it can hold, so nothing was sent. Decide it, or leave it out.`);
          q.talk = [...(q.talk ?? []), { by: "me", text: note ?? "", at }];
          // The answer that was sent goes out of the round, so it has to stand beside the wish to discuss, where draftOf finds it.
          if (q.answer) {
            const answer = holdsAnswer(draft) ? {} : { ...(q.answer.choices ? { choices: q.answer.choices } : {}), ...(q.answer.text ? { text: q.answer.text } : {}) };
            const answer_note = q.answer.note && q.answer.note !== note ? { answer_note: q.answer.note } : {};
            if (Object.keys({ ...answer, ...answer_note }).length) beside[qid] = { ...draft!, ...answer, ...answer_note };
          }
          delete q.answer;
        } else {
          q.answer = {
            ...(draft!.choices?.length ? { choices: draft!.choices } : {}), ...(holdsAnswer({ text: draft!.text }) ? { text: draft!.text!.trim() } : {}),
            ...(note ? { note } : {}), at, by: "me", ...(q.answer ? { changed: true } : {}),
          };
        }
        q.sent_key = draft!.key;
      }
    }
    if (refused.length) throw new RoundError("refused", nobody ? "The round was withdrawn, so nothing can be discussed any more, and nothing was sent." : "Something changed since you looked, so nothing was sent.", refused);
    if (Object.keys(beside).length) writeDrafts(stateDir, file, { ...file.drafts, ...beside }); // before the round, so that it is never in neither file
  }, "send");
  recordActivity(stateDir, { kind: "round.sent", ref: id, title: round.title, detail: `${asked.length}`, href: addressOf(id) });
  // The answers are on disk. What was sent and still stands among the drafts is passed over by its key (draftOf), so a failure here loses nothing.
  try {
    withStoreWrite(stateDir, "decision", () => {
      const now = getRound(stateDir, id), file = draftFile(stateDir, id);
      writeDrafts(stateDir, file, Object.fromEntries(Object.entries(file.drafts).flatMap(([qid, d]) => {
        const q = now.questions.find((x) => x.id === qid), left = q ? draftOf(q, file.drafts) : d;
        return left ? [[qid, left]] : [];
      })));
    });
  } catch { /* said above */ }
  return round;
}
