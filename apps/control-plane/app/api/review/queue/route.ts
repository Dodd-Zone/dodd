import { NextResponse } from "next/server";
import { loadReviewQueue } from "@/lib/data/review-queue";
import { makeLogger } from "@/lib/logger";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("review");

// GET /api/review/queue: everything that waits for the owner in one list, each item with the calls that decide it
// (lib/review-queue.ts). Read only. A store that can't be read is named in `unread`.
export async function GET() {
  try {
    return NextResponse.json(await loadReviewQueue(), { headers });
  } catch (err) {
    log.error("the review queue can't be read", { error: (err as Error).message });
    return NextResponse.json({ error: "The list of what waits for you can't be read; see the dashboard log." }, { status: 500, headers });
  }
}
