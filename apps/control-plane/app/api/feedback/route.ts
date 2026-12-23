// GET  /api/feedback?kind=&who=&status=&q= — { reports, total, all, unread }, newest first
// POST /api/feedback { kind, happened, expected?, page?, record?, details?, image?: { data } } — the
// dashboard's own page only; 201 with the report. It is kept in the workspace; nothing is sent
// (docs/dashboard.md, "Feedback").

import { NextResponse } from "next/server";
import { addFeedback, filterFeedback, parseFeedbackQuery, parseNewFeedback, readFeedback } from "@dodd/tasks/feedback";
import { STATE_ROOT } from "@/lib/config";
import { feedbackPicture, feedbackRefusal, notFromThePage, shownReport } from "@/lib/feedback";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("feedback");
/** The largest picture as base64 and the longest texts. The request guard cuts a body off at 10 MB. */
const BODY_MAX = 8 * 1024 * 1024;

export async function GET(req: Request) {
  const parsed = parseFeedbackQuery(new URL(req.url).searchParams);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { reports, unread } = readFeedback(STATE_ROOT);
  const found = filterFeedback(reports, parsed.query);
  return NextResponse.json({ reports: found.map(shownReport), total: found.length, all: reports.length, unread }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const refused = notFromThePage(req);
  if (refused) return refused;
  if (Number(req.headers.get("content-length")) > BODY_MAX) {
    return NextResponse.json({ error: "The report is too large. A picture may be at most 5 MB." }, { status: 413 });
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  try {
    const report = addFeedback(STATE_ROOT, parseNewFeedback(body), { who: "me", label: null, session: null }, feedbackPicture(body.image));
    log.info("kept", { id: report.id, kind: report.kind });
    return NextResponse.json(shownReport(report), { status: 201 });
  } catch (e) {
    return feedbackRefusal(e);
  }
}
