import { NextResponse } from "next/server";

import { tagCounts } from "@/lib/scan";

export async function GET(_req: Request) {
  return NextResponse.json(tagCounts());
}
