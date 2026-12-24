// GET /api/tasks/:id/sessions — each session listed on the task: its title and where it ran, and what its copy-only resume command
// needs (errata E1, for the old panel): { sessions: { "<session id>": { agent, title?, unread?, where?, cwd?, cwdExists? } } },
// the agent ("claude" | "codex" | "antigravity") and the folder the Sessions page
// would `cd` to. A session whose transcript is not on this machine is left out,
// so the task shows no resume command for it.

import { NextResponse } from "next/server";
import { dashboardRequestError } from "@/lib/dashboard-request";
import { loadSessionDetail } from "@/lib/data/session-list";
import { sessionResumeInfo } from "@/lib/data/sessions";
import { taskStore } from "@/lib/data/tasks";

const ID = /^T-\d{4,}$/;
const MAX_SESSIONS = 10;

/** `unread`: its transcript can't be read, which is not the same as one without a title. */
async function titleOf(session: string): Promise<{ title?: string; unread?: true; where?: string }> {
  try {
    const { label, where } = (await loadSessionDetail(session)) as { label?: unknown; where: string };
    return { ...(typeof label === "string" && label ? { title: label } : {}), where };
  } catch {
    return { unread: true };
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const refusal = dashboardRequestError(req);
  if (refusal) return NextResponse.json({ error: refusal }, { status: 403 });
  const { id } = await params;
  if (!ID.test(id)) return NextResponse.json({ error: "bad task id" }, { status: 400 });
  const task = taskStore().get(id);
  if (!task) return NextResponse.json({ error: `no task ${id}` }, { status: 404 });
  const ids = (task.sessions ?? []).slice(-MAX_SESSIONS);
  const found = await Promise.all(ids.map(async (s) => [s, await sessionResumeInfo(s), await titleOf(s)] as const));
  return NextResponse.json({ sessions: Object.fromEntries(found.flatMap(([s, info, title]) => (info ? [[s, { ...info, ...title }]] : []))) });
}
