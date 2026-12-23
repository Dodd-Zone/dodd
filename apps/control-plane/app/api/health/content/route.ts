import { NextResponse } from "next/server";
import { loadHealth } from "@/lib/data/health";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await loadHealth(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The health checks can't be run." }, { status: 500 });
  }
}
