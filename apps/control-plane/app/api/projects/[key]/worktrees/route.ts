// GET /api/projects/<KEY>/worktrees?limit=<1-100, default 5>: the project's worktrees, as an installed pack's scan
// has them (lib/project-worktrees.ts, ProjectWorktrees). A read: it starts nothing and runs no git. 400 for a bad
// key or limit, 404 for an unknown project (only asked when a pack gives worktrees).

import { NextResponse } from "next/server";
import { PROJECT_KEY } from "@dodd/core-lib/project-identity";
import { loadProjectWorktrees } from "@/lib/data/project-worktrees";
import { makeLogger } from "@/lib/logger";

export const dynamic = "force-dynamic";
const log = makeLogger("project-worktrees");

export async function GET(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!PROJECT_KEY.test(key)) return NextResponse.json({ error: "bad project key" }, { status: 400 });
  const asked = new URL(req.url).searchParams.get("limit") ?? "5";
  const limit = /^\d{1,3}$/.test(asked) ? Number(asked) : 0;
  if (limit < 1 || limit > 100) return NextResponse.json({ error: "limit must be a number from 1 to 100" }, { status: 400 });
  try {
    const answer = loadProjectWorktrees(key, limit);
    return answer ? NextResponse.json(answer) : NextResponse.json({ error: `no project ${key}` }, { status: 404 });
  } catch (error) {
    log.error("could not list the worktrees", { key, error: (error as Error).message });
    return NextResponse.json({ error: "could not list the worktrees" }, { status: 500 });
  }
}
