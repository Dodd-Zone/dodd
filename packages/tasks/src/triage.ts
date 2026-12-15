// Turning one brain-dump note into tasks, in one call: every proposed task is
// validated before anything is written, so a bad field creates nothing; then
// the tasks are created with the note's archived path as their source, and the
// note moves to inbox/triaged/ naming the tasks it became.
//
// Repeating the call for a note that was already triaged changes nothing and
// returns the tasks it became (`repeated`), so a double submit, a retry after a
// lost reply or a second agent never makes the task twice. A note that was
// archived without a task is not found: that call fails as before.
//
// Not atomic across files: if a write fails half way, the tasks already made
// stay and the note stays in the inbox, so it is triaged again rather than lost.

import { stateDirOf } from "./activity.ts";
import { InboxNoteNotFoundError, archiveNote, archivedIdFor, findTriaged } from "./inbox.ts";
import { TaskValidationError, type Task } from "./schema.ts";
import type { TaskStore } from "./store.ts";
import { withStoreWrite } from "./write-lock.ts";

export interface TriageTaskInput {
  /** Task fields, as for create (title, owner, project, labels, due, ...). */
  fields: Record<string, unknown>;
  /** Body: notes, a checklist, and for owner ai a "## Brief" section. */
  body?: string;
}

export interface TriageResult {
  note: string;
  archivedAs: string;
  tasks: Task[];
  /** The note had already been triaged: nothing was written, `tasks` are the ones it became then (those still on disk). */
  repeated?: boolean;
}

/** One triage at a time per workspace, across processes (the dashboard, the MCP server, a second dashboard):
 *  the check for a note that is already gone, the task writes and the archive run under the task write
 *  lock, so a second caller waits, finds the note triaged and gets `repeated`. A lock held too long
 *  fails that caller with StoreBusyError; nothing was written. */
export function triageNote(
  store: TaskStore,
  contentDir: string,
  noteId: string,
  inputs: TriageTaskInput[],
  reason?: string,
): TriageResult {
  return withStoreWrite(stateDirOf(contentDir), "task", () => triageLocked(store, contentDir, noteId, inputs, reason));
}

function triageLocked(store: TaskStore, contentDir: string, noteId: string, inputs: TriageTaskInput[], reason?: string): TriageResult {
  let archivedAs: string;
  try {
    archivedAs = archivedIdFor(contentDir, noteId);
  } catch (e) {
    const done = e instanceof InboxNoteNotFoundError ? findTriaged(contentDir, noteId) : null;
    if (!done) throw e;
    const tasks = done.became.flatMap((id) => store.get(id) ?? []);
    return { note: noteId, archivedAs: done.archivedAs, tasks, repeated: true };
  }
  const prepared = inputs.map((input, i) => {
    const fields = { ...input.fields, source: input.fields.source ?? archivedAs };
    try {
      store.validate(fields);
    } catch (e) {
      if (!(e instanceof TaskValidationError)) throw e;
      throw new TaskValidationError(e.issues.map((x) => ({ ...x, field: `tasks[${i}].${x.field}` })));
    }
    return { fields, body: input.body ?? "" };
  });
  const tasks = prepared.map((p) => store.create(p.fields, p.body));
  archiveNote(contentDir, noteId, {
    to: archivedAs,
    became: tasks.map((t) => t.id),
    reason: tasks.length ? undefined : reason ?? "no task",
  });
  return { note: noteId, archivedAs, tasks };
}
