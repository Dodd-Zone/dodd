// POST /api/reports/read — mark a single report reviewed/unreviewed.
// Mirrors src/routes/reports.js router.post('/api/reports/read').

import fs from "node:fs";
import { NextResponse } from "next/server";

import { safeResolve } from "@/lib/fs-utils";
import { writeReviewed } from "@/lib/capture";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("reports");

export async function POST(req: Request): Promise<NextResponse> {
  let body: { id?: string; reviewed?: unknown } = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const { id, reviewed } = body;
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
  const filePath = safeResolve(id);
  if (!filePath) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!fs.existsSync(filePath)) return NextResponse.json({ error: "not found" }, { status: 404 });
  writeReviewed(filePath, reviewed);
  log.info(`report marked ${reviewed === false ? "unread" : "read"}`, { id });
  return NextResponse.json({ ok: true, id, reviewed: reviewed !== false });
}
