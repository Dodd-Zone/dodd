import { NextResponse } from "next/server";
import { listInvestigations } from "@/lib/investigations";

// GET /api/investigations -> InvestigationRow[] (pinned-first, then most-recent).
// Each row carries its effective triage, read from the README frontmatter. The
// shell's status strip counts open+active ("incident") from the same data.
export async function GET() {
  return NextResponse.json(listInvestigations());
}
