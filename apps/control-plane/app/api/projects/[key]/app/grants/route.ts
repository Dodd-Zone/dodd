// POST /api/projects/:key/app/grants: grant or revoke a project app's capabilities for the
// approved revision the page showed. An owner click only (403 browser-only otherwise); 409
// stale when the app or the store moved; 422 invalid for a name view.yaml does not declare.
// docs/project-hub.md.
import { NextResponse } from "next/server";
import { WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { grantResponse } from "@/lib/project-app-api";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const ownerClick = sameOriginBrowserRequest(req);
  let body: unknown = null;
  try { body = await req.json(); } catch { return NextResponse.json({ code: "bad-request", error: "body must be JSON" }, { status: 400 }); }
  const result = grantResponse(WORKSPACE_ROOT, key, body, ownerClick);
  return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
