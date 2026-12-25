// GET /api/tasks/settings — the task settings (projects, statuses, priorities)
//                           with the file's mtime, and the folders a project
//                           can link to.
// PUT /api/tasks/settings — { settings, ifMtime, ifIdentity, remap?, dropComments? } save them. remap
//   ({ statuses: { old: new }, priorities: {...}, projects: {...} }) says
//   where the tasks of a removed one go; without it they get the default
//   status, no priority or no project. Answers { settings, moved, movedBy,
//   notMoved, unlisted? }: saving again with the same remap moves what is in notMoved; unlisted says why the tasks could not be listed after the save. 409 when the file changed since ifMtime, or
//   when ifIdentity (the registered-project revision the form was read at) is
//   missing or no longer current, so a stale form cannot restore a retired project.
//   422 with code "comments" and the file's mtime when it would lose a person's comments: dropComments saves it all the same.

import { NextResponse } from "next/server";
import { TaskSettingsCommentsError, TaskSettingsConflictError, TaskSettingsInvalidError, type SettingsRemap } from "@dodd/tasks";
import { writeError } from "@/lib/data/read-error";
import { linkChoices, taskStore } from "@/lib/data/tasks";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");

export async function GET() {
  const readAt = new Date().toISOString();
  return NextResponse.json({ settings: taskStore().settings(), links: linkChoices(), readAt });
}

export async function PUT(req: Request) {
  let body: { settings?: unknown; ifMtime?: unknown; ifIdentity?: unknown; remap?: unknown; dropComments?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  const store = taskStore();
  try {
    const remap = (body.remap && typeof body.remap === "object" ? body.remap : {}) as SettingsRemap;
    const { settings, moved, movedBy, notMoved, unlisted } = store.saveSettings(body.settings, typeof body.ifMtime === "number" ? body.ifMtime : undefined, remap,
      typeof body.ifIdentity === "string" ? body.ifIdentity : "missing", body.dropComments === true);
    log.info("task settings saved", { projects: settings.projects.length, statuses: settings.statuses.length, moved, notMoved: notMoved.length, ...(unlisted ? { unlisted } : {}) });
    return NextResponse.json({ settings, moved, movedBy, notMoved, unlisted, readAt: new Date().toISOString() });
  } catch (e) {
    if (e instanceof TaskSettingsInvalidError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
    if (e instanceof TaskSettingsConflictError) return NextResponse.json({ error: "Nothing was saved: the settings changed meanwhile (another tab or an edit on disk). Read them again and make the change once more.", current: store.settings() }, { status: 409 });
    if (e instanceof TaskSettingsCommentsError) return NextResponse.json({ error: e.message, code: "comments", mtime: e.mtime }, { status: 422 });
    log.error("task settings save failed", { error: (e as Error).message });
    return NextResponse.json({ error: writeError("The file of the task settings", e) }, { status: 500 });
  }
}
