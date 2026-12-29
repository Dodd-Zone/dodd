import { NextResponse } from "next/server";
import fs from "node:fs";
import { oneJobDetail, oneRun } from "@/lib/jobs";
import { maskSecrets } from "@/lib/mask-secrets.mjs";

// GET /api/jobs/[name]                  -> { config, state, recent } from @dodd/jobs jobDetail (recent: the last 20 runs, newest first)
// GET /api/jobs/[name]?tail=N           -> + logTail: last N lines of the latest run's log
// GET /api/jobs/[name]?tail=N&run=<id>  -> + run, and logTail of that run, however old (its log path comes from run-state, never the caller)
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const detail = oneJobDetail(name);
  if (!detail) return NextResponse.json({ error: `unknown job: ${name}` }, { status: 404 });

  const sp = new URL(req.url).searchParams;
  const tailN = Number(sp.get("tail") || "0");
  const runId = sp.get("run");
  let logTail: string | null = null;
  const run = runId ? oneRun(name, runId) : detail.recent[0]; // recentRuns is newest-first
  if (runId && !run) return NextResponse.json({ error: `There is no run ${runId} of ${name}.` }, { status: 404 });
  if (tailN > 0) {
    const logPath = run?.logPath;
    if (logPath && fs.existsSync(logPath)) {
      try {
        const lines = fs.readFileSync(logPath, "utf8").split(/\r?\n/);
        logTail = maskSecrets(lines.slice(-tailN).join("\n"));
      } catch {
        /* unreadable log -> null */
      }
    }
  }
  return NextResponse.json({ ...detail, ...(runId ? { run } : undefined), logTail });
}
