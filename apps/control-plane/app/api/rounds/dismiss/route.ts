import { DismissBody, dismiss, roundRefusal } from "@/lib/data/rounds";
import { ownersClick } from "@/lib/review-click";

export const dynamic = "force-dynamic";

// POST /api/rounds/dismiss { id, confirmed: true }: closes the questions without an answer. What was sent stays.
// Only a press on the dashboard's own page (403 browser-only). A refusal says why, with the round as it is now.
export const POST = ownersClick("Dismissing a round", DismissBody, dismiss, (e, { id }) => roundRefusal(id, e));
