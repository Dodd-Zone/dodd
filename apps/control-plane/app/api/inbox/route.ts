// GET  /api/inbox — brain dump notes (content/inbox/*.md), newest first, and `skipped`: files that could not be read
// POST /api/inbox — capture one: { text, source?, project? } (project: a task project key). The note is on disk before
//                   the response; the first line becomes its title.

import { NextResponse } from "next/server";
import { StoreBusyError, captureNote, isLockFault } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { inboxNotesChecked } from "@/lib/data/tasks";
import { inWords } from "@/lib/data/read-error";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbox");

/** The refusals of `captureNote` in the dialog's words. */
const plain = (message: string) => (message.startsWith("note is longer than") ? "The note is longer than 20,000 characters. Make it shorter, then save again." : message);

export async function GET() {
  const { notes, skipped } = inboxNotesChecked();
  return NextResponse.json({ notes, skipped });
}

export async function POST(req: Request) {
  let body: { text?: unknown; source?: unknown; project?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof body.text !== "string" || !body.text.trim()) return NextResponse.json({ error: "text is required" }, { status: 400 });
  try {
    const note = captureNote(CONTENT_ROOT, body.text, typeof body.source === "string" ? body.source.slice(0, 200) : undefined, typeof body.project === "string" && /^[A-Z][A-Z0-9]{1,9}$/.test(body.project) ? body.project : undefined);
    invalidateLinkCache();
    log.info("captured", { id: note.id });
    return NextResponse.json(note, { status: 201 });
  } catch (e) {
    // Below 500: nothing was saved, so the dialog keeps the text and doesn't look for the note.
    if (e instanceof StoreBusyError) return NextResponse.json({ error: "Another program is saving at this moment. Save again." }, { status: 409 });
    const err = e as NodeJS.ErrnoException;
    if (!err.code) return NextResponse.json({ error: plain(err.message) }, { status: 400 });
    // The disk refused: the path and the system's own words are for the log. 500, so that Capture looks whether the note is there.
    log.error("capture failed", { error: err.message });
    return NextResponse.json({ error: inWords(`The note could not be written to ${isLockFault(e) ? "Dodd's folder .dodd" : "the Inbox folder"} (${err.code}). Check that the folder can be written to, then save again.`) }, { status: 500 });
  }
}
