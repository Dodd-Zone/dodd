import { NextResponse } from "next/server";
import { loadUpdateHistory } from "@/lib/data/update-history";
import { makeLogger } from "@/lib/logger";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("install");

// GET /api/install/history?limit=<1-100, default 20>: past updates, newest first (lib/data/update-history.ts).
// Read only. A source that can't be read is named in `unread`.
export async function GET(req: Request) {
  const asked = new URL(req.url).searchParams.get("limit");
  const limit = asked === null ? 20 : /^\d{1,3}$/.test(asked) ? Number(asked) : 0;
  if (limit < 1 || limit > 100) return NextResponse.json({ error: "limit is a whole number from 1 to 100." }, { status: 400, headers });
  try {
    return NextResponse.json(loadUpdateHistory(limit), { headers });
  } catch (err) {
    log.error("the update history can't be read", { error: (err as Error).message });
    return NextResponse.json({ error: "The update history can't be read; see the dashboard log." }, { status: 500, headers });
  }
}
