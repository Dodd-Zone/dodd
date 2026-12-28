import "server-only";

// Server side of the Tasks page and API. The files in content/tasks/ are the
// truth: list() checks each one on every call and reads it again when it changed,
// and every write lands on disk (atomically) before it returns, so a dashboard
// crash cannot lose a task.

import {
  openTaskStore,
  loadTaskSettings,
  readNotes,
  isOpen,
  projectChoices as projectChoicesIn,
  linkChoices as linkChoicesIn,
  readTrashedNotes,
  tasksBySession,
  missionsBySession,
  dismissedSessions,
  type SessionTracking,
  type Task,
} from "@dodd/tasks";
import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import { SESSION_TOPS } from "@dodd/lessons/session-roots";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { reuseWhileRootsUnchanged, reuseWhileUnchanged } from "@/lib/content-watch";
import { dateInZone, validZone } from "@/lib/zone-time";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("tasks");

export { labelChoices } from "@dodd/tasks";

export function linkChoices() {
  return linkChoicesIn(CONTENT_ROOT);
}

/** The notes in the trash, and the files there that can't be read. */
export function trashedNotes() {
  return readTrashedNotes(CONTENT_ROOT);
}

export function taskStore() {
  return openTaskStore({ contentDir: CONTENT_ROOT, stateDir: STATE_ROOT });
}

/** Every task for the parts of one page: they show the same read, so nobody may change it. The next request reads again, as does every call
 *  outside a page. Not for what is kept for later requests (it would be older than its dates say), nor for what decides about a write. */
export const tasksOfPage = cache((): Task[] => taskStore().list());

/** The readable brain-dump notes, newest first, and the files skipped because they could not be read (@dodd/tasks readNotes). */
export function inboxNotesChecked() {
  return readNotes(CONTENT_ROOT);
}

export function inboxNotes() {
  return inboxNotesChecked().notes;
}

/** The workspace's calendar date (YYYY-MM-DD on the machine that holds the workspace), for every count that
 *  depends on today. Overview computes with it, and Tasks hands it to the browser (lib/pages/tasks.ts) rather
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

/** What the projects of the settings are called, by key, where that is not the key itself. None where the settings can't be read: the
 *  root layout asks, and the pages that need the settings say what is wrong with them. */
export function projectNames(): Record<string, string> {
  return reuseWhileUnchanged("project-names", [CONTENT_ROOT], () => {
    try {
      return Object.fromEntries(loadTaskSettings(CONTENT_ROOT).projects.filter((p) => p.name && p.name !== p.key).map((p) => [p.key, p.name]));
    } catch (error) {
      log.warn("the names of the projects can't be read", { error: (error as Error).message });
      return {};
    }
  });
}

/** Projects to offer: the settings' projects, then names only on tasks (see @dodd/tasks projectChoices). */
export function projectChoices(tasks: Task[]) {
  return projectChoicesIn(CONTENT_ROOT, tasks);
}

export function openTasks(): Task[] {
  return taskStore().list().filter(isOpen);
}

/** The numbers a processing result reports (frame 0116, errata E5): what is left in the brain dump and how
 *  many tasks are open, read after the change. Reading them again after a repeat gives the same numbers. */
export function processingCounts(): { inbox: number; openTasks: number } {
  return { inbox: inboxNotes().length, openTasks: openTasks().length };
}

/** Which sessions belong to a task, a mission log, or were dismissed. */
export function sessionTracking(tasks: Task[] = taskStore().list()): SessionTracking & { logsUnread: boolean; unreadLogs: string[] } {
  // Reading every session log is the slow part; it is reused until something
  // under missions/ changes (lib/content-watch.ts). Only the folders that
  // exist are watched: a missing one would turn the reuse off. A read that
  // could not look everywhere is not reused.
  const logs = reuseWhileRootsUnchanged(
    "missions-by-session",
    SESSION_TOPS.map((d) => path.join(CONTENT_ROOT, d)).filter((d) => fs.existsSync(d)),
    () => {
      const unread = new Set<string>();
      const missions = missionsBySession(CONTENT_ROOT, (rel) => unread.add(rel));
      return { missions, unread: [...unread] };
    },
    (found) => !found.unread.length,
  );
  return { tasks: tasksBySession(tasks), missions: logs.missions, logsUnread: logs.unread.length > 0, unreadLogs: logs.unread, dismissed: dismissedSessions(STATE_ROOT) };
}
