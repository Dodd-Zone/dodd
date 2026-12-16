import { NextResponse } from "next/server";
import { coreVersion } from "@dodd/core-lib";
import { embeddedSchedulerStatus } from "@dodd/core-lib/embedded-scheduler";
import { collectHealth } from "@dodd/core-lib/service-health";
import { parseMcpPort } from "@dodd/core-lib/mcp-ports";
import { DASHBOARD_DIR, ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { jobsWithState } from "@/lib/jobs";

/** Runs a scheduler stop cancelled with their process cleanup not verified, over 30 days. */
function jobWarnings(): { cleanupNotVerified: number } | null {
  try {
    return { cleanupNotVerified: jobsWithState().reduce((n, j) => n + (j.last30d.cleanupNotVerified ?? 0), 0) };
  } catch {
    return null; // run-state unavailable: the health answer must not fail on it
  }
}

// GET /api/health — read-only service health per role (web, mcp, scheduler): live,
// pid, uptime, version / build id, and the scheduler lease owner and state. From
// the supervisor's status file when a live supervisor runs this workspace, else
// from this dashboard (its embedded scheduler and a probe of the shared MCP port).
// No absolute paths, workspace name, ids, tokens, log lines or raw error text
// (see @dodd/core-lib/service-health). The loopback Host guard in middleware.ts
// applies. `?scope=web` skips the MCP probe: the isolated supervisor's web
// readiness probe (ops/scripts/lib/service-roles.mjs) uses it, so a slow MCP
// never makes a healthy web role fail.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const scope = new URL(req.url).searchParams.get("scope") === "web" ? "web" : "all";
  const report = await collectHealth({
    workspace: WORKSPACE_ROOT,
    coreRoot: ROOT,
    dashboardDir: DASHBOARD_DIR,
    distDir: process.env.DODD_DIST_DIR || ".next",
    version: coreVersion(ROOT),
    embedded: embeddedSchedulerStatus(),
    mcpPort: parseMcpPort(process.env.DODD_MCP_PORT?.trim()),
    mcpEnabled: process.env.DODD_MCP_HTTP !== "0",
    scope,
    jobs: scope === "web" ? null : jobWarnings(),
  });
  return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
}
