import { lessonDecided, recordingDecision } from "@/lib/review-record";
import { NextResponse } from "next/server";
import { ActivationError, ID_RE, applyEscalation, approveLesson, currentLesson, escalatedRecord, lessonDigests, loadLessons, recordDigest, verifyLesson } from "@dodd/lessons";
import { WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { lessonRefusal } from "@/lib/review-refusal";

export const dynamic = "force-dynamic";

// POST /api/lessons/<id>
//   { action: "verify" }   sets last_verified to today (never approves anything)
//   { action: "escalate", rung: 4 | 5 }
//            4: always: true (in the session-start set); 5: guard: ask (matching tool calls
//            need the user's confirmation). Other rungs need new triggers: edit the file.
//            409 while the lesson has a change waiting for approval. Sent by the dashboard
//            page (same-origin browser request) it is approved at once; otherwise it waits.
//   { action: "approve", expectedCurrentDigest, expectedApprovedDigest, confirmed: true }
//            approves the lesson's current activation fields (or its removal). Only a
//            same-origin browser request from the dashboard page (403 otherwise). A stale
//            digest is 409 with no write; a repeat returns alreadyApproved.
// See docs/lessons.md, "Approving lesson changes".
const STATUS: Record<string, number> = { "bad-id": 400, invalid: 400, "too-large": 400, "not-found": 404, stale: 409, corrupt: 409, "no-baseline": 409 };
const headers = { "Cache-Control": "no-store" };
const digestOrNull = (v: unknown) => v === null || (typeof v === "string" && /^[0-9a-f]{64}$/.test(v));

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return recordingDecision(decide, lessonDecided)(req, { params });
}

async function decide(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID_RE.test(id)) return NextResponse.json({ error: "bad lesson id" }, { status: 400, headers });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers });
  }
  try {
    if (body.action === "verify") return NextResponse.json(verifyLesson(WORKSPACE_ROOT, id), { headers });
    if (body.action === "approve") {
      if (!sameOriginBrowserRequest(req)) return NextResponse.json({ error: "Approving a lesson change needs a click on the dashboard's Lessons page (Pending).", code: "browser-only" }, { status: 403, headers });
      if (body.confirmed !== true) return NextResponse.json({ error: "Confirm that you reviewed the change.", code: "unconfirmed" }, { status: 400, headers });
      if (!digestOrNull(body.expectedCurrentDigest) || !digestOrNull(body.expectedApprovedDigest)) return NextResponse.json({ error: "expectedCurrentDigest and expectedApprovedDigest are required (a digest or null)", code: "bad-request" }, { status: 400, headers });
      const expectedApprovedDigest = body.expectedApprovedDigest as string | null;
      try {
        return NextResponse.json(approveLesson(WORKSPACE_ROOT, id, { expectedCurrentDigest: body.expectedCurrentDigest as string | null, expectedApprovedDigest }), { headers });
      } catch (err) {
        if (!(err instanceof ActivationError) || err.code !== "stale") throw err;
        return NextResponse.json({ error: err.message, code: err.code, ...lessonRefusal(WORKSPACE_ROOT, id, expectedApprovedDigest) }, { status: 409, headers });
      }
    }
    if (body.action === "escalate") {
      const before = loadLessons(WORKSPACE_ROOT, { useCache: false });
      if (before.pending.some((p) => p.id === id)) return NextResponse.json({ error: `Lesson ${id} has a change waiting for approval: approve or undo it before escalating.`, code: "pending" }, { status: 409, headers });
      const was = lessonDigests(WORKSPACE_ROOT, id);
      const seen = currentLesson(WORKSPACE_ROOT, id);
      // What the person saw: the lesson as served (not pending, so current equals approved).
      const r = applyEscalation(WORKSPACE_ROOT, id, Number(body.rung), was.status === "ok" ? { expectedDigest: was.approvedDigest ?? undefined } : {});
      if (was.status !== "ok" || !sameOriginBrowserRequest(req)) return NextResponse.json({ ...r, approved: false, pending: was.status === "ok" }, { headers });
      // Approve only the person's change: the escalated version of what they saw, never a concurrent edit.
      const intended = seen.record ? recordDigest(escalatedRecord(seen.record, Number(body.rung))) : null;
      if (r.digest !== intended) return NextResponse.json({ ...r, approved: false, pending: true, approvalError: "The lesson changed while it was escalated; review it on the Pending tab." }, { headers });
      try {
        approveLesson(WORKSPACE_ROOT, id, { expectedCurrentDigest: r.digest, expectedApprovedDigest: was.approvedDigest });
        return NextResponse.json({ ...r, approved: true, pending: false }, { headers });
      } catch (err) {
        return NextResponse.json({ ...r, approved: false, pending: true, approvalError: (err as Error).message }, { headers });
      }
    }
    return NextResponse.json({ error: "action must be verify, escalate or approve" }, { status: 400, headers });
  } catch (err) {
    if (err instanceof ActivationError) return NextResponse.json({ error: err.message, code: err.code }, { status: STATUS[err.code] ?? 500, headers });
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: /^no lesson|only rungs|needs/.test(msg) ? 400 : 500, headers });
  }
}
