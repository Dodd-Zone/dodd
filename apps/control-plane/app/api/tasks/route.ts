// GET  /api/tasks — tasks, filtered: ?status=todo,doing &owner=ai &project= &label= &q= &open=1
// POST /api/tasks — create: { title, status?, owner?, project?, labels?, priority?,
//                   due?, scheduled?, estimate?, jira?, waiting_on?, links?, refs?, source?, body?,
//                   step?: "<roadmap>/<stream>:<step>", written into the roadmap once the task is there }.
//                   `stepError` in the answer: the task was made, the step not linked.
//
// Writes land on disk before the response (see @dodd/tasks). Validation
// errors come back as 400 { error, issues: [{ field, message }] }.

import { NextResponse } from "next/server";
import { TaskValidationError, compareTasks, isOpen, type Task } from "@dodd/tasks";
import { giveStep, isFreeStep } from "@/lib/data/free-steps";
import { labelChoices, projectChoices, taskStore } from "@/lib/data/tasks";
import { invalidateLinkCache } from "@/lib/links";
import { cantWrite, withoutPath } from "@/lib/data/read-error";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");

function matches(t: Task, sp: URLSearchParams): boolean {
  const list = (k: string) => (sp.get(k) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const statuses = list("status");
  if (statuses.length && !statuses.includes(t.status)) return false;
  if (sp.get("open") === "1" && !isOpen(t)) return false;
  const owner = sp.get("owner");
  if (owner && t.owner !== owner) return false;
  const project = sp.get("project");
  if (project && t.project !== project) return false;
  const label = sp.get("label");
  if (label && !(t.labels ?? []).includes(label)) return false;
  const q = (sp.get("q") ?? "").toLowerCase().trim();
  if (q && !`${t.id} ${t.title} ${t.body} ${(t.labels ?? []).join(" ")} ${t.project ?? ""}`.toLowerCase().includes(q)) return false;
  return true;
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const all = taskStore().list();
  const tasks = all.filter((t) => matches(t, sp)).sort(compareTasks);
  return NextResponse.json({ tasks, meta: { total: all.length, returned: tasks.length, projects: projectChoices(all), labels: labelChoices(all) } });
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const { body: text, step, ...fields } = body;
  try {
    if (step !== undefined && (typeof step !== "string" || !isFreeStep(step))) throw new TaskValidationError([{ field: "step", message: "This step is not free any more. Choose another one, or none." }]);
    const task = taskStore().create(fields, typeof text === "string" ? text : "");
    invalidateLinkCache(); // a new wiki-link target
    log.info("task created", { id: task.id });
    let stepError: string | undefined;
    if (step !== undefined) {
      try {
        giveStep(step as string, task.key ?? task.id);
      } catch (e) {
        const error = (e as Error).message;
        stepError = withoutPath(error); // the task stands: a second try would make another one
        log.error("step not linked", { id: task.id, error });
      }
    }
    return NextResponse.json({ ...task, ...(stepError ? { stepError } : {}) }, { status: 201 });
  } catch (e) {
    if (e instanceof TaskValidationError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
    log.error("task create failed", { error: (e as Error).message });
    return NextResponse.json({ error: cantWrite("The task's file", e) }, { status: 500 });
  }
}
