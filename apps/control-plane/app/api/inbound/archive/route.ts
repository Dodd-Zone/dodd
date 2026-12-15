// POST /api/inbound/archive — archive (done) or restore one Inbound row.
// Body: { source, key, archived: boolean, activityAt?: string | null }.
// activityAt is the row's age_iso at the time; newer activity brings it back.

import { NextResponse } from "next/server";

import { inboundItemId } from "@dodd/core-lib/inbound-contract";
import { setArchived } from "@/lib/data/inbound-archive";
import { contributions } from "@/lib/data/contributions";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbound");

export async function POST(req: Request): Promise<NextResponse> {
  let body: { source?: unknown; key?: unknown; archived?: unknown; activityAt?: unknown } = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const source = typeof body.source === "string" ? body.source : "";
  const key = typeof body.key === "string" ? body.key : "";
  try {
    inboundItemId(source, key);
  } catch {
    return NextResponse.json({ error: "source and key are required" }, { status: 400 });
  }
  if (!contributions().inbound.some((s) => s.id === source)) {
    return NextResponse.json({ error: `unknown source '${source}'` }, { status: 400 });
  }
  const archived = body.archived !== false;
  const activityAt = typeof body.activityAt === "string" ? body.activityAt : null;
  setArchived(source, key, archived, activityAt);
  log.info(archived ? "archived" : "restored", { source, key });
  return NextResponse.json({ ok: true, source, key, archived });
}
