// GET /api/sessions/list — one list over the sessions of Claude Code, Codex, T3
// and the jobs, newest first, with their subagents below them.
//   ?q= &where=claude-code,codex,t3,job &project=META,none &status=active|past
//   &by=me|agents|all (me) &before=<cursor> &limit=50 (at most 100)
// The answer is SessionList in lib/session-list.ts. What was searched for is
// private text, and so is a path: neither goes into the log or an error.

import { NextResponse } from "next/server";
import { loadSessionList } from "@/lib/data/session-list";
import { makeLogger } from "@/lib/logger";
import { parseSessionListQuery } from "@/lib/session-list";

const log = makeLogger("sessions");

export async function GET(req: Request) {
  const query = parseSessionListQuery(new URL(req.url).searchParams);
  if (typeof query === "string") return NextResponse.json({ error: query }, { status: 400 });
  const t0 = Date.now();
  try {
    const list = await loadSessionList(query);
    log.debug("list over all agents", { search: !!query.q, rows: list.rows.length, total: list.total, ms: Date.now() - t0 });
    return NextResponse.json(list);
  } catch (err) {
    log.warn("the list over all agents failed", { error: (err as Error).name });
    return NextResponse.json({ error: "The sessions can't be read." }, { status: 500 });
  }
}
