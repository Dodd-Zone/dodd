import { RoundBody, takeAll, roundRefusal } from "@/lib/data/rounds";
import { ownersClick } from "@/lib/review-click";

export const dynamic = "force-dynamic";

// POST /api/rounds/take { id }: fills the open questions that have a recommendation. Nothing is sent.
// Only a press on the dashboard's own page (403 browser-only). A refusal says why, with the round as it is now.
export const POST = ownersClick("Taking the recommendations", RoundBody, takeAll, (e, { id }) => roundRefusal(id, e));
