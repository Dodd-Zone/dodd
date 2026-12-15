// GET  /api/inbox — brain dump notes (content/inbox/*.md), newest first, and `skipped`: files that could not be read
// POST /api/inbox — capture one: { text, source?, project? } (project: a task project key). The note is on disk before
//                   the response; the first line becomes its title.

import { NextResponse } from "next/server";
import { captureNote } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { inboxNotesChecked } from "@/lib/data/tasks";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbox");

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
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
