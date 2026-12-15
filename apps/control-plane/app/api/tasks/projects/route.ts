// POST /api/tasks/projects — { key, name, description?, link?, color? } add a
// project to the task settings (the project picker's "Add project"). 400 with
// field issues for a bad or taken key or name.

import { NextResponse } from "next/server";
import { TaskSettingsConflictError, TaskSettingsInvalidError } from "@dodd/tasks";
import { taskStore } from "@/lib/data/tasks";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const input = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== "" && v !== null && v !== undefined));
  if (typeof input.key === "string") input.key = input.key.trim().toUpperCase();
  try {
    const project = taskStore().addProject(input);
    log.info("project added", { key: project.key });
    return NextResponse.json(project, { status: 201 });
  } catch (e) {
    if (e instanceof TaskSettingsInvalidError) {
      // "projects.3.key" -> "key": the caller sent one project.
      const issues = e.issues.map((i) => ({ field: i.field.replace(/^projects\.\d+\.?/, "") || "project", message: i.message }));
      return NextResponse.json({ error: issues.map((i) => `${i.field}: ${i.message}`).join("; "), issues }, { status: 400 });
    }
    if (e instanceof TaskSettingsConflictError) return NextResponse.json({ error: "The task settings changed at the same moment; try again." }, { status: 409 });
    log.error("project add failed", { error: (e as Error).message });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
