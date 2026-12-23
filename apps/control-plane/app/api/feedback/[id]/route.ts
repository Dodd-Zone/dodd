// GET  /api/feedback/:id — the report
// POST /api/feedback/:id { action: "keep" | "reject", expected } — the dashboard's own page only.
// `expected` is the `digest` the report was shown with: 409 with `reason` (changed, or decided with
// `at`) when it isn't as shown, and nothing is done. Reject deletes an agent's report for good, and a
// report that can't be read (its digest is in the list's `unread`). What the feed and the log say of a
// decision holds no text of the report, and of a rejected one not even its id.

import { NextResponse } from "next/server";
import { recordActivity } from "@dodd/tasks";
import { decideFeedback, getFeedback } from "@dodd/tasks/feedback";
import { STATE_ROOT } from "@/lib/config";
import { feedbackRefusal, notFromThePage, shownReport } from "@/lib/feedback";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("feedback");

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const report = getFeedback(STATE_ROOT, id);
    return report
      ? NextResponse.json(shownReport(report), { headers: { "Cache-Control": "no-store" } })
      : NextResponse.json({ error: "There is no such report." }, { status: 404 });
  } catch (e) {
    return feedbackRefusal(e);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = notFromThePage(req);
  if (refused) return refused;
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { action?: unknown; expected?: unknown } | null;
  const action = body?.action, expected = body?.expected;
  if ((action !== "keep" && action !== "reject") || typeof expected !== "string") {
    return NextResponse.json({ error: "action is keep or reject, and expected is the digest the report was shown with" }, { status: 400 });
  }
  try {
    const kept = decideFeedback(STATE_ROOT, id, action, expected);
    if (kept && kept !== "unread") {
      log.info("a report was kept", { id });
      recordActivity(STATE_ROOT, { kind: "feedback.kept", ref: id, title: "Feedback report kept" });
      return NextResponse.json(shownReport(kept));
    }
    log.info("a report was rejected");
    recordActivity(STATE_ROOT, { kind: "feedback.rejected", title: "Feedback report rejected" });
    return NextResponse.json({ id, deleted: true, ...(kept === "unread" ? { note: "Its text couldn't be shown." } : {}) });
  } catch (e) {
    return feedbackRefusal(e);
  }
}
