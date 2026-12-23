import "server-only";

// Server side of the Tasks page and API. The files in content/tasks/ are the
// truth: list() checks each one on every call and reads it again when it changed,
// and every write lands on disk (atomically) before it returns, so a dashboard
// crash cannot lose a task.

import {
  openTaskStore,
  readNotes,
  findTriaged,
  isOpen,
  projectChoices as projectChoicesIn,
  linkChoices as linkChoicesIn,
  trashedNotes as trashedNotesIn,
  tasksBySession,
  missionsBySession,
  dismissedSessions,
  type SessionTracking,
  type Task,
} from "@dodd/tasks";
import fs from "node:fs";
import path from "node:path";
import { SESSION_TOPS } from "@dodd/lessons/session-roots";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { reuseWhileUnchanged } from "@/lib/content-watch";
import { dateInZone, validZone } from "@/lib/zone-time";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");

export { labelChoices } from "@dodd/tasks";

export function linkChoices() {
  return linkChoicesIn(CONTENT_ROOT);
}

export function trashedNotes() {
  return trashedNotesIn(CONTENT_ROOT);
}

export function taskStore() {
  return openTaskStore({ contentDir: CONTENT_ROOT, stateDir: STATE_ROOT });
}

/** The readable brain-dump notes, newest first, and the files skipped because they could not be read (@dodd/tasks readNotes). */
export function inboxNotesChecked() {
  return readNotes(CONTENT_ROOT);
}

export function inboxNotes() {
  return inboxNotesChecked().notes;
}

/** The workspace's calendar date (YYYY-MM-DD on the machine that holds the workspace), for every count that
 *  depends on today. Today computes with it, and Tasks hands it to the browser (TasksPageData.today) rather
 *  than reading the browser's clock, so both pages count overdue and due today against the same day even
 *  when the dashboard is opened from another time zone. */
export function workspaceToday(): string {
  return dateInZone(new Date(), workspaceTimeZone());
}

/** The workspace machine's IANA time zone: the zone workspaceToday() counts in. The root layout hands it to the
 *  browser (components/shell/WorkspaceClock.tsx) for the same day and for capture and session times. */
export function workspaceTimeZone(): string {
  // The process's zone does not change while it runs (nothing here sets TZ): resolve and check it once.
  if (resolvedZone) return resolvedZone;
  // An unreadable TZ ("garbage", "UTC+4") makes Node report "Etc/Unknown" and keep local time in UTC: say so,
  // once per process, so the owner can see why the dashboard's day is UTC's.
  const reported = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone = validZone(reported);
  if (!zone) log.warn("the time zone cannot be read (check TZ); counting days and times in UTC", { TZ: process.env.TZ ?? null, reported });
  return (resolvedZone = zone ?? "UTC");
}
let resolvedZone: string | undefined;

/** Projects to offer: the settings' projects, then names only on tasks (see @dodd/tasks projectChoices). */
export function projectChoices(tasks: Task[]) {
  return projectChoicesIn(CONTENT_ROOT, tasks);
}

export function openTasks(): Task[] {
  return taskStore().list().filter(isOpen);
}

/** A note that was already processed into tasks, for the Inbox to show its result again after a reload or from a
 *  stale link (frame 0116, errata E5): the tasks it became (those since deleted are left out), or null when the
 *  note was never processed (or was only archived). Reads; writes nothing. */
export function processedNote(noteId: string): { note: string; archivedAs: string; tasks: { id: string; key?: string; title: string }[]; counts: { inbox: number; openTasks: number } } | null {
  let found: ReturnType<typeof findTriaged>;
  try {
    found = findTriaged(CONTENT_ROOT, noteId);
  } catch {
    return null;
  }
  if (!found) return null;
  const store = taskStore();
  const tasks = found.became.flatMap((id) => store.get(id) ?? []).map((t) => ({ id: t.id, key: t.key, title: t.title }));
  return { note: noteId, archivedAs: found.archivedAs, tasks, counts: processingCounts() };
}

/** The numbers a processing result reports (frame 0116, errata E5): what is left in the brain dump and how
 *  many tasks are open, read after the change. Reading them again after a repeat gives the same numbers. */
export function processingCounts(): { inbox: number; openTasks: number } {
  return { inbox: inboxNotes().length, openTasks: openTasks().length };
}

/** Which sessions belong to a task, a mission log, or were dismissed. */
export function sessionTracking(tasks: Task[] = taskStore().list()): SessionTracking & { logsUnread: boolean } {
  // Reading every session log is the slow part; it is reused until something
  // under missions/ changes (lib/content-watch.ts). Only the folders that
  // exist are watched: a missing one would turn the reuse off. A read that
  // could not look everywhere is not reused.
  const logs = reuseWhileUnchanged(
    "missions-by-session",
    SESSION_TOPS.map((d) => path.join(CONTENT_ROOT, d)).filter((d) => fs.existsSync(d)),
    () => {
      let unread = false;
      const missions = missionsBySession(CONTENT_ROOT, () => (unread = true));
      return { missions, unread };
    },
    (found) => !found.unread,
  );
  return { tasks: tasksBySession(tasks), missions: logs.missions, logsUnread: logs.unread, dismissed: dismissedSessions(STATE_ROOT) };
}
