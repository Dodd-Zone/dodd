import { ownersClick } from "@/lib/review-click";
import { AskForChanges, askForChanges } from "@/lib/review-decisions";

export const dynamic = "force-dynamic";

// POST /api/review/ask-for-changes { id: "<kind>:<id>", expected, note }: keeps the owner's note with a lesson
// candidate, an idea or a knowledge update that waits, for the next agent that reads it. It decides nothing
// -> { id, changesAsked: { note, at } }. Only a click on the dashboard's own page (403 browser-only); 409 with a
// `reason` when the item isn't as it was shown, 400 with a sentence for a body that isn't valid.
export const POST = ownersClick("Asking for changes", AskForChanges, askForChanges);
