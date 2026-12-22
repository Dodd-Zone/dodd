import { NextResponse } from "next/server";
import { acceptCandidate, admitCandidate, approveLesson, lessonFromCandidate, mergeCandidate, readActivationState, readQueue, rejectCandidate, rejectionOutcomeOf, CATEGORIES, type CandidateDraft } from "@dodd/lessons";
import { publishOutcome } from "@dodd/core-lib/outcomes";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { STAGING_REFUSED, isStaging } from "@/lib/staging";
import { WORKSPACE_ROOT } from "@/lib/config";
import { invalidateLinkCache } from "@/lib/links";
import { CHANGED, digestField, shownStateResponse } from "@/lib/review-refusal";

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const list = (v: unknown) =>
  Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean) : typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined;

// POST /api/lessons/candidates  body { cid, action: "accept" | "merge" | "reject" | "admit", edits?, into? }
//   accept  writes content/vault/lessons/<id>/README.md from the candidate, with `edits`
//           (id, title, summary, category, severity, prompt, tools, portable) applied; a
//           memory candidate's file becomes a pointer and leaves MEMORY.md. Sent by the
//           dashboard page (same-origin browser request) the new lesson is approved in the
//           same request; from anything else it waits on the Pending tab (docs/lessons.md).
//   merge   adds the candidate as a source of lesson `into`
//   reject  keeps it in the queue as rejected, so it is not offered again
//   admit   offers a held-back candidate now, over the weekly budget (it counts in the window)
// 400 with the validation errors when the lesson would not validate.
// expected (merge also: expectedInto, for the lesson it goes into): the digests the item was shown
// with. When the stored one differs, 409 with `reason` (changed, or decided with `at`) and nothing is
// written; without them the item is taken as it is stored.
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const cid = str(body.cid);
  if (!cid) return NextResponse.json({ error: "cid is required" }, { status: 400 });
  // Accepting or merging a memory-sourced candidate rewrites the real Claude memory
  // file (~/.claude/projects/...), which is outside a staging copy.
  if (isStaging() && (body.action === "accept" || body.action === "merge")) {
    const item = readQueue(WORKSPACE_ROOT).items.find((i: { cid: string }) => i.cid === cid) as { source?: { kind?: string } } | undefined;
    if (item?.source?.kind === "memory") return NextResponse.json({ error: STAGING_REFUSED }, { status: 403 });
  }
  try {
    const expected = digestField(body, "expected"), expectedInto = digestField(body, "expectedInto");
    if (body.action === "accept") {
      const e = (body.edits && typeof body.edits === "object" ? body.edits : {}) as Record<string, unknown>;
      const edits: Partial<CandidateDraft> = { id: str(e.id), title: str(e.title), summary: str(e.summary) };
      if (str(e.category) && (CATEGORIES as string[]).includes(String(e.category))) edits.category = e.category as CandidateDraft["category"];
      if (["high", "medium", "low"].includes(String(e.severity))) edits.severity = e.severity as CandidateDraft["severity"];
      const prompt = list(e.prompt);
      const tools = list(e.tools);
      // Input regexes are a list (a regex may hold a comma), from the draft or a suggestion.
      const input = Array.isArray(e.input) ? e.input.map(String).filter((s) => s.trim()) : undefined;
      if (prompt || tools || input?.length) edits.triggers = { ...(prompt ? { prompt } : {}), ...(tools ? { tools } : {}), ...(input?.length ? { input } : {}) };
      if (e.portable === true) edits.portable = true;
      if (str(e.detail)) edits.detail = str(e.detail);
      if (e.guard === "ask" || e.guard === "deny") edits.guard = e.guard;
      const r = acceptCandidate(WORKSPACE_ROOT, cid, edits, { expected });
      invalidateLinkCache();
      if (readActivationState(WORKSPACE_ROOT).status !== "ok") return NextResponse.json({ ...r, approved: false, pending: false });
      if (!sameOriginBrowserRequest(req)) return NextResponse.json({ ...r, approved: false, pending: true });
      try {
        approveLesson(WORKSPACE_ROOT, r.lesson, { expectedCurrentDigest: r.digest, expectedApprovedDigest: null });
        return NextResponse.json({ ...r, approved: true, pending: false });
      } catch (err) {
        return NextResponse.json({ ...r, approved: false, pending: true, approvalError: (err as Error).message });
      }
    }
    if (body.action === "merge") {
      const into = str(body.into);
      if (!into) return NextResponse.json({ error: "into (a lesson id) is required" }, { status: 400 });
      if (expected && !expectedInto) return NextResponse.json({ error: "expectedInto (the lesson's digest) is required with expected" }, { status: 400 });
      return NextResponse.json(mergeCandidate(WORKSPACE_ROOT, cid, into, { expected, expectedInto }));
    }
    if (body.action === "admit") {
      admitCandidate(WORKSPACE_ROOT, cid, { expected });
      return NextResponse.json({ cid });
    }
    if (body.action === "reject") {
      const rejected = rejectCandidate(WORKSPACE_ROOT, cid, { expected });
      // The private rejection is saved first. A repeat of the rejection publishes the tracked outcome if this try could not.
      let outcome: { status: string; path: string } | { status: "failed" } | undefined;
      try {
        const input = rejectionOutcomeOf(WORKSPACE_ROOT, cid);
        outcome = input ? publishOutcome(WORKSPACE_ROOT, input) : undefined;
      } catch {
        outcome = { status: "failed" }; // the rejection stands; repeating it publishes the outcome
      }
      return NextResponse.json({ ...rejected, ...(outcome ? { outcome } : {}) });
    }
    return NextResponse.json({ error: "action must be accept, merge, reject or admit" }, { status: 400 });
  } catch (err) {
    const shown = shownStateResponse(err);
    if (shown) return shown;
    const msg = (err as Error).message;
    const status = /^no candidate|already|no lesson|must|required|limit|exists/.test(msg) ? 400 : 500;
    return NextResponse.json({ error: msg, ...(body.expected !== undefined && takenSince(cid, msg) ? CHANGED : {}) }, { status });
  }
}

/** The lesson id a shown candidate has itself was taken since. One that the owner's own edit led to is another matter. */
function takenSince(cid: string, message: string): boolean {
  const id = /^a lesson "([^"]+)" already exists/.exec(message)?.[1];
  const item = id && readQueue(WORKSPACE_ROOT).items.find((i) => i.cid === cid);
  return !!item && lessonFromCandidate(item).id === id;
}
