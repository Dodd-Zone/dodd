// POST /api/tasks/projects — { key, name, description?, link?, color?, dropComments?, ifMtime? } add a
// project to the task settings ("Add project"), with the function that the MCP tool project_add calls, too. 400 with
// field issues for a bad or taken key or name, or a folder that is another project's. 422 with code "comments" as for
// PUT /api/tasks/settings; its mtime goes back as ifMtime.

import { NextResponse } from "next/server";
import { addProject } from "@dodd/project-context";
import { isLockFault, StoreBusyError, TaskSettingsCommentsError, TaskSettingsConflictError, TaskSettingsInvalidError } from "@dodd/tasks";
import { WORKSPACE_ROOT } from "@/lib/config";
import { codeOf, inWords, ofSystem } from "@/lib/data/read-error";
import { fromHome, typedFolder } from "@/lib/data/fs-browse";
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
  // With checkDir a folder that isn't there is asked about: 422 with code "folder". Without it, it is saved. "~/" is written out.
  const { checkDir } = body;
  delete body.checkDir;
  if (typeof body.dir === "string") {
    body.dir = fromHome(body.dir.trim().replace(/^"([^"]*)"$/, "$1"));
    const is = checkDir === true && body.dir ? typedFolder(body.dir as string) : null;
    if (is === "file") return NextResponse.json({ error: "This is a file. Choose a folder.", issues: [{ field: "dir", message: "This is a file. Choose a folder." }] }, { status: 400 });
    if (is === "missing") return NextResponse.json({ error: "This folder is not there.", code: "folder" }, { status: 422 });
  }
  const { dropComments, ifMtime, ...fields } = body;
  try {
    const project = addProject(taskStore(), WORKSPACE_ROOT, fields, { dropComments: dropComments === true, ifMtime: typeof ifMtime === "number" ? ifMtime : undefined });
    log.info("project added", { key: project.key });
    return NextResponse.json(project, { status: 201 });
  } catch (e) {
    if (e instanceof TaskSettingsInvalidError) return NextResponse.json({ error: e.issues.map((i) => `${i.field}: ${i.message}`).join("; "), issues: e.issues }, { status: 400 });
    if (e instanceof TaskSettingsConflictError || e instanceof StoreBusyError) return NextResponse.json({ error: "The task settings changed at the same moment; try again." }, { status: 409 });
    if (e instanceof TaskSettingsCommentsError) return NextResponse.json({ error: e.message, code: "comments", mtime: e.mtime }, { status: 422 });
    log.error("project add failed", { error: (e as Error).message });
    // The error's own words are for the log: those of the file system name a path of this computer and a code.
    const what = isLockFault(e) ? "Dodd's folder .dodd" : "The list of projects (content/tasks/settings.yaml)";
    return NextResponse.json({ error: ofSystem(e) || isLockFault(e) ? inWords(`${what} can't be written (${codeOf(e)}). Check that it can be written to, then try again.`) : "An error inside Dodd stopped it. Try again; the log of the dashboard says more." }, { status: 500 });
  }
}
