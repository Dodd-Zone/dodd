// GET  /api/tasks/:id/comments — the task's comments, oldest first
// POST /api/tasks/:id/comments — { text, session? } add one
//
// Who wrote it: the dashboard's own page sends an Origin header naming this
// dashboard, so that is "me". Anything else (curl, a script, an agent) is an
// agent: named by the x-dodd-actor header, or "api". The MCP server writes
// comments itself and names its agent (see services/mcp).

import { NextResponse } from "next/server";
import { CommentInvalidError, StoreBusyError, TaskNotFoundError, addComment, deliverTaskAnswersFor, listComments, type CommentAuthor } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { taskStore } from "@/lib/data/tasks";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");
const ID = /^T-\d{4,}$/;

function authorOf(req: Request): CommentAuthor {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (origin && host) {
    try {
      if (new URL(origin).host === host) return { kind: "me", name: "me" };
    } catch {
      /* not a URL: not the dashboard */
    }
  }
  const actor = (req.headers.get("x-dodd-actor") ?? "").trim();
  return { kind: "agent", name: actor || "api" };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return NextResponse.json({ error: "bad task id" }, { status: 400 });
  try {
    // Deliver this task's pending answers and repair any damaged answer record
    // first; a failure leaves them pending and never hides the comments.
    deliverTaskAnswersFor({ stateDir: STATE_ROOT, contentDir: CONTENT_ROOT }, id);
  } catch (e) {
    log.warn("answer delivery failed", { id, error: (e as Error).message });
  }
  return NextResponse.json({ comments: listComments(CONTENT_ROOT, id) });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return NextResponse.json({ error: "bad task id" }, { status: 400 });
  let body: { text?: unknown; session?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const author = authorOf(req);
  try {
    const comment = addComment(taskStore(), CONTENT_ROOT, STATE_ROOT, id, {
      text: typeof body.text === "string" ? body.text : "",
      author,
      session: typeof body.session === "string" ? body.session : undefined,
    });
    log.info("comment added", { id, author: author.name });
    return NextResponse.json(comment, { status: 201 });
  } catch (e) {
    if (e instanceof TaskNotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
    if (e instanceof CommentInvalidError) return NextResponse.json({ error: e.message }, { status: 400 });
    if (e instanceof StoreBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
    throw e;
  }
}
