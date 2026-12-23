import { NextResponse } from "next/server";
import { loadCounts } from "@/lib/data/counts";
import { makeLogger } from "@/lib/logger";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("counts");

// GET /api/counts: the shared counter (@dodd/tasks/counts, "Shared counts" in docs/tasks-and-mcp.md). Read only.
// A source that can't be read is named in `unread` and its numbers are null or "at least".
export async function GET() {
  try {
    return NextResponse.json(await loadCounts(), { headers });
  } catch (err) {
    log.error("the counts can't be worked out", { error: (err as Error).message });
    return NextResponse.json({ error: "The numbers can't be worked out; see the dashboard log." }, { status: 500, headers });
  }
}
