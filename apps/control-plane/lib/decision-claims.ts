import "server-only";

// Numbered answers from the dashboard: a form that showed a question sends the
// precondition it saw (`expected`, from answerPreconditionOf) and a request id
// it keeps for that click. A request without them takes the legacy path.

import { NextResponse } from "next/server";
import { DecisionConflictError, DecisionFilesystemError, DecisionNotFoundError, DecisionPartialWriteError, DecisionStateError, StoreBusyError, TaskConflictError, TaskValidationError, deliverTaskAnswer, type Decision } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { makeLogger } from "@/lib/logger";
import { CHANGED, decidedAt } from "@/lib/review-refusal";

const log = makeLogger("decisions");

export interface ClaimFields { expected: string; requestId: string; shown?: string }

/** `{ expected, request_id }` both present -> a numbered claim; neither -> legacy. `shown` (shownQuestionDigest) binds the
 *  claim to the question as it was shown too: its text, its options and who asked. */
export function claimFields(body: { expected?: unknown; request_id?: unknown; shown?: unknown }): ClaimFields | null | NextResponse {
  if (body.expected === undefined && body.request_id === undefined && body.shown === undefined) return null;
  if (typeof body.expected !== "string" || typeof body.request_id !== "string") {
    return NextResponse.json({ error: "send both expected (the answer state you saw) and request_id" }, { status: 400 });
  }
  if (body.shown !== undefined && typeof body.shown !== "string") return NextResponse.json({ error: "shown must be the digest the question was shown with" }, { status: 400 });
  return { expected: body.expected, requestId: body.request_id, ...(body.shown === undefined ? {} : { shown: body.shown }) };
}

/** Deliver a just-claimed task answer (or the withdrawal of a delivered one). A
 *  failure leaves it pending for the next reader; the answer is already saved.
 *  Storage errors are logged in full and reported without local paths. */
export function deliverAfterClaim(q: Decision): Decision & { delivery?: unknown } {
  if (q.asked_by.kind !== "task" || q.answer?.rev === undefined) return q;
  try {
    return { ...q, delivery: deliverTaskAnswer({ stateDir: STATE_ROOT, contentDir: CONTENT_ROOT }, q.id, { rev: q.answer.rev }) };
  } catch (e) {
    const busy = e instanceof StoreBusyError;
    if (!busy) log.warn("answer delivery failed", { id: q.id, error: (e as Error).message });
    return { ...q, delivery: { id: q.id, status: busy ? "busy" : "error", error: busy ? "another decision write is in progress; the answer is saved and will be delivered on the next read" : "the answer is saved but could not be delivered yet; see the dashboard log" } };
  }
}

export function decisionErrorResponse(e: unknown): NextResponse | null {
  if (e instanceof DecisionConflictError) {
    const { answer, withdrawn } = e.current;
    return NextResponse.json({ error: "This question changed since the page loaded; reload to see its current answer.", current: e.current, ...(answer || withdrawn ? decidedAt(withdrawn?.at ?? answer?.at) : CHANGED) }, { status: 409 });
  }
  // The claim is durable; only the compatibility mirror failed. Retry the same request.
  if (e instanceof DecisionPartialWriteError) return NextResponse.json({ error: "The answer was saved but not fully written; send the same request again.", current: e.decision, retry: true }, { status: 503 });
  if (e instanceof StoreBusyError || e instanceof TaskConflictError) return NextResponse.json({ error: e.message }, { status: 409 });
  if (e instanceof TaskValidationError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
  if (e instanceof DecisionNotFoundError) return NextResponse.json({ error: e.message, ...CHANGED }, { status: 404 });
  // A raw filesystem error (EACCES, ENOSPC, …) while publishing a claim, too.
  const fsError = typeof (e as NodeJS.ErrnoException | null)?.code === "string" && typeof (e as NodeJS.ErrnoException).syscall === "string";
  if (e instanceof DecisionFilesystemError || e instanceof DecisionStateError || fsError) {
    log.error("answer storage error", { error: (e as Error).message });
    return NextResponse.json({ error: "answer storage error; see the dashboard log", code: e instanceof DecisionStateError ? "state" : "filesystem" }, { status: 500 });
  }
  return null;
}
