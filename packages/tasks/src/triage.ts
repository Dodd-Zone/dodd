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
// They are written down until the note has left (triage-unfinished.json), so the next call knows them and makes only what is missing.
// A note that can't be taken out of the inbox is said in `warning`: its tasks are there.

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { readToWrite } from "@dodd/core-lib/read-to-write";
import { stateDirOf } from "./activity.ts";
import { InboxNoteNotFoundError, archiveLocked, archivedIdFor, findTriaged, readNote, whyNotMoved } from "./inbox.ts";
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
  /** The note had already been triaged: no task was made, `tasks` are the ones it became then (those still on disk). */
  repeated?: boolean;
  /** The tasks are there, but the note is still in the inbox: why, as a sentence. `archivedAs` is where it goes once it can. */
  warning?: string;
}

/** The tasks that were made from a note while it could not leave the inbox, by the note: its id and the time it was captured, so a later note
 *  of the same name has its own. In the state folder, and only until the note has left. */
type Unfinished = Record<string, string[]>;
const unfinishedFile = (contentDir: string) => join(stateDirOf(contentDir), "triage-unfinished.json");

function readUnfinished(contentDir: string): Unfinished {
  try {
    return JSON.parse(readFileSync(unfinishedFile(contentDir), "utf8")) as Unfinished | null ?? {};
  } catch {
    return {};
  }
}

/** Whether it could be written. Without it the triage goes on, and only a second try would not know of the first one. */
function writeUnfinished(contentDir: string, now: Unfinished): boolean {
  try {
    if (Object.keys(now).length) writeFileAtomic(unfinishedFile(contentDir), JSON.stringify(now));
    else rmSync(unfinishedFile(contentDir), { force: true });
    return true;
  } catch {
    return false;
  }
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
    const unread: string[] = [];
    const done = e instanceof InboxNoteNotFoundError ? findTriaged(contentDir, noteId, unread) : null;
    if (!done) throw unread.length ? new InboxNoteNotFoundError(noteId, unread) : e;
    const tasks = done.became.flatMap((id) => store.get(id) ?? []);
    return { note: noteId, archivedAs: done.archivedAs, tasks, repeated: true };
  }
  const prepared = inputs.map((input, i) => {
    const fields: Record<string, unknown> = { ...input.fields, source: input.fields.source ?? archivedAs };
    try {
      store.validate(fields);
    } catch (e) {
      if (!(e instanceof TaskValidationError)) throw e;
      throw new TaskValidationError(e.issues.map((x) => ({ ...x, field: `tasks[${i}].${x.field}` })));
    }
    return { fields, body: input.body ?? "" };
  });
  // Before the first task: a note that is not UTF-8 can't leave the Inbox, and saved as UTF-8 it can count as another one.
  const raw = inputs.length ? readToWrite(join(contentDir, ...noteId.split("/")), `content/${noteId}`) : undefined;
  const unfinished = readUnfinished(contentDir);
  const own = `${noteId}@${String(readNote(contentDir, noteId).fields.captured ?? "")}`;
  // Emptied since its tasks were made, a note has lost its capture time, too: it is known by its name then.
  const note = raw === undefined || raw.trim() || own in unfinished ? own : Object.keys(unfinished).filter((k) => k.startsWith(`${noteId}@`)).at(-1) ?? own;
  const made = inputs.length ? (unfinished[note] ?? []).flatMap((id) => store.get(id) ?? []) : [];
  const missing = made.length >= inputs.length ? [] : prepared.filter(({ fields }) => !made.some((t) => t.title === String(fields.title).trim()));
  const tasks = [...made];
  let known = true;
  for (const p of missing) {
    tasks.push(store.create(p.fields, p.body));
    unfinished[note] = tasks.map((t) => t.id);
    known = writeUnfinished(contentDir, unfinished);
  }
  const result: TriageResult = { note: noteId, archivedAs, tasks, ...(made.length && !missing.length ? { repeated: true } : {}) };
  try {
    archiveLocked(contentDir, noteId, {
      to: archivedAs,
      became: tasks.map((t) => t.id),
      reason: tasks.length ? undefined : reason ?? "no task",
    }, raw);
  } catch (e) {
    if (!tasks.length) throw e;
    result.warning = `${whyNotMoved(e)} ${known ? "Process it again to finish: no second task is made." : "Archive or delete it there: processing it again would make a second task."}`;
    return result;
  }
  if (note in unfinished) {
    delete unfinished[note];
    writeUnfinished(contentDir, unfinished);
  }
  return result;
}
