import { NextResponse } from "next/server";
import { allJobsPaused, setAllJobsPaused } from "@/lib/jobs";
import { schedulerRunning, schedulerState } from "@/lib/scheduler-state";

// GET  /api/jobs/pause — { paused, schedulerRunning, scheduler } (running is false
//                        when this dashboard was started with DODD_SCHEDULER=0 or
//                        the embedded scheduler refused or failed; scheduler is its
//                        lease state: owner, standby (another live owner dispatches,
//                        with ownerPid and nextRetryAt), disabled, refused, failed)
// POST /api/jobs/pause  body { paused: boolean } — pause or resume every
// scheduled job (scheduler.paused in dodd.config.yaml). While paused, each
// scheduled fire is recorded as skipped; Run now still works. Resuming never
// runs what the pause skipped.
export async function GET() {
  return NextResponse.json({ paused: allJobsPaused(), schedulerRunning: schedulerRunning(), scheduler: schedulerState() });
}

export async function POST(req: Request) {
  let body: { paused?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "body must be JSON: { paused: boolean }" }, { status: 400 });
  }
  if (typeof body?.paused !== "boolean") return NextResponse.json({ error: "paused must be true or false" }, { status: 400 });
  try {
    return NextResponse.json(setAllJobsPaused(body.paused));
  } catch (e) {
    console.error("[dodd] failed to update scheduler pause:", e, (e as { path?: string }).path ?? "");
    // A sentence of ours has no path in it, and hands it over beside the words; any other error stays in the log.
    const words = (e as { path?: string }).path && !(e as { code?: string }).code ? (e as Error).message : "The change could not be saved. Dodd's window says why.";
    return NextResponse.json({ error: words }, { status: 400 });
  }
}
