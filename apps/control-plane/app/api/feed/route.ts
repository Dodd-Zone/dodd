import { NextResponse } from "next/server";
import { parseFeedQuery } from "@dodd/tasks";
import { loadFeed } from "@/lib/data/feed";
import { makeLogger } from "@/lib/logger";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("feed");

// GET /api/feed?type=&project=&who=&since=&q=&before=&limit=: what changed, newest first, and who did it
// (lib/data/feed.ts). Read only. A store that can't be read is named in `unread`.
export async function GET(req: Request) {
  const parsed = parseFeedQuery(new URL(req.url).searchParams);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400, headers });
  try {
    return NextResponse.json(await loadFeed(parsed.query), { headers });
  } catch (err) {
    log.error("the feed can't be read", { error: (err as Error).message });
    return NextResponse.json({ error: "The feed can't be read; see the dashboard log." }, { status: 500, headers });
  }
}
