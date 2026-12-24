import { NextResponse } from "next/server";
import { loadOutsideSchedules } from "@/lib/data/outside-schedules";

// GET /api/jobs/outside -> OutsideSchedules: what the agent tools run on their own schedule. Read-only.
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await loadOutsideSchedules());
}
