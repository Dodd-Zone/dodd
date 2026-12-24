// GET /api/names?q=<text>&limit=<per group, 1-20, default 6>&kind=<kind> — the search's one index over the names of
// tasks, projects, missions, roadmaps, waiting reviews, Library items, lessons, jobs and sessions, grouped by kind.
// The answer is NameSearch in lib/names.ts. Read only. What was searched for is private text: it goes into no log.

import { NextResponse } from "next/server";
import { loadNames } from "@/lib/data/names";
import { makeLogger } from "@/lib/logger";
import { parseNameQuery } from "@/lib/names";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("names");

export async function GET(req: Request) {
  const query = parseNameQuery(new URL(req.url).searchParams);
  if (typeof query === "string") return NextResponse.json({ error: query }, { status: 400, headers });
  try {
    return NextResponse.json(await loadNames(query), { headers });
  } catch (err) {
    log.error("the names can't be searched", { error: (err as Error).name });
    return NextResponse.json({ error: "The search isn't available; see the dashboard log." }, { status: 500, headers });
  }
}
