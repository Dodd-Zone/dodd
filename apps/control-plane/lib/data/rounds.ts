import "server-only";

// One round of questions as its page needs it, and what the owner does on that page (packages/tasks/src/round-owner.ts).
// The routes in app/api/rounds check first that the request is a press on that page.

import { NextResponse } from "next/server";
import { withdrawFromRound, getRound, RoundError } from "@dodd/tasks/rounds";
import { draftOf, type Round, type RoundDrafts } from "@dodd/tasks/round-model";
import { lookDigest, readDrafts, saveDraft, sendAnswers, takeRecommendations, undoRecommendations } from "@dodd/tasks/round-owner";
import { z } from "zod";
import { STATE_ROOT } from "@/lib/config";

export interface RoundState {
  round: Round;
  drafts: RoundDrafts;
  /** For each question the digest of all that the look before sending shows of it. */
  looks: Record<string, string>;
  /** When the reading began: of two, the later one is the newer state. */
  stamp: string;
}

/** Throws a RoundError that names the file which can't be read. */
export function roundState(id: string): RoundState {
  const stamp = new Date().toISOString(), round = getRound(STATE_ROOT, id), drafts = readDrafts(STATE_ROOT, id);
  return { round, drafts, looks: Object.fromEntries(round.questions.map((q) => [q.id, lookDigest(q, draftOf(q, drafts))])), stamp };
}

const Id = z.string().max(40), Question = z.string().max(3), Digest = z.string().regex(/^[0-9a-f]{64}$/);
const Confirmed = z.literal(true, { error: "This needs a yes from the page." });
/** The store checks the lengths and the choices, and says what is wrong. */
const Input = z.strictObject({ choices: z.array(z.string()).max(20).optional(), text: z.string().max(20_000).optional(), note: z.string().max(20_000).optional(), discuss: z.boolean().optional() });

export const DraftBody = z.strictObject({ id: Id, question: Question, expected: z.string().max(60).nullable(), input: Input });
export const RoundBody = z.strictObject({ id: Id });
export const SendBody = z.strictObject({ id: Id, looked: z.record(Question, Digest), confirmed: Confirmed });
export const DismissBody = z.strictObject({ id: Id, confirmed: Confirmed });

/** Each does one thing and answers with the round as it is then. */
export const keepDraft = ({ id, question, expected, input }: z.infer<typeof DraftBody>) => (saveDraft(STATE_ROOT, id, question, expected, input), roundState(id));
export const takeAll = ({ id }: z.infer<typeof RoundBody>) => (takeRecommendations(STATE_ROOT, id), roundState(id));
export const undoTaken = ({ id }: z.infer<typeof RoundBody>) => (undoRecommendations(STATE_ROOT, id), roundState(id));
export const send = ({ id, looked }: z.infer<typeof SendBody>) => (sendAnswers(STATE_ROOT, id, looked), roundState(id));
export const dismiss = ({ id }: z.infer<typeof DismissBody>) => (withdrawFromRound(STATE_ROOT, id, { reason: "Dismissed in Review", by: "me" }), roundState(id));

const STATUS: Record<RoundError["code"], number> = { missing: 404, unreadable: 500, damaged: 500, newer: 500, invalid: 400, closed: 409, full: 409, refused: 409 };
/** A refusal of the store in its own words, with the round as it is now, so that the page shows what is there. */
export function roundRefusal(id: string, e: unknown): NextResponse | null {
  if (!(e instanceof RoundError)) return null;
  let state: RoundState | undefined;
  try {
    state = roundState(id);
  } catch { /* the reason says it */ }
  return NextResponse.json({ error: e.message, code: e.code, refused: e.refused, state }, { status: STATUS[e.code], headers: { "Cache-Control": "no-store" } });
}
