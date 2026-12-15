// POST /api/bulk-read — mark many reports reviewed up to a date (optionally by job).
// Mirrors src/routes/reports.js router.post('/api/bulk-read').

import { NextResponse } from "next/server";

import { reportsList } from "@/lib/scan";
import { safeResolve } from "@/lib/fs-utils";
import { writeReviewed } from "@/lib/capture";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("reports");

export async function POST(req: Request): Promise<NextResponse> {
  let body: { upToDate?: string; job?: string } = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const { upToDate, job } = body;
  if (!upToDate) {
    return NextResponse.json({ error: "missing upToDate (YYYY-MM-DD)" }, { status: 400 });
  }
  let n = 0;
  for (const r of reportsList()) {
    if (r.reviewed) continue;
    if (r.date > upToDate) continue;
    if (job && r.job !== job) continue;
    const filePath = safeResolve(r.id);
    if (!filePath) continue;
    writeReviewed(filePath, true);
    n += 1;
  }
  log.info(`bulk-read`, { marked: n, upToDate, job: job || null });
  return NextResponse.json({ marked: n });
}
