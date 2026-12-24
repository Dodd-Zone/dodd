// POST /api/inbound/archive — archive (done) or restore one Inbound row.
// Body: { source, key, archived: boolean, activityAt?: string | null, previous?: ArchiveEntry | null }.
// activityAt is the row's age_iso at the time; newer activity brings it back. The answer carries
// `previous`, the entry the archive replaced; an Undo sends it back with archived: false to restore it.
// What the row asks is read from its source here and recorded with the entry, never taken from the body.
// An Undo reads no source: the entry it brings back is the one the archive kept.

import { NextResponse } from "next/server";

import { inboundDecision, inboundItemId } from "@dodd/core-lib/inbound-contract";
import { withDeadline } from "@/lib/deadline";
import { ArchiveUnreadableError, asArchivedDecision, asArchiveEntry, setArchived, type ArchivedDecision } from "@/lib/data/inbound-archive";
import { contributions } from "@/lib/data/contributions";
import { buildPackSources, collapseDuplicateRows } from "@/lib/data/inbound";
import { makeLogger } from "@/lib/logger";
import { nameIn } from "@/lib/pages/source-rows";

const log = makeLogger("inbound");
/** An archive click doesn't wait longer than this for the source. */
const SOURCE_WAIT_MS = 3_000;

/** What the row asks now: null for a routine row, "unknown" when the source doesn't say (it failed, or doesn't send the row). */
async function askedBy(source: string, key: string): Promise<ArchivedDecision | null | "unknown"> {
  try {
    const { tabs, sources } = await withDeadline("Inbound source", buildPackSources([source]), SOURCE_WAIT_MS);
    const row = collapseDuplicateRows(sources[source]?.rows ?? []).find((r) => r.key === key);
    if (!row) return "unknown";
    const marked = inboundDecision({ ...row, source });
    const title = typeof row.title === "string" && row.title ? row.title : nameIn(sources[source]?.table, key) || key;
    return marked ? asArchivedDecision({ label: marked.label, title, source: tabs[0]?.label ?? source }) : null;
  } catch (error) {
    log.warn("the archived row can't be read", { source, error: (error as Error).message });
    return "unknown";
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
  const asked = archived ? await askedBy(source, key) : undefined;
  let previous;
  try {
    previous = setArchived(source, key, archived, activityAt, archived ? null : asArchiveEntry(body.previous), asked);
  } catch (error) {
    if (!(error instanceof ArchiveUnreadableError)) {
      log.warn("the archive can't be written", { source, key, error: (error as Error).message });
      return NextResponse.json({ error: "The archive file (.dodd/inbound/archive.json) can't be written. Check that nothing has it open and that the disk has room." }, { status: 500 });
    }
    log.warn("the archive can't be read", { source, key });
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  log.info(archived ? "archived" : "restored", { source, key });
  return NextResponse.json({ ok: true, source, key, archived, previous });
}
