// POST /api/inbox/restore — take an archived note back into the Inbox: { id: "inbox/triaged/<month>/<name>.md" }.
// Answers { restored }, its address there: another one than before where a later note has its name. A note that became a task is
// refused. One in the trash comes back with POST /api/tasks/trash.

import { NextResponse } from "next/server";
import { InboxNoteInvalidError, InboxNoteNotFoundError, StoreBusyError, unarchiveNote } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { noteError } from "@/lib/data/note-error";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbox");

export async function POST(req: Request) {
  let body: { id?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof body.id !== "string") return NextResponse.json({ error: "id is required" }, { status: 400 });
  try {
    const restored = unarchiveNote(CONTENT_ROOT, body.id);
    invalidateLinkCache();
    log.info("back in the inbox", { from: body.id, to: restored });
    return NextResponse.json({ restored });
  } catch (e) {
    if (e instanceof InboxNoteNotFoundError) return NextResponse.json({ error: "This note is not in the archive any more" }, { status: 404 });
    if (e instanceof InboxNoteInvalidError) return NextResponse.json({ error: e.message }, { status: 409 });
    if (e instanceof StoreBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
    log.error("restore failed", { error: (e as Error).message });
    return NextResponse.json({ error: noteError(body.id, e, "The note's file", "moved back to the Inbox") }, { status: 500 });
  }
}
