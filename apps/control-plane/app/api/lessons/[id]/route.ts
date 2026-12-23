import { lessonDecided, recordingDecision } from "@/lib/review-record";
import path from "node:path";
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
/** What went wrong and what to do, without the path of this computer that the messages of the file system and of @dodd/lessons carry. */
function plain(err: unknown, id: string): string {
  if (err instanceof ActivationError) return err.message;
  const { code, message, path: at = "" } = err as NodeJS.ErrnoException;
  if (/^(no lesson "|only rungs|a guard needs)/.test(message)) return message;
  const file = `content/vault/lessons/${id}/README.md`;
  if (code && /^E[A-Z]+$/.test(code)) {
    const store = ["queue.json", "activations.json"].find((name) => path.basename(at).startsWith(name));
    return `The file ${store ? `.dodd/lessons/${store}` : file} can't be read or written: the system says ${code}. Check it, then try again.`;
  }
  if (/frontmatter/.test(message)) return `${file} has no frontmatter, or it does not parse. Correct the file, then try again.`;
  if (/^Queue is locked/.test(message)) return "Another change is being written, or one was interrupted. Try again in a moment.";
  if (/queue/i.test(message)) return "The file .dodd/lessons/queue.json is damaged, so this did not finish. Correct the file, then reload the page.";
  return "This did not work. Reload the page to see how the lesson stands now, then try again.";
}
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
      if (r.digest !== intended) return NextResponse.json({ ...r, approved: false, pending: true, approvalError: "The lesson changed while it was escalated; review it in Review." }, { headers });
      try {
        approveLesson(WORKSPACE_ROOT, id, { expectedCurrentDigest: r.digest, expectedApprovedDigest: was.approvedDigest });
        return NextResponse.json({ ...r, approved: true, pending: false }, { headers });
      } catch (err) {
        return NextResponse.json({ ...r, approved: false, pending: true, approvalError: plain(err, id) }, { headers });
      }
    }
    return NextResponse.json({ error: "action must be verify, escalate or approve" }, { status: 400, headers });
  } catch (err) {
    if (err instanceof ActivationError) return NextResponse.json({ error: err.message, code: err.code }, { status: STATUS[err.code] ?? 500, headers });
    return NextResponse.json({ error: plain(err, id) }, { status: /^(no lesson|only rungs|a guard needs)/.test((err as Error).message) ? 400 : 500, headers });
  }
}
