import { ownersClick } from "@/lib/review-click";
import { RejectSeveral, rejectSeveral } from "@/lib/review-decisions";
import { recordingDecision, severalRejected } from "@/lib/review-record";

export const dynamic = "force-dynamic";

// POST /api/review/reject-several { items: { id, expected }[], reason }: 1 to 50 lesson candidates and ideas, each
// rejected on its own with the reason, as it was shown -> { done: id[], refused: { id, reason, message }[],
// outcomeFailed: id[] }, the last the ones of `done` whose tracked outcome couldn't be written.
// Only a click on the dashboard's own page (403 browser-only); 400 with a sentence for a body that isn't valid.
const decide = ownersClick("Rejecting several items", RejectSeveral, (body) => rejectSeveral(body));
export async function POST(request: Request) {
  return recordingDecision(decide, severalRejected)(request, undefined);
}
