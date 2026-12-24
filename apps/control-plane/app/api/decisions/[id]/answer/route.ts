// POST /api/decisions/:id/answer — { choice, note?, expected?, request_id?, shown? }.
// `shown` (with the two before it) also binds the answer to the question's text and
// options as they were shown: a changed question is 409 with reason "changed". With expected + request_id the answer is a numbered claim: a task that asked
// gets it as a comment record, a job at its next run, a session when it reads
// it. Without them (older forms and API clients) the legacy path appends a
// task's answer to its notes. A click in the dashboard is stored as decidedBy "me".

import { NextResponse } from "next/server";
import { answerAndDeliver, claimAnswer, taskResolver } from "@dodd/tasks";
import { STATE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { claimFields, decisionErrorResponse, deliverAfterClaim } from "@/lib/decision-claims";
import { taskStore } from "@/lib/data/tasks";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("decisions");

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let body: { choice?: unknown; note?: unknown; expected?: unknown; request_id?: unknown; shown?: unknown } = {};
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON: { choice, note?, expected?, request_id? }" }, { status: 400 });
  }
  if (typeof body.choice !== "string") return NextResponse.json({ error: "choice is required" }, { status: 400 });
  const note = typeof body.note === "string" ? body.note : undefined;
  const claim = claimFields(body);
  if (claim instanceof NextResponse) return claim;
  const by = sameOriginBrowserRequest(req) ? { decidedBy: "me" as const } : {};
  try {
    const q = claim
      ? deliverAfterClaim(claimAnswer(STATE_ROOT, id, { ...claim, choice: body.choice, ...(note?.trim() ? { note } : {}) }, { resolveTask: taskResolver(taskStore()), ...by }))
      : answerAndDeliver(taskStore(), STATE_ROOT, id, body.choice, note, by);
    log.info("answered", { id, by: `${q.asked_by.kind}:${q.asked_by.ref}`, ...(q.answer?.rev !== undefined ? { rev: q.answer.rev } : {}) });
    return NextResponse.json(q);
  } catch (e) {
    const response = decisionErrorResponse(e);
    if (response) return response;
    throw e;
  }
}
