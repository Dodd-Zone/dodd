import { NextResponse } from "next/server";

import { searchItems } from "@/lib/scan";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q");
  const limit = searchParams.get("limit");
  if (!q || !String(q).trim()) {
    return NextResponse.json({ query: "", results: [], counts: { total: 0 } });
  }
  const max = Math.max(1, Math.min(200, Number(limit) || 50));
  const results = searchItems(q).slice(0, max);
  return NextResponse.json({ query: q, counts: { total: results.length }, results });
}
