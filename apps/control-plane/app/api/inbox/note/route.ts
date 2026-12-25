// GET   /api/inbox/note?id=inbox/<name>.md — one brain dump note: name, title,
//                                           properties, body, mtime
// DELETE /api/inbox/note?id=inbox/<name>.md — move it to the trash
// PATCH /api/inbox/note — { id, ifMtime?, name?, title?, body?, fields? }
//                          edit it (a new name renames the file). 409 when
//                          the note changed since ifMtime was read. Answers the
//                          note, `relinked`, and in `notRelinked` the documents
//                          whose links to it could not be changed: it is saved all the same.

import { NextResponse } from "next/server";
import { HeaderTooLargeError } from "@dodd/core-lib/frontmatter";
import {
  InboxNoteConflictError,
  InboxNoteInvalidError,
  InboxNoteNotFoundError,
  StoreBusyError,
  readNote,
  trashNote,
  updateNote,
  type InboxNotePatch,
} from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { noteError } from "@/lib/data/note-error";
import { getBacklinks, invalidateLinkCache } from "@/lib/links";
import { relinkDocuments } from "@/lib/related-links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbox");

/** `done`: what the note's file could not be. */
function errorResponse(id: string, e: unknown, done: string) {
  if (e instanceof InboxNoteNotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
  if (e instanceof InboxNoteConflictError) return NextResponse.json({ error: "The note changed since you opened it. Reopen it and edit again." }, { status: 409 });
  if (e instanceof StoreBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
  if (e instanceof InboxNoteInvalidError || e instanceof HeaderTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
  log.error("refused", { id, done, error: (e as Error).message });
  return NextResponse.json({ error: noteError(id, e, "The note's file", done) }, { status: 500 });
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  try {
    return NextResponse.json(readNote(CONTENT_ROOT, id));
  } catch (e) {
    return errorResponse(id, e, "read");
  }
}

/** Delete a note: it moves to content/.trash/inbox/ (restore from Tasks,
 *  Settings, Trash). */
export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  try {
    const trashedAs = trashNote(CONTENT_ROOT, id);
    invalidateLinkCache();
    log.info("deleted", { id, to: trashedAs });
    return NextResponse.json({ trashedAs });
  } catch (e) {
    return errorResponse(id, e, "deleted");
  }
}

export async function PATCH(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const id = typeof body.id === "string" ? body.id : "";
  const patch: InboxNotePatch = {};
  if (typeof body.name === "string") patch.name = body.name;
  if (typeof body.title === "string") patch.title = body.title;
  if (typeof body.body === "string") patch.body = body.body;
  if (body.fields && typeof body.fields === "object") {
    patch.fields = Object.fromEntries(
      Object.entries(body.fields as Record<string, unknown>).map(([k, v]) => [k, v === null ? null : String(v)]),
    );
  }
  const ifMtime = typeof body.ifMtime === "number" ? body.ifMtime : undefined;
  try {
    // Who links here, read before the rename: afterwards the index no longer
    // resolves their links to this note.
    const linkedFrom = getBacklinks(id).map((b) => b.id);
    const before = readNote(CONTENT_ROOT, id);
    const note = updateNote(CONTENT_ROOT, id, patch, ifMtime);
    const { changed: relinked, failed: notRelinked } = relinkDocuments(linkedFrom, { oldId: id, newId: note.id, oldTitle: before.title, newTitle: note.title });
    invalidateLinkCache();
    log.info("edited", { id, now: note.id, relinked: relinked.length, ...(notRelinked.length ? { notRelinked } : {}) });
    return NextResponse.json({ ...note, relinked, ...(notRelinked.length ? { notRelinked } : {}) });
  } catch (e) {
    return errorResponse(id, e, "changed");
  }
}
