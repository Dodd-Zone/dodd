// GET /api/workspace-config -> { path, error }
// The workspace's dodd.config.yaml holds which jobs are on. When it exists but
// is broken, the scheduler keeps every Claude job off; Pulse shows this error.
import { NextResponse } from "next/server";
import { workspaceConfigStatus } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(workspaceConfigStatus());
}
