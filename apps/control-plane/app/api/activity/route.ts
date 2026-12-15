// GET /api/activity — what happened, newest first: ?days=7 &kinds=task.,inbox. &limit=200
// The activity log (.dodd/activity/) merged with scheduled job runs from run-state.

import { NextResponse } from "next/server";
import { activityFeed } from "@/lib/data/activity";

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const days = Math.min(90, Math.max(1, Number(sp.get("days")) || 7));
  const kinds = (sp.get("kinds") ?? "").split(",").map((k) => k.trim()).filter(Boolean);
  const limit = Math.min(1000, Math.max(1, Number(sp.get("limit")) || 200));
  return NextResponse.json({ events: activityFeed({ days, kinds, limit }) });
}
