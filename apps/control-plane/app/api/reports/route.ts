// GET /api/reports — list reports with filter/job/q query params.
// Mirrors src/routes/reports.js router.get('/api/reports').

import { NextResponse } from "next/server";

import { reportsList } from "@/lib/scan";

export async function GET(req: Request): Promise<NextResponse> {
  let reports = reportsList();
  const params = new URL(req.url).searchParams;
  const filter = params.get("filter");
  const job = params.get("job");
  const q = params.get("q");

  if (filter === "unread") reports = reports.filter((r) => !r.reviewed);
  if (filter === "read") reports = reports.filter((r) => r.reviewed);
  if (job) reports = reports.filter((r) => r.job === job);
  if (q) {
    const needle = String(q).toLowerCase();
    reports = reports.filter(
      (r) =>
        (r.title || "").toLowerCase().includes(needle) ||
        (r.summary || "").toLowerCase().includes(needle) ||
        r.id.toLowerCase().includes(needle)
    );
  }

  return NextResponse.json({
    counts: {
      total: reports.length,
      unread: reports.filter((r) => !r.reviewed).length,
    },
    reports,
  });
}
