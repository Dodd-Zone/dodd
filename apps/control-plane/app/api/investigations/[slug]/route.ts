import { NextResponse } from "next/server";
import { oneInvestigation } from "@/lib/investigations";

// GET /api/investigations/[slug] -> InvestigationDetail (row + triage + rendered
// HTML body + extras). 404 for an unknown slug.
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const detail = oneInvestigation(slug);
  if (!detail) return NextResponse.json({ error: `unknown investigation: ${slug}` }, { status: 404 });
  return NextResponse.json(detail);
}
