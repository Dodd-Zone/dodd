// The loader of the Task settings page (/tasks/settings): the settings, how many tasks use each status and priority, and what is in the trash.
// Each source fails by itself and is named; none of them looks empty when it can't be read.
// Pinned by scripts/task-settings-page.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { HEADER_TOO_LARGE } from "@dodd/core-lib/frontmatter";
import { plainReason } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { loadTaskUsage } from "@/lib/data/task-usage";
import { taskStore, trashedNotes } from "@/lib/data/tasks";
import { pageLoader, type PageError } from "./page-view";
import { NO_SETTINGS, type TrashedRecord } from "./task-settings-view";

const TRASH = ".trash";
/** A move to another folder leaves the time of the last change alone and sets this one, on Windows, too. */
const movedAt = (...at: string[]) => fs.statSync(path.join(CONTENT_ROOT, ...at)).ctime.toISOString();

/** Only a folder that was never made is empty. The store takes one that it may not look at for none. */
function hasSome(folder: string): boolean {
  try {
    return fs.readdirSync(path.join(CONTENT_ROOT, TRASH, folder)).length > 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** A task file that can't be read is among them, with a title that says so. */
const deletedTasks = (): TrashedRecord[] => (hasSome("tasks") ? taskStore().trashed() : [])
  .map((task) => ({ kind: "task", id: task.id, recordKey: task.key ?? task.id, title: task.title, deleted: movedAt(TRASH, "tasks", path.basename(task.path)) }));

/** A note that can't be read has no title, so it is named above the page and not in a row. */
function deletedNotes(unread: PageError[]): TrashedRecord[] {
  const { notes, skipped } = hasSome("inbox") ? trashedNotes() : { notes: [], skipped: [] };
  unread.push(...skipped.map(({ id, reason }) => ({ name: `content/${TRASH}/${id}`, reason: reason === HEADER_TOO_LARGE ? reason : plainReason(reason) })));
  return notes.map(({ id, title }) => ({ kind: "note", id, title, deleted: movedAt(TRASH, id) }));
}

export const loadTaskSettingsPage = pageLoader("Task settings", NO_SETTINGS, () => {
  const partial: PageError[] = [];
  const read = <T,>(name: string, from: () => T): T | null => {
    try {
      return from();
    } catch (error) {
      partial.push({ name, reason: plainReason(error) });
      return null;
    }
  };
  const readAt = new Date().toISOString();
  const settings = taskStore().settings();
  const usage = read("The number of tasks", loadTaskUsage);
  // The settings file has an alert of its own on the page.
  for (const { source, reason } of usage?.unread ?? []) if (source !== "content/tasks/settings.yaml") partial.push({ name: source, reason });
  const unread: PageError[] = [];
  const parts = [read("The deleted tasks", deletedTasks), read("The deleted notes", () => deletedNotes(unread))];
  partial.push(...unread);
  const found = parts.flatMap((part) => part ?? []);
  return {
    settings, readAt, usage, partial,
    // With nothing found, what can't be read may hold something.
    trash: !found.length && (parts.includes(null) || unread.length) ? null : found.sort((a, b) => b.deleted.localeCompare(a.deleted)),
  };
});
