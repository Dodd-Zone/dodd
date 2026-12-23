// GET  /api/decisions — questions waiting for the user (?all=1 for answered too), newest first;
//      `not_read` ({ id, reason }) names questions whose files can't be read, and is absent when there are none
// POST /api/decisions — ask one: { question, options: [2..6], allow_other?, context?, references?: [paths], sessions?: [ids], asked_by: { kind: task|job|session, ref } }
// One JSON file per question under .dodd/decisions/, on disk before the response.

import { NextResponse } from "next/server";
import { TaskValidationError, askDecision, readDecisions, taskResolver } from "@dodd/tasks";
import { STATE_ROOT } from "@/lib/config";
import { taskStore } from "@/lib/data/tasks";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("decisions");

export async function GET(req: Request) {
  const all = new URL(req.url).searchParams.get("all") === "1";
  const { decisions, unread } = readDecisions(STATE_ROOT, all ? {} : { open: true });
  const not_read = unread.map(({ id, reason }) => ({ id, reason }));
  return NextResponse.json({ decisions, ...(not_read.length ? { not_read } : {}) });
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  try {
    // A task's question is bound to the task its ref names now (task_id).
    const q = askDecision(STATE_ROOT, body, { resolveTask: taskResolver(taskStore()) });
    log.info("asked", { id: q.id, by: `${q.asked_by.kind}:${q.asked_by.ref}` });
    return NextResponse.json(q, { status: 201 });
  } catch (e) {
    if (e instanceof TaskValidationError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
    throw e;
  }
}
