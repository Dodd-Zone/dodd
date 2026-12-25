// POST /api/inbox/archive — move a brain-dump note out of the inbox without
// making a task: { noteId, reason, became? }. Kept in inbox/triaged/<month>/
// with the reason. The same operation as the MCP server's inbox_archive.

import { NextResponse } from "next/server";
import { InboxNoteNotFoundError, StoreBusyError, archiveNote } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { noteError } from "@/lib/data/note-error";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbox");

export async function POST(req: Request) {
  let body: { noteId?: unknown; reason?: unknown; became?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof body.noteId !== "string") return NextResponse.json({ error: "noteId is required" }, { status: 400 });
  if (typeof body.reason !== "string" || !body.reason.trim()) return NextResponse.json({ error: "reason is required" }, { status: 400 });
  const became = Array.isArray(body.became) ? body.became.filter((x): x is string => typeof x === "string").slice(0, 20) : undefined;
  try {
    const archivedAs = archiveNote(CONTENT_ROOT, body.noteId, { reason: body.reason.trim().slice(0, 200), became });
    invalidateLinkCache();
    log.info("archived", { note: body.noteId, to: archivedAs });
    return NextResponse.json({ archivedAs });
  } catch (e) {
    if (e instanceof InboxNoteNotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
    if (e instanceof StoreBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
    log.error("archive failed", { error: (e as Error).message });
    return NextResponse.json({ error: noteError(body.noteId, e) }, { status: 500 });
  }
}
