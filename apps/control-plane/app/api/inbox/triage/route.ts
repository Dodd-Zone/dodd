// POST /api/inbox/triage — turn one brain-dump note into tasks and archive it:
//   { noteId, tasks: [{ title, owner?, project?, ..., body? }], reason? }
// Every task is validated before any is written (400 with issues otherwise);
// the note moves to inbox/triaged/<month>/ naming the tasks it became. The
// same operation as the MCP server's inbox_triage (@dodd/tasks triageNote).
// Answers { note, archivedAs, tasks, repeated?, warning?, counts: { inbox, openTasks } }
// (`warning`: the tasks are made, but the note is still in the inbox, and why):
// the counts are read after the change. Posting the same note again changes
// nothing and answers with the tasks it became, `repeated: true` (errata E5).

import { NextResponse } from "next/server";
import { InboxNoteNotFoundError, TaskValidationError, triageNote } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { cantRead, ofSystem, writeError } from "@/lib/data/read-error";
import { processingCounts, taskStore } from "@/lib/data/tasks";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbox");

/** The note itself could not be opened. Everything that is written goes to a file with another name, and is moved. */
const isNote = (err: unknown, id: string) => {
  const { path: at = "", syscall } = err as NodeJS.ErrnoException;
  return (syscall === "open" || syscall === "read") && at.replaceAll("\\", "/").endsWith(`/${id}`);
};

export async function POST(req: Request) {
  let body: { noteId?: unknown; tasks?: unknown; reason?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof body.noteId !== "string") return NextResponse.json({ error: "noteId is required" }, { status: 400 });
  if (!Array.isArray(body.tasks)) return NextResponse.json({ error: "tasks must be a list (empty to archive with a reason)" }, { status: 400 });
  const inputs = (body.tasks as Record<string, unknown>[]).map(({ body: text, ...fields }) => ({
    fields,
    body: typeof text === "string" ? text : undefined,
  }));
  try {
    const r = triageNote(taskStore(), CONTENT_ROOT, body.noteId, inputs, typeof body.reason === "string" ? body.reason.slice(0, 200) : undefined);
    invalidateLinkCache();
    log.info(r.repeated ? "triage repeated" : "triaged", { note: r.note, tasks: r.tasks.map((t) => t.id) });
    return NextResponse.json({ ...r, counts: processingCounts() });
  } catch (e) {
    if (e instanceof TaskValidationError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
    if (e instanceof InboxNoteNotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
    log.error("triage failed", { error: (e as Error).message });
    if (ofSystem(e) && isNote(e, body.noteId)) return NextResponse.json({ error: cantRead(body.noteId, e) }, { status: 500 });
    return NextResponse.json({ error: inputs.length ? writeError("The task's file", e) : writeError("The note's file", e, "archived") }, { status: 500 });
  }
}
