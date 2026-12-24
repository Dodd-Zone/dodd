// POST /api/reports/read — mark a single report reviewed/unreviewed.
// Mirrors src/routes/reports.js router.post('/api/reports/read').

import fs from "node:fs";
import { NextResponse } from "next/server";

import { isMarkdownPath, realPathInside, safeResolve } from "@/lib/fs-utils";
import { writeReviewed } from "@/lib/capture";
import { OPS_RUNS_DIR } from "@/lib/config";
import { why } from "@/lib/data/read-error";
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
  // What may be marked is what may be rendered (api/reports/render), with the same answers.
  if (!isMarkdownPath(filePath)) return NextResponse.json({ error: "only .md files can be rendered" }, { status: 400 });
  if (!fs.existsSync(filePath)) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!realPathInside(filePath, [OPS_RUNS_DIR])) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    writeReviewed(filePath, reviewed);
  } catch (err) {
    log.error("report not marked", { id, error: (err as Error).message });
    return NextResponse.json({ error: `Its file can't be written: ${why(err)}` }, { status: 500 });
  }
  log.info(`report marked ${reviewed === false ? "unread" : "read"}`, { id });
  return NextResponse.json({ ok: true, id, reviewed: reviewed !== false });
}
