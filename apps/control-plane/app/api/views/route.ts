import { NextResponse } from "next/server";

import { loadViewsConfig } from "@/lib/scan";

export async function GET(_req: Request) {
  return NextResponse.json(loadViewsConfig());
}
