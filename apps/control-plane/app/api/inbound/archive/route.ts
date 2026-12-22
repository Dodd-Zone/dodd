// POST /api/inbound/archive — archive (done) or restore one Inbound row.
// Body: { source, key, archived: boolean, activityAt?: string | null, previous?: ArchiveEntry | null }.
// activityAt is the row's age_iso at the time; newer activity brings it back. The answer carries
// `previous`, the entry the archive replaced; an Undo sends it back with archived: false to restore it.
// What the row asks is read from its source here and recorded with the entry, never taken from the body.

import { NextResponse } from "next/server";

import { inboundDecision, inboundItemId } from "@dodd/core-lib/inbound-contract";
import { withDeadline } from "@/lib/deadline";
import { asArchivedDecision, asArchiveEntry, setArchived, type ArchivedDecision } from "@/lib/data/inbound-archive";
import { contributions } from "@/lib/data/contributions";
import { buildPackSources, collapseDuplicateRows } from "@/lib/data/inbound";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbound");
/** An archive click doesn't wait longer than this for the source. */
const SOURCE_WAIT_MS = 3_000;

/** What the row asks now: null for a routine row, undefined when the source doesn't say (it failed, or no longer sends the row). */
async function askedBy(source: string, key: string): Promise<ArchivedDecision | null | undefined> {
  try {
    const { tabs, sources } = await withDeadline("Inbound source", buildPackSources([source]), SOURCE_WAIT_MS);
    const row = collapseDuplicateRows(sources[source]?.rows ?? []).find((r) => r.key === key);
    if (!row) return undefined;
    const marked = inboundDecision({ ...row, source });
    return marked ? asArchivedDecision({ label: marked.label, title: row.title || key, source: tabs[0]?.label ?? source }) : null;
  } catch (error) {
    log.warn("the archived row can't be read", { source, error: (error as Error).message });
    return undefined;
  }
}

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
  const back = archived ? null : asArchiveEntry(body.previous);
  const asked = archived || back ? await askedBy(source, key) : undefined;
  const previous = setArchived(source, key, archived, activityAt, back, asked);
  log.info(archived ? "archived" : "restored", { source, key });
  return NextResponse.json({ ok: true, source, key, archived, previous });
}
