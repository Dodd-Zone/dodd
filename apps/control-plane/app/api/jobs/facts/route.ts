import { NextResponse } from "next/server";
import { loadJobFacts } from "@/lib/data/job-facts";

// GET /api/jobs/facts -> JobFacts: failing, on since, the last run's tokens and the runner of each job. Read-only.
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await loadJobFacts());
}
