import { NextRequest, NextResponse } from "next/server";
import { loadRoadmap, loadRoadmaps } from "@/lib/data/roadmaps";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("slug");
  if (slug) {
    const roadmap = loadRoadmap(slug);
    if (!roadmap) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json({ roadmap });
  }
  return NextResponse.json({ roadmaps: loadRoadmaps() });
}
