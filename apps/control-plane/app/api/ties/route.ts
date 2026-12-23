import { NextResponse } from "next/server";
import { loadTies } from "@/lib/data/ties";
import { makeLogger } from "@/lib/logger";
import { filterTies } from "@/lib/ties";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("ties");
const FILTERS = ["project", "mission", "roadmap"] as const;

// GET /api/ties?project=<key> | ?mission=<slug> | ?roadmap=<slug> | (none: everything): what waits for the owner and
// which agents work, per project, mission and roadmap step (lib/ties.ts). Changes no file of yours. A source that
// can't be read is named in `unread`.
export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const given = FILTERS.filter((name) => query.has(name));
  if (given.length > 1) return NextResponse.json({ error: "Ask for one of project, mission or roadmap." }, { status: 400, headers });
  try {
    return NextResponse.json(filterTies(await loadTies(), Object.fromEntries(given.map((name) => [name, query.get(name)!]))), { headers });
  } catch (err) {
    log.error("the ties can't be worked out", { error: (err as Error).message });
    return NextResponse.json({ error: "What waits and who works can't be read; see the dashboard log." }, { status: 500, headers });
  }
}
