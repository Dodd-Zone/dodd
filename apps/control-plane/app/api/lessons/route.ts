import { lessonSetDecided, recordingDecision } from "@/lib/review-record";
import { NextResponse } from "next/server";
import { ActivationError, approveCurrentLessons } from "@dodd/lessons";
import { getLessonsState } from "@/lib/data/lessons";
import { WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { maskSecrets } from "@/lib/mask-secrets.mjs";
import { CHANGED, setRefusal } from "@/lib/review-refusal";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

// GET /api/lessons: the lessons, the pending candidates, recently decided ones, the
// escalation report and 14-day fire counts (see docs/lessons.md).
export function GET() {
  try {
    return NextResponse.json(getLessonsState());
  } catch (err) {
    return NextResponse.json({ error: `lessons read failed: ${maskSecrets((err as Error).message)}` }, { status: 500 });
  }
}

// POST /api/lessons { action: "approve-current", expected: { <id>: <digest> }, confirmed: true }
//   The first approval on this machine, and the recovery after the approval state was
//   damaged or lost: approve exactly the set that Review showed, as committed at git
//   HEAD (the current files in a workspace without git); uncommitted lessons stay
//   pending. Only a same-origin request from the dashboard page (403 otherwise); 409
//   when the set changed since the page loaded (nothing written) or lessons are
//   already approved here. docs/lessons.md, "Approving lesson changes".
export async function POST(req: Request) {
  return recordingDecision(decide, lessonSetDecided)(req, undefined);
}

async function decide(req: Request) {
  if (!sameOriginBrowserRequest(req)) return NextResponse.json({ error: "Approving lessons needs a click in the dashboard's Review.", code: "browser-only" }, { status: 403, headers });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers });
  }
  if (body.action !== "approve-current") return NextResponse.json({ error: "action must be approve-current" }, { status: 400, headers });
  if (body.confirmed !== true) return NextResponse.json({ error: "Confirm that you reviewed the lessons.", code: "unconfirmed" }, { status: 400, headers });
  const expected = body.expected;
  if (!expected || typeof expected !== "object" || Array.isArray(expected) || !Object.values(expected).every((d) => typeof d === "string" && /^[0-9a-f]{64}$/.test(d))) {
    return NextResponse.json({ error: "expected must map each shown lesson id to its digest", code: "bad-request" }, { status: 400, headers });
  }
  try {
    return NextResponse.json(approveCurrentLessons(WORKSPACE_ROOT, { expected: expected as Record<string, string> }), { headers });
  } catch (err) {
    if (err instanceof ActivationError) return NextResponse.json({ error: err.message, code: err.code, ...(err.code === "stale" ? CHANGED : err.code === "exists" ? setRefusal(WORKSPACE_ROOT, "lesson") : {}) }, { status: 409, headers });
    return NextResponse.json({ error: maskSecrets((err as Error).message) }, { status: 500, headers });
  }
}
