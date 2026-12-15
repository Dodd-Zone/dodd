// POST /api/projects/:key/app/actions: the bridge's one fixed route (gh-contract 4.3, D19).
// The project page's own request only (403 browser-only otherwise). A refusal is
// { ok: false, code } with no detail about the target; an outward action first answers
// confirm-required with the digest and text for the host's dialog. docs/project-hub.md.
import { NextResponse } from "next/server";
import { WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { appActionResponse, BRIDGE_MAX_BYTES } from "@/lib/project-app-actions";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const text = await req.text().catch(() => null);
  if (text === null || Buffer.byteLength(text) > BRIDGE_MAX_BYTES) return NextResponse.json({ code: "bad-request", error: "body too large" }, { status: 413, headers });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ code: "bad-request", error: "body must be JSON" }, { status: 400, headers }); }
  const result = await appActionResponse(WORKSPACE_ROOT, key, body, sameOriginBrowserRequest(req));
  return NextResponse.json(result.body, { status: result.status, headers });
}
