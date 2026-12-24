// Rounds of questions, the side of the owner: what is typed, "Take all recommendations", and sending. Only the
// dashboard's routes import this, after their check that the request is a press on the dashboard's own page. No tool for
// agents may import it (services/mcp/src/round-tools.selftest.ts pins that).

import { createHash, randomUUID } from "node:crypto";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { recordActivity } from "./activity.ts";
import { canTake, draftOf, DraftsSchema, holdsAnswer, isReady, recommendationOf, ROUND_LIMITS, ROUND_SCHEMA, type DraftInput, type Round, type RoundDraft, type RoundDrafts, type RoundQuestion } from "./round-model.ts";
import { addressOf, changeRound, getRound, readStored, RoundError, roundFile } from "./rounds.ts";
import { withStoreWrite } from "./write-lock.ts";

type Refusal = RoundError["refused"][number];

/** What is typed; {} when nothing was typed yet. Throws when the file is there and can't be read. */
export function readDrafts(stateDir: string, id: string): RoundDrafts {
  try {
    return readStored(stateDir, id, ".draft", DraftsSchema).drafts;
  } catch (error) {
    if (error instanceof RoundError && error.code === "missing") return {};
    throw error;
  }
}

/** The caller holds the lock and has read the file, so fields of a later Dodd are in `drafts`. */
function writeDrafts(stateDir: string, id: string, drafts: RoundDrafts): void {
  writeFileAtomic(roundFile(stateDir, id, ".draft"), `${JSON.stringify({ schema: ROUND_SCHEMA, id, drafts }, null, 2)}\n`);
}

/** Everything about a question that the look before sending shows. */
export function lookDigest(q: RoundQuestion, draft: RoundDraft | null): string {
  const { sent_key: _key, ...shown } = q;
  return createHash("sha256").update(JSON.stringify([shown, draft])).digest("hex");
}

/** Only what the question can take, without what is empty; null when nothing is left. */
function cleaned(q: RoundQuestion, input: DraftInput): DraftInput | null {
  const wrong = (message: string) => new RoundError("invalid", message);
  const choices = input.choices ?? [];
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
    const round = getRound(stateDir, id), drafts = readDrafts(stateDir, id);
    const q = round.questions.find((x) => x.id === question);
    if (!q) throw new RoundError("invalid", "This round has no such question.");
    const was = draftOf(q, drafts), next = cleaned(q, input);
    if (next && q.withdrawn) throw new RoundError("refused", "The question was withdrawn, so nothing can be answered.", [{ question, why: "withdrawn", at: q.withdrawn.at }]);
    if (next && q.answer?.read) throw new RoundError("refused", "The agent has read this answer, so it can't be changed any more.", [{ question, why: "read", at: q.answer.read.at }]);
    if ((was?.key ?? null) !== expected) throw new RoundError("refused", "This answer was changed in another window.", [{ question, why: "changed" }]);
    const { [question]: _old, ...others } = drafts;
    if (!next) {
      if (_old) writeDrafts(stateDir, id, others);
      return null;
    }
    const taken = was?.taken && !next.discuss && same(was.choices, next.choices) && same(was.text, next.text);
    const draft: RoundDraft = { key: randomUUID(), ...next, ...(taken ? { taken: true } : {}) };
    writeDrafts(stateDir, id, { ...others, [question]: draft });
    return draft;
  });
}

/** Fills the open questions that have a recommendation. Never one with an answer or one to discuss; a note stays. */
export function takeRecommendations(stateDir: string, id: string): string[] {
  return withStoreWrite(stateDir, "decision", () => {
    const round = getRound(stateDir, id), drafts = { ...readDrafts(stateDir, id) }, filled: string[] = [];
    for (const q of round.questions) {
      const was = draftOf(q, drafts);
      if (!canTake(q, was)) continue;
      drafts[q.id] = { ...(was?.note ? { note: was.note } : {}), ...recommendationOf(q)!, key: randomUUID(), taken: true };
      filled.push(q.id);
    }
    if (filled.length) writeDrafts(stateDir, id, drafts);
    return filled;
  });
}

/** Takes back what the button filled, as far as it is still that. */
export function undoRecommendations(stateDir: string, id: string): string[] {
  return withStoreWrite(stateDir, "decision", () => {
    const round = getRound(stateDir, id), drafts = { ...readDrafts(stateDir, id) }, emptied: string[] = [];
    for (const q of round.questions) {
      const was = draftOf(q, drafts);
      if (!was?.taken) continue;
      if (was.note) drafts[q.id] = { key: randomUUID(), note: was.note };
      else delete drafts[q.id];
      emptied.push(q.id);
    }
    if (emptied.length) writeDrafts(stateDir, id, drafts);
    return emptied;
  });
}

/** Sends what the look showed: `looked` has a lookDigest for each question. When one of them is another by now, was read
 *  or was withdrawn, nothing at all is sent, and the refusal names each. The caller has checked that the owner pressed it. */
export function sendAnswers(stateDir: string, id: string, looked: Readonly<Record<string, string>>): Round {
  const asked = Object.entries(looked);
  if (!asked.length) throw new RoundError("invalid", "There is nothing to send.");
  const { round, result } = changeRound(stateDir, id, (r) => {
    const drafts = readDrafts(stateDir, id), refused: Refusal[] = [], at = new Date().toISOString();
    for (const [qid, digest] of asked) {
      const q = r.questions.find((x) => x.id === qid);
      if (!q) throw new RoundError("invalid", "This round has no such question.");
      const draft = draftOf(q, drafts);
      if (q.withdrawn) refused.push({ question: qid, why: "withdrawn", at: q.withdrawn.at });
      else if (q.answer?.read) refused.push({ question: qid, why: "read", at: q.answer.read.at });
      else if (lookDigest(q, draft) !== digest) refused.push({ question: qid, why: "changed" });
      else if (!isReady(q, draft)) refused.push({ question: qid, why: "empty" });
      else {
        const note = draft!.note?.trim();
        if (draft!.discuss) {
          if ((q.talk?.length ?? 0) >= ROUND_LIMITS.talk) throw new RoundError("full", "This question has as many messages as it can hold. Decide it, or leave it out.");
          q.talk = [...(q.talk ?? []), { by: "me", text: note ?? "", at }];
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
    if (refused.length) throw new RoundError("refused", "Something changed since you looked, so nothing was sent.", refused);
    return drafts;
  });
  recordActivity(stateDir, { kind: "round.sent", ref: id, title: round.title, detail: `${asked.length}`, href: addressOf(id) });
  // The answers are on disk. What stays here of the drafts is passed over by its key, so a failure loses nothing.
  try {
    withStoreWrite(stateDir, "decision", () => {
      const now = readDrafts(stateDir, id), left = Object.fromEntries(Object.entries(now).filter(([qid, d]) => !(Object.hasOwn(looked, qid) && result[qid]?.key === d.key)));
      writeDrafts(stateDir, id, left);
    });
  } catch { /* said above */ }
  return round;
}
