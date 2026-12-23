import { NextResponse } from "next/server";

import { searchItems } from "@/lib/scan";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q");
  const limit = searchParams.get("limit");
  if (!q || !String(q).trim()) {
    return NextResponse.json({ query: "", results: [], counts: { total: 0 } });
  }
  // Only which documents, but all of them: the Library filters the rows it has.
  if (searchParams.get("only") === "ids") return NextResponse.json({ query: q, ids: searchItems(q).map(({ item }) => item.id) });
  const max = Math.max(1, Math.min(200, Number(limit) || 50));
  const results = searchItems(q).slice(0, max);
  return NextResponse.json({ query: q, counts: { total: results.length }, results });
}
