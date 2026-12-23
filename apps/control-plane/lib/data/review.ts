import "server-only";

// The Review destination's reads for the dashboard: lib/review-reader.ts bound to this workspace.
// Only Review's History page reads it (app/review/page.tsx); what waits is lib/data/review-queue.ts.
//
// Inbound decision requests are added on top of that read, not inside its cache: a provider's
// rows change on their own schedule, not with the files the cache watches. The page asks the
// feed (the same read the Inbound page does) within a deadline.

import { WORKSPACE_ROOT } from "@/lib/config";
import { createReviewReader } from "@/lib/review-reader";
import { withInboundDecisions, type ReviewIndex } from "@/lib/review-index";
import { withDeadline } from "@/lib/deadline";
import { buildInboundFeed, inboundCachedDecisions, inboundDecisionsFromFeed } from "@/lib/data/inbound";

const reader = createReviewReader({ workspaceRoot: WORKSPACE_ROOT });

/** How long Review waits for the Inbound feed. A provider that hangs cannot hold the page longer than this. */
const INBOUND_WAIT_MS = 8_000;

/** The Review page's lists, always read fresh, with the decision requests Inbound providers mark. An Inbound
 *  failure or timeout never hides the rest: the page shows what the caches know and names the problem under
 *  "could not be read in full". */
export async function getReviewIndex(): Promise<ReviewIndex> {
  const base = reader.get(true);
  try {
    const { items, unchecked } = inboundDecisionsFromFeed(await withDeadline("Inbound feed", buildInboundFeed(), INBOUND_WAIT_MS));
    return withInboundDecisions(base, items, unchecked);
  } catch (err) {
    let known: ReturnType<typeof inboundCachedDecisions> = { items: [], unchecked: [] };
    try {
      known = inboundCachedDecisions();
    } catch {
      /* nothing cached to show */
    }
    return withInboundDecisions(base, known.items, [`Inbound: ${err instanceof Error ? err.message : String(err)}`, ...known.unchecked]);
  }
}
