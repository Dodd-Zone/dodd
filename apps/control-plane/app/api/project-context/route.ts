import { NextResponse } from "next/server";
import { WORKSPACE_ROOT } from "@/lib/config";
import { projectContextResponse } from "@/lib/project-context-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const result = projectContextResponse(new URL(request.url), WORKSPACE_ROOT);
  return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
