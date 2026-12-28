// GET    /api/tasks/:id — one task (404 if none)
// DELETE /api/tasks/:id — move it to the trash
// An agent's task is read only here: PATCH and DELETE answer 403. Agents change theirs through MCP; the owner talks to them in its comments.
// PATCH /api/tasks/:id — { ...fields to change (null clears), body?, ifUpdated?, ifValues? }
//   ifUpdated: the `updated` value the caller last saw. If the task changed
//   since (another tab, a Claude session), the answer is 409 with the current
//   task instead of overwriting the other change.
//   ifValues: { field: the value the caller saw }. An edit of the file by hand
//   leaves `updated` as it was, so the values are compared too: 409 as above.

import { isDeepStrictEqual } from "node:util";
import { NextResponse } from "next/server";
import { ActionError } from "@dodd/core-lib/actions";
import { StoreBusyError, TaskConflictError, TaskNotFoundError, TaskValidationError, type Task } from "@dodd/tasks";
import { taskActionContext, taskGetAction } from "@dodd/tasks/actions";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { dashboardRequestError } from "@/lib/dashboard-request";
import { writeError } from "@/lib/data/read-error";
import { taskStore } from "@/lib/data/tasks";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");
const ID = /^T-\d{4,}$/;
const AGENTS_TASK = "This is an agent's task, so it can't be changed here. Write a comment on it instead.";
class AgentsTaskError extends Error {}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const refusal = dashboardRequestError(req);
  if (refusal) return NextResponse.json({ error: refusal }, { status: 403 });
  const { id } = await params;
  if (!ID.test(id)) return NextResponse.json({ error: "bad task id" }, { status: 400 });
  const ifUpdated = new URL(req.url).searchParams.get("ifUpdated");
  if (ifUpdated === "") return NextResponse.json({ error: "bad task revision" }, { status: 400 });
  // The gateway authenticates remote owners before forwarding a loopback request.
  const ctx = taskActionContext({ contentDir: CONTENT_ROOT, stateDir: STATE_ROOT }, { kind: "dashboard" });
  try {
    return NextResponse.json(taskGetAction.invoke(ctx, { id, if_updated: ifUpdated ?? undefined }).value);
  } catch (e) {
    if (!(e instanceof ActionError)) throw e;
    if (e.code === "not-found") return NextResponse.json({ error: `no task ${id}` }, { status: 404 });
    return NextResponse.json({ error: e.message, code: e.code }, { status: e.code === "stale" ? 409 : 403 });
  }
}

/** A value as the file has it: an empty one isn't in it, and the blank lines around the notes are the store's. */
const stored = (value: unknown) => (typeof value === "string" ? value.trim() || null : Array.isArray(value) && !value.length ? null : value ?? null);

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return NextResponse.json({ error: "bad task id" }, { status: 400 });
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const { ifUpdated, ifValues, ...patch } = body;
  const seen = Object.entries((ifValues ?? {}) as Partial<Task>) as [keyof Task, unknown][];
  const store = taskStore();
  try {
    // Asked under the store's lock: the task as it is when the change is written.
    const task = store.update(id, (now: Task) => {
      if (now.owner === "ai") throw new AgentsTaskError(AGENTS_TASK);
      if (seen.some(([name, value]) => !isDeepStrictEqual(stored(now[name]), stored(value)))) throw new TaskConflictError(id, now.updated);
      return patch;
    }, typeof ifUpdated === "string" ? ifUpdated : undefined);
    if ("title" in patch) invalidateLinkCache(); // the title is a wiki-link target
    log.info("task updated", { id, keys: Object.keys(patch) });
    return NextResponse.json(task);
  } catch (e) {
    if (e instanceof AgentsTaskError) return NextResponse.json({ error: e.message }, { status: 403 });
    if (e instanceof TaskValidationError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
    if (e instanceof TaskNotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
    if (e instanceof TaskConflictError) return NextResponse.json({ error: e.message, current: store.get(id) }, { status: 409 });
    if (e instanceof StoreBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
    log.error("task update failed", { id, error: (e as Error).message });
    return NextResponse.json({ error: writeError("The task's file", e) }, { status: 500 });
  }
}

/** Delete: the task and its comments move to content/.trash/tasks/ (restore
 *  from Tasks, Settings, Trash). */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return NextResponse.json({ error: "bad task id" }, { status: 400 });
  const store = taskStore();
  try {
    if (store.get(id)?.owner === "ai") return NextResponse.json({ error: AGENTS_TASK }, { status: 403 });
    const t = store.trash(id);
    invalidateLinkCache();
    log.info("task deleted", { id });
    return NextResponse.json({ deleted: t.id });
  } catch (e) {
    if (e instanceof TaskNotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
    log.error("task delete failed", { id, error: (e as Error).message });
    return NextResponse.json({ error: writeError("The task's file", e, "moved to the trash") }, { status: 500 });
  }
}
