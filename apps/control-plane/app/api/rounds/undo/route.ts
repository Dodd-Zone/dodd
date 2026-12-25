import { RoundBody, undoTaken, roundRefusal } from "@/lib/data/rounds";
import { ownersClick } from "@/lib/review-click";

export const dynamic = "force-dynamic";

// POST /api/rounds/undo { id }: takes back what /take filled, as far as it is still that.
// Only a press on the dashboard's own page (403 browser-only). A refusal says why, with the round as it is now.
export const POST = ownersClick("Taking back the recommendations", RoundBody, undoTaken, (e, { id }) => roundRefusal(id, e));
