// POST /api/inbound/archive — archive (done) or restore one Inbound row.
// Body: { source, key, archived: boolean, activityAt?: string | null, previous?: ArchiveEntry | null }.
// activityAt is the row's age_iso at the time; newer activity brings it back. The answer carries
// `previous`, the entry the archive replaced; an Undo sends it back with archived: false to restore it.

import { NextResponse } from "next/server";

import { inboundItemId } from "@dodd/core-lib/inbound-contract";
import { asArchiveEntry, setArchived } from "@/lib/data/inbound-archive";
import { contributions } from "@/lib/data/contributions";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbound");

export async function POST(req: Request): Promise<NextResponse> {
  let body: { source?: unknown; key?: unknown; archived?: unknown; activityAt?: unknown; previous?: unknown } = {};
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
  const previous = setArchived(source, key, archived, activityAt, archived ? null : asArchiveEntry(body.previous));
  log.info(archived ? "archived" : "restored", { source, key });
  return NextResponse.json({ ok: true, source, key, archived, previous });
}
