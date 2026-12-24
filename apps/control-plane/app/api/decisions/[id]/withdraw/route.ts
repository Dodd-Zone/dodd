// POST /api/decisions/:id/withdraw — { reason?, expected?, request_id?, shown? }: the
// question no longer needs an answer. With expected + request_id the withdrawal
// is a numbered claim, so a stale or retried answer can never revive it, and a
// task that already received the answer is told it was withdrawn. A click in the
// dashboard is stored as decidedBy "me".

import { NextResponse } from "next/server";
import { claimWithdrawal, taskResolver, withdrawDecision } from "@dodd/tasks";
import { STATE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { claimFields, decisionErrorResponse, deliverAfterClaim } from "@/lib/decision-claims";
import { taskStore } from "@/lib/data/tasks";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = ((await req.json().catch(() => ({}))) ?? {}) as { reason?: unknown; expected?: unknown; request_id?: unknown; shown?: unknown };
  const reason = typeof body.reason === "string" ? body.reason.slice(0, 120) : "dismissed";
  const claim = claimFields(body);
  if (claim instanceof NextResponse) return claim;
  const by = sameOriginBrowserRequest(req) ? { decidedBy: "me" as const } : {};
  try {
    return NextResponse.json(claim
      // A task that already received an answer gets the withdrawal as a comment.
      ? deliverAfterClaim(claimWithdrawal(STATE_ROOT, id, { ...claim, reason: reason.trim() || "dismissed" }, { resolveTask: taskResolver(taskStore()), ...by }))
      : withdrawDecision(STATE_ROOT, id, reason, by));
  } catch (e) {
    const response = decisionErrorResponse(e);
    if (response) return response;
    throw e;
  }
}
