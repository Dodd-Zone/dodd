// GET  /api/tasks/trash — deleted tasks and brain-dump notes (content/.trash/); `unread`: the notes there that can't be read
// POST /api/tasks/trash — { kind: "task", id } or { kind: "note", id } restore one

import { NextResponse } from "next/server";
import { InboxNoteNotFoundError, TaskNotFoundError, restoreNote } from "@dodd/tasks";
import { writeError } from "@/lib/data/read-error";
import { taskStore, trashedNotes } from "@/lib/data/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");

export async function GET() {
  const tasks = taskStore().trashed().map((t) => ({ id: t.id, key: t.key, title: t.title, project: t.project, updated: t.updated }));
  const { notes, skipped } = trashedNotes();
  return NextResponse.json({ tasks, notes, ...(skipped.length ? { unread: skipped.map((s) => s.id) } : {}) });
}

export async function POST(req: Request) {
  let body: { kind?: unknown; id?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof body.id !== "string") return NextResponse.json({ error: "id is required" }, { status: 400 });
  try {
    if (body.kind === "task") {
      const t = taskStore().restore(body.id);
      invalidateLinkCache();
      log.info("task restored", { id: t.id });
      return NextResponse.json({ restored: t.id });
    }
    if (body.kind === "note") {
      const id = restoreNote(CONTENT_ROOT, body.id);
      invalidateLinkCache();
      log.info("note restored", { id });
      return NextResponse.json({ restored: id });
    }
    return NextResponse.json({ error: 'kind is "task" or "note"' }, { status: 400 });
  } catch (e) {
    if (e instanceof TaskNotFoundError || e instanceof InboxNoteNotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
    log.error("restore failed", { error: (e as Error).message });
    return NextResponse.json({ error: writeError(body.kind === "note" ? "The note's file" : "The task's file", e, "moved out of the trash") }, { status: 409 });
  }
}
