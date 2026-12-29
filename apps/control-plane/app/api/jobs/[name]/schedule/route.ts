import { NextResponse } from "next/server";
import { setJobScheduleByName } from "@/lib/jobs";
import { maskSecrets } from "@/lib/mask-secrets.mjs";

// POST /api/jobs/[name]/schedule  body { cron: string | null, timezone?: string }
// Set the job's schedule override in dodd.config.yaml (jobs.<name>.cron), or
// clear it (null) to go back to the definition's schedule. The expression is
// written with the zone it is read in: `timezone`, else the one in effect now. Both are
// validated first (400 with the reason); the running scheduler re-registers the
// job within 30 s. A fire the change would make look "missed" is recorded as
// skipped rather than run, so a schedule edit never starts a run.
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  let body: { cron?: unknown; timezone?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "body must be JSON: { cron: string | null, timezone?: string }" }, { status: 400 });
  }
  if (body.cron !== null && typeof body.cron !== "string") {
    return NextResponse.json({ error: "cron must be a string or null" }, { status: 400 });
  }
  if (body.timezone !== undefined && typeof body.timezone !== "string") {
    return NextResponse.json({ error: "timezone must be a string, such as Europe/London" }, { status: 400 });
  }
  try {
    return NextResponse.json(setJobScheduleByName(name, body.cron, body.timezone));
  } catch (e) {
    return NextResponse.json({ error: maskSecrets((e as Error).message) }, { status: 400 });
  }
}
