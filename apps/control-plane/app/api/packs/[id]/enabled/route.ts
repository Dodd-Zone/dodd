// POST /api/packs/<id>/enabled { enabled: boolean } — turn a contract pack on or off for this machine
// (lib/pack-state.ts). Only the dashboard page itself may send it: a same-origin browser request
// (sameOriginBrowserRequest); the lessons hook's guard blocks a call from an agent's tools. A process that forges
// the browser headers can still call it, the accepted limit shared with the lesson and knowledge routes. The answer also says
// which supervised services were restarted, which missed fires were recorded as skipped, and what waits for the
// next Dodd start (applySwitchEffects).

import { NextResponse } from "next/server";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { recheckContributions } from "@/lib/data/contributions";
import { getJobsService } from "@/lib/jobs";
import { maskSecrets } from "@/lib/mask-secrets.mjs";
import { PackSwitchError, applySwitchEffects, packStates, setPackEnabled } from "@/lib/pack-state";
import { settlePassedFires } from "@dodd/jobs";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };
const STATUS: Record<PackSwitchError["code"], number> = { invalid: 422, "unknown-pack": 404, "no-effect": 409, conflict: 409, busy: 409 };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOriginBrowserRequest(req)) {
    return NextResponse.json({ error: "Turning a pack on or off needs a click on the dashboard, on System > Versions and updates.", code: "browser-only" }, { status: 403, headers });
  }
  const { id } = await params;
  let body: { enabled?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers });
  }
  if (typeof body?.enabled !== "boolean") return NextResponse.json({ error: "enabled must be true or false" }, { status: 400, headers });
  try {
    const wasActive = packStates(ROOT, WORKSPACE_ROOT).find((p) => p.id === id)?.state === "active";
    const result = setPackEnabled(ROOT, WORKSPACE_ROOT, id, body.enabled);
    recheckContributions(); // the page the switch refreshes shows the pack's pages gone or back at once
    const effects = await applySwitchEffects(ROOT, WORKSPACE_ROOT, id, wasActive, {
      settle: (jobs) => settlePassedFires(getJobsService(), jobs, `pack ${id} switched on`),
    });
    return NextResponse.json({ ...result, ...effects }, { headers });
  } catch (err) {
    if (err instanceof PackSwitchError) return NextResponse.json({ error: err.message, code: err.code }, { status: STATUS[err.code], headers });
    return NextResponse.json({ error: maskSecrets((err as Error).message) }, { status: 500, headers });
  }
}
