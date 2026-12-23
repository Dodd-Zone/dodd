// POST /api/bulk-read: mark many reports read. { ids } marks exactly those, as the Library names them (ops-runs/<job>/…); { upToDate, job? }
// every unread one up to that day. A report that can't be written is in `failed`, and the others are marked.

import { NextResponse } from "next/server";

import { reportsList } from "@/lib/scan";
import { safeResolve } from "@/lib/fs-utils";
import { writeReviewed } from "@/lib/capture";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("reports");

export async function POST(req: Request): Promise<NextResponse> {
  let body: { upToDate?: string; job?: string; ids?: unknown } = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const { upToDate, job } = body;
  const ids = Array.isArray(body.ids) ? new Set(body.ids.map((id) => String(id).replace(/^ops-runs\//, ""))) : null;
  if (!ids && !upToDate) {
    return NextResponse.json({ error: "missing ids, or upToDate (YYYY-MM-DD)" }, { status: 400 });
  }
  let n = 0;
  const failed: string[] = [];
  for (const r of reportsList()) {
    if (r.reviewed) continue;
    if (ids ? !ids.has(r.id) : r.date > upToDate!) continue;
    if (!ids && job && r.job !== job) continue;
    const filePath = safeResolve(r.id);
    if (!filePath) continue;
    try {
      writeReviewed(filePath, true);
      n += 1;
    } catch (err) {
      failed.push(r.id);
      log.error("bulk-read: a report could not be written", { id: r.id, error: (err as Error).message });
    }
  }
  log.info(`bulk-read`, { marked: n, upToDate, job: job || null, ids: ids?.size });
  return NextResponse.json({ marked: n, failed });
}
