import { DraftBody, keepDraft, roundRefusal } from "@/lib/data/rounds";
import { ownersClick } from "@/lib/review-click";

export const dynamic = "force-dynamic";

// POST /api/rounds/draft { id, question, expected, input }: keeps what is typed for one question. Nothing is sent. `expected`: the key of what it was typed over.
// Only a press on the dashboard's own page (403 browser-only). A refusal says why, with the round as it is now.
export const POST = ownersClick("Answering", DraftBody, keepDraft, (e, { id }) => roundRefusal(id, e));
