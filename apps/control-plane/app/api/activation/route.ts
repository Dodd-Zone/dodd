import { activationDecided, recordingDecision } from "@/lib/review-record";
import { NextResponse } from "next/server";
import {
  ActivationError, approveCurrentGroups, approveGroup, approveRestore, currentSetPreview, listReceipts, pendingGroups, readActivation, requestRestore,
} from "@dodd/activation";
import { WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { maskSecrets } from "@/lib/mask-secrets.mjs";
import { activationRefusal, CHANGED, setRefusal } from "@/lib/review-refusal";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const DIGEST = /^[0-9a-f]{64}$/;

// GET /api/activation: the state, what waits (each member with both hashes and the diff
// text, read in one pass), the "Approve current set" preview while the state is none or
// corrupt, and the receipts. docs/activation.md.
export function GET() {
  try {
    const read = readActivation(WORKSPACE_ROOT);
    const pending = pendingGroups(WORKSPACE_ROOT, { withText: true });
    let preview = null;
    if (read.status !== "ok") {
      const { groups: _bytes, ...shown } = currentSetPreview(WORKSPACE_ROOT);
      preview = shown;
    }
    return NextResponse.json({
      status: read.status,
      ...(read.status === "corrupt" ? { error: read.error } : {}),
      ...(read.status === "ok" ? { baselineAt: read.state.baselineAt } : {}),
      pending: pending.groups,
      held: pending.held,
      preview,
      receipts: listReceipts(WORKSPACE_ROOT),
    }, { headers });
  } catch (err) {
    return NextResponse.json({ error: `activation read failed: ${maskSecrets((err as Error).message)}` }, { status: 500, headers });
  }
}

const STATUS: Record<string, number> = { stale: 409, paused: 409, exists: 409, unavailable: 409, invalid: 422, busy: 503, "not-found": 404, "bad-request": 400 };
const digestOrNull = (v: unknown) => v === null || (typeof v === "string" && DIGEST.test(v));
const bad = (error: string) => NextResponse.json({ error, code: "bad-request" }, { status: 400, headers });

// POST /api/activation, JSON body with `action`:
//   approve          { group, expectedCurrentDigest, expectedApprovedDigest, confirmed: true }   owner click
//   approve-current  { expected: { group: digest }, confirmed: true, replaceDamaged? }          owner click
//   approve-restore  { group, toRevision, expectedApprovedDigest, expectedTargetDigest, confirmed: true }  owner click
//   request-restore  { group, toRevision }                                                       any local caller; approves nothing
// 403 browser-only without an owner click; 409 stale | paused | exists | unavailable; 422 invalid; 503 busy.
// stale and exists also carry the `reason` of every Review action: changed, or decided with `at` (lib/review-refusal.ts).
export async function POST(req: Request) {
  return recordingDecision(decide, activationDecided)(req, undefined);
}

async function decide(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return bad("invalid JSON body");
  }
  const action = body.action;
  if (!["approve", "approve-current", "approve-restore", "request-restore"].includes(String(action))) return bad("action must be approve, approve-current, approve-restore or request-restore");
  if (action !== "request-restore") {
    if (!sameOriginBrowserRequest(req)) return NextResponse.json({ error: "Approving is a click on the dashboard's Review page (/review).", code: "browser-only" }, { status: 403, headers });
    if (body.confirmed !== true) return NextResponse.json({ error: "Confirm that you reviewed every file.", code: "unconfirmed" }, { status: 400, headers });
  }
  const group = typeof body.group === "string" ? body.group : "";
  try {
    switch (action) {
      case "approve":
        if (!group || !digestOrNull(body.expectedCurrentDigest) || !digestOrNull(body.expectedApprovedDigest)) return bad("group and both digests (or null) are required");
        return NextResponse.json(approveGroup(WORKSPACE_ROOT, { group, expectedCurrentDigest: body.expectedCurrentDigest as string | null, expectedApprovedDigest: body.expectedApprovedDigest as string | null }), { headers });
      case "approve-current": {
        const expected = body.expected;
        if (!expected || typeof expected !== "object" || Array.isArray(expected) || !Object.values(expected).every((d) => typeof d === "string" && DIGEST.test(d))) return bad("expected must map each shown group to its digest");
        return NextResponse.json(approveCurrentGroups(WORKSPACE_ROOT, { expected: expected as Record<string, string>, replaceDamaged: body.replaceDamaged === true }), { headers });
      }
      case "approve-restore":
        if (!group || !Number.isSafeInteger(body.toRevision) || !DIGEST.test(String(body.expectedApprovedDigest)) || !DIGEST.test(String(body.expectedTargetDigest))) return bad("group, toRevision and both digests are required");
        return NextResponse.json(approveRestore(WORKSPACE_ROOT, { group, toRevision: body.toRevision as number, expectedApprovedDigest: body.expectedApprovedDigest as string, expectedTargetDigest: body.expectedTargetDigest as string }), { headers });
      default:
        if (!group || !Number.isSafeInteger(body.toRevision)) return bad("group and toRevision are required");
        return NextResponse.json(requestRestore(WORKSPACE_ROOT, { group, toRevision: body.toRevision as number }), { headers });
    }
  } catch (err) {
    if (err instanceof ActivationError) {
      const refusal = err.code === "exists" ? setRefusal(WORKSPACE_ROOT, "activation") : err.code !== "stale" ? {}
        : action === "approve-current" ? CHANGED : activationRefusal(WORKSPACE_ROOT, group, body.expectedApprovedDigest as string | null, action === "approve-restore");
      return NextResponse.json({ error: err.message, code: err.code, ...(err.detail ? { detail: err.detail } : {}), ...refusal }, { status: STATUS[err.code] ?? 409, headers });
    }
    return NextResponse.json({ error: maskSecrets((err as Error).message) }, { status: 500, headers });
  }
}
