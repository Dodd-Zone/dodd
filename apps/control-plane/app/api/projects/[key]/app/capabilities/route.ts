// GET /api/projects/:key/app/capabilities: each capability the approved app declares or the
// grant names, with its state and the reason it is off; the app's artifact and the grant
// store revision for the Access tab. Reads only. docs/project-hub.md.
import { NextResponse } from "next/server";
import { WORKSPACE_ROOT } from "@/lib/config";
import { capabilitiesResponse } from "@/lib/project-app-api";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const result = capabilitiesResponse(WORKSPACE_ROOT, key);
  return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
