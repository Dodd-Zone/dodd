// POST /api/next-steps/task — { key } make a task from one open next step
// (Content health, "Make a task"). The step is looked up by its key, so the
// page sends only that: the text, heading and file stay on the server. The
// task's project is the mission, its notes link back to the file and quote
// the line, and its source is "next-step:<key> <file>". 409 when the step
// already has a task; 404 when the key matches no open step (it was edited
// or ticked since the page loaded).

import { NextResponse } from "next/server";
import { TaskValidationError } from "@dodd/tasks";
import { getNextSteps } from "@/lib/data/content-health";
import { taskStore } from "@/lib/data/tasks";
import { invalidateLinkCache } from "@/lib/links";
import { displayTitle, plainText } from "@/lib/format/display";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");

export async function POST(req: Request) {
  let body: { key?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const key = typeof body.key === "string" ? body.key : "";
  if (!/^[0-9a-f]{12}$/.test(key)) return NextResponse.json({ error: "key is a step key" }, { status: 400 });

  const report = await getNextSteps();
  for (const m of report.missions) {
    const step = m.steps.find((s) => s.key === key);
    if (!step) continue;
    if (step.taskId) return NextResponse.json({ error: `this step already has ${step.taskId}`, taskId: step.taskId }, { status: 409 });
    const missionTitle = displayTitle({ title: m.title, id: m.missionId ?? undefined, slug: m.mission });
    const where = `${missionTitle} (${step.sourceLabel === "README" ? "README" : step.sourceLabel})`;
    const link = `[[${step.sourceId.replace(/\.md$/i, "")}|${where.replace(/[\]|]/g, " ")}]]`;
    try {
      const task = taskStore().create(
        {
          title: plainText(step.text, 200) || "Next step",
          project: m.mission.slice(0, 120),
          source: `next-step:${step.key} ${step.sourceId}`.slice(0, 200),
        },
        `From an open next step in ${link}${step.heading ? `, under "${plainText(step.heading, 120)}"` : ""}:\n\n> ${step.text.trim()}\n`,
      );
      invalidateLinkCache();
      log.info("task from next step", { id: task.id, key });
      return NextResponse.json(task, { status: 201 });
    } catch (e) {
      if (e instanceof TaskValidationError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
      throw e;
    }
  }
  return NextResponse.json({ error: "no open step with this key (edited or ticked since the page loaded); reload" }, { status: 404 });
}
