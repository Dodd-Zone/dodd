import { SendBody, send, roundRefusal } from "@/lib/data/rounds";
import { ownersClick } from "@/lib/review-click";

export const dynamic = "force-dynamic";

// POST /api/rounds/send { id, looked, confirmed: true }: sends what the look showed. `looked`: the digest of each question, as it was shown.
// Only a press on the dashboard's own page (403 browser-only). A refusal says why, with the round as it is now.
export const POST = ownersClick("Sending answers", SendBody, send, (e, { id }) => roundRefusal(id, e));
