// POST /api/sessions/:id/track — account for a Claude session so it is not lost.
//   { action: "link", taskId }                  add the session to a task
//   { action: "create", title, owner?, project? } new task that lists the session
//   { action: "dismiss", reason? }              not worth tracking (kept as a file under .dodd/)
//   { action: "undismiss" }
// Answers with the session's tracking afterwards: { tasks, missions, dismissed, task? }.
// Every write is on disk before the response.

import { NextResponse } from "next/server";
import {
  StoreBusyError,
  TaskNotFoundError,
  TaskValidationError,
  dismissSession,
  isSessionId,
  undismissSession,
} from "@dodd/tasks";
import { STATE_ROOT } from "@/lib/config";
import { writeError } from "@/lib/data/read-error";
import { sessionTracking, taskStore } from "@/lib/data/tasks";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("sessions");

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSessionId(id)) return NextResponse.json({ error: "bad session id" }, { status: 400 });
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const store = taskStore();
  let task: unknown;
  try {
    switch (body.action) {
      case "link":
        if (typeof body.taskId !== "string") return NextResponse.json({ error: "taskId is required" }, { status: 400 });
        task = store.linkSession(body.taskId, id);
        break;
      case "create":
        task = store.create({
          title: body.title,
          ...(body.owner ? { owner: body.owner } : {}),
          ...(body.project ? { project: body.project } : {}),
          sessions: [id],
          source: `claude session ${id}`,
        });
        invalidateLinkCache();
        break;
      case "dismiss":
        dismissSession(STATE_ROOT, id, typeof body.reason === "string" ? body.reason.slice(0, 200) : undefined);
        break;
      case "undismiss":
        undismissSession(STATE_ROOT, id);
        break;
      default:
        return NextResponse.json({ error: "action must be link, create, dismiss or undismiss" }, { status: 400 });
    }
  } catch (e) {
    if (e instanceof TaskValidationError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
    if (e instanceof TaskNotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
    if (e instanceof StoreBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
    log.error("track failed", { id, action: String(body.action), error: (e as Error).message });
    const what = body.action === "link" || body.action === "create" ? "The task's file" : "The note that this session needs no task";
    return NextResponse.json({ error: writeError(what, e) }, { status: 500 });
  }
  log.info("session tracked", { id, action: String(body.action) });
  const t = sessionTracking();
  return NextResponse.json({
    tasks: t.tasks.get(id) ?? [],
    missions: t.missions.get(id) ?? [],
    dismissed: t.dismissed.has(id),
    ...(task ? { task } : {}),
  });
}
