import { NextResponse } from "next/server";
import { loadReviewItem } from "@/lib/data/review-item";
import { makeLogger } from "@/lib/logger";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("review");

// GET /api/review/item?id=<kind>:<id>: one item of the Review list in full (ReviewItemView in lib/review-queue.ts). Read only.
// 200 while it waits and once it was decided; 404 for an id nobody knows; 503 when its store can't be read.
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!id || id.length > 500) return NextResponse.json({ error: "id is required: the id of an item of /api/review/queue" }, { status: 400, headers });
  try {
    const view = await loadReviewItem(id);
    return NextResponse.json(view, { status: view.status === "unknown" ? 404 : view.status === "unread" ? 503 : 200, headers });
  } catch (err) {
    log.error("the review item can't be read", { error: (err as Error).message });
    return NextResponse.json({ error: "This item can't be read; see the dashboard log." }, { status: 500, headers });
  }
}
