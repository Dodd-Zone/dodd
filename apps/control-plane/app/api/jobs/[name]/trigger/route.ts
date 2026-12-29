import { NextResponse } from "next/server";
import { triggerJobByName } from "@/lib/jobs";
import { maskSecrets } from "@/lib/mask-secrets.mjs";
import { isStaging } from "@/lib/staging";

// POST /api/jobs/[name]/trigger -> run the job NOW (manual trigger).
// SPENDS TOKENS for runner: claude jobs. The lockfile serializes — result.ran is
// false (with result null) if another run holds the lock. The UI gates this
// behind an explicit confirm + token warning.
//
// On the staging dashboard the job runs against the staging copy, but what it
// sends (a Slack digest, Claude's tool calls) still goes out for real, so the
// call needs body { confirmStaging: true }; without it the answer is 409
// { staging: true } and the UI asks first.
//
// 409 without `staging`: dodd.config.yaml can't be used, so no agent job starts. Nothing was run.
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  let body: { confirmStaging?: unknown } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    /* no body */
  }
  if (isStaging() && body.confirmStaging !== true) {
    return NextResponse.json(
      { error: "This is the staging dashboard: the job runs against the staging copy, but anything it sends (messages, API writes, Claude tokens) is real.", staging: true },
      { status: 409 },
    );
  }
  try {
    const result = await triggerJobByName(name);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: maskSecrets((e as Error).message) }, { status: (e as { status?: number }).status ?? 400 });
  }
}
