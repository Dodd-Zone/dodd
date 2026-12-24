// POST /api/tasks/projects — { key, name, description?, link?, color?, dropComments?, ifMtime? } add a
// project to the task settings ("Add project"). 400 with
// field issues for a bad or taken key or name: neither may be a key, a name or another name of a project that is there, or a
// task filed under it would have two. 422 with code "comments" as for PUT /api/tasks/settings; its mtime goes back as ifMtime.

import { NextResponse } from "next/server";
import { TaskSettingsCommentsError, TaskSettingsConflictError, TaskSettingsInvalidError } from "@dodd/tasks";
import { codeOf, inWords } from "@/lib/data/read-error";
import { taskStore } from "@/lib/data/tasks";
import { makeLogger } from "@/lib/logger";
import { nameClashes, type ProjectValues } from "@/lib/project-settings-form";

const log = makeLogger("tasks");
const NOTHING: ProjectValues = { name: "", description: null, status: null, color: null, aliases: [], defaultTab: null };
const refused = (issues: { field: string; message: string }[]) => NextResponse.json({ error: issues.map((i) => `${i.field}: ${i.message}`).join("; "), issues }, { status: 400 });

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const { dropComments, ifMtime, ...fields } = body;
  const input = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== "" && v !== null && v !== undefined));
  if (typeof input.key === "string") input.key = input.key.trim().toUpperCase();
  try {
    const others = taskStore().settings().projects;
    const taken = (["key", "name"] as const).flatMap((field) => {
      const value = input[field];
      return typeof value === "string" && value.trim() ? nameClashes(NOTHING, { name: value.trim() }, others).map(({ message }) => ({ field, message })) : [];
    });
    if (taken.length) return refused(taken);
    const project = taskStore().addProject(input, dropComments === true, typeof ifMtime === "number" ? ifMtime : undefined);
    log.info("project added", { key: project.key });
    return NextResponse.json(project, { status: 201 });
  } catch (e) {
    if (e instanceof TaskSettingsInvalidError) {
      // "projects.3.key" -> "key": the caller sent one project.
      const issues = e.issues.map((i) => ({ field: i.field.replace(/^projects\.\d+\.?/, "") || "project", message: i.message }));
      return refused(issues);
    }
    if (e instanceof TaskSettingsConflictError) return NextResponse.json({ error: "The task settings changed at the same moment; try again." }, { status: 409 });
    if (e instanceof TaskSettingsCommentsError) return NextResponse.json({ error: e.message, code: "comments", mtime: e.mtime }, { status: 422 });
    log.error("project add failed", { error: (e as Error).message });
    // The error's own words are for the log: those of the file system name a path of this computer and a code.
    const code = codeOf(e) ?? "";
    return NextResponse.json({ error: /^E[A-Z]+$/.test(code) ? inWords(`The list of projects (content/tasks/settings.yaml) can't be written (${code}). Check that it can be written to, then try again.`) : "An error inside Dodd stopped it. Try again; the log of the dashboard says more." }, { status: 500 });
  }
}
