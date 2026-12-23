import { NextResponse } from "next/server";
import { loadReviewHistory } from "@/lib/data/review-history";
import { makeLogger } from "@/lib/logger";
import { parseReviewHistoryQuery } from "@/lib/review-history";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("review");

// GET /api/review/history?kind=&project=&q=&before=&limit=: everything decided in Review, newest first
// (lib/review-history.ts). Read only. A store that can't be read is named in `unread`.
export async function GET(req: Request) {
  const parsed = parseReviewHistoryQuery(new URL(req.url).searchParams);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400, headers });
  try {
    return NextResponse.json(await loadReviewHistory(parsed.query), { headers });
  } catch (err) {
    log.error("the review history can't be read", { error: (err as Error).message });
    return NextResponse.json({ error: "The history of what was decided can't be read; see the dashboard log." }, { status: 500, headers });
  }
}
