import "server-only";

// The tasks that stand for Inbound items. The task's `source` is the only record (lib/inbound-task.ts): there is no
// second store. A file that can't be read is named, never taken for "no task yet".

import fs from "node:fs";
import path from "node:path";

import { findProject, settingsPath, type Task, type TaskStore } from "@dodd/tasks";

import { CONTENT_ROOT } from "@/lib/config";
import { taskStore } from "@/lib/data/tasks";
import { damagedMayBeAnItems, notesNameAnItem, oneLine, taskFromItem, tasksByItem, taskSourceOf, type InboundTask } from "@/lib/inbound-task";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbound");

/** A source of this step can't be read. The message holds no path of this PC. */
export class InboundUnreadableError extends Error {}

/** Only "not there" is empty. Every other failure means something is there and can't be read; ENOTDIR says that a
 *  file stands where a folder belongs. */
export const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

function requireReadable(look: () => unknown, message: string): void {
  try {
    look();
  } catch (error) {
    if (!isMissing(error)) throw new InboundUnreadableError(message);
  }
}

const tasksDir = () => path.join(CONTENT_ROOT, "tasks");
/** The store takes a folder it may not look at for an empty one, so look first. */
const requireTaskFolder = () => requireReadable(() => fs.readdirSync(tasksDir()), "The task folder can't be read.");

/** Why the task list may be missing an item's task, or undefined: a file that can't be read, or that lost its first
 *  "---", may be it. */
function hiddenIn(tasks: Task[]): string | undefined {
  const hiding = tasks.filter((t) => {
    if (!t.broken) return !t.source && !t.created && notesNameAnItem(t.body);
    try {
      return damagedMayBeAnItems(fs.readFileSync(path.join(CONTENT_ROOT, t.path), "utf8"));
    } catch {
      return true;
    }
  });
  if (!hiding.length) return undefined;
  const names = hiding.slice(0, 3).map((t) => `content/${t.path}`).join(", ");
  return hiding.length === 1 ? `A task file can't be read (${names}).` : `${hiding.length} task files can't be read (${names}${hiding.length > 3 ? ", …" : ""}).`;
}

const linkOf = (t: Task): InboundTask => ({ id: t.id, key: t.key ?? null, title: t.title, status: t.status, href: `/tasks?task=${t.id}` });

/** For the Inbound read: each row's task by item, in one pass over the task list. `unread` says why a null may be
 *  wrong. */
export function inboundTasks(): { of: (source: string, key: string) => InboundTask | null; unread?: string } {
  try {
    requireTaskFolder();
    const tasks = taskStore().list();
    const byItem = tasksByItem(tasks);
    const unread = hiddenIn(tasks);
    return {
      of: (source, key) => {
        const task = byItem.get(taskSourceOf(source, key));
        return task ? linkOf(task) : null;
      },
      ...(unread ? { unread } : {}),
    };
  } catch (error) {
    log.warn("the tasks of the items can't be read", { error: (error as Error).message });
    return { of: () => null, unread: error instanceof InboundUnreadableError ? error.message : "The tasks can't be read." };
  }
}

/** The store answers a damaged file with the defaults and an `error`; a task filed by those would land wrong. */
function requireSettings(store: TaskStore) {
  const message = "The task settings or a project manifest can't be read.";
  requireReadable(() => fs.readFileSync(settingsPath(CONTENT_ROOT)), message);
  let settings: ReturnType<TaskStore["settings"]>;
  try {
    settings = store.settings();
  } catch {
    throw new InboundUnreadableError(message);
  }
  if (settings.error) throw new InboundUnreadableError(message);
  return settings;
}

/** The item's task, made now when there is none. Throws InboundUnreadableError, the store's StoreBusyError or
 *  TaskValidationError; then nothing was written. */
export function promoteItem(item: { source: string; key: string; label: string; row: unknown; title?: string; project?: string }) {
  requireTaskFolder(); // first: the settings and the store both lie in it, and would not name a file in its place
  const store = taskStore();
  const settings = requireSettings(store);
  const { input, body } = taskFromItem(item);
  // The page's project as sent; else the item's own, when Dodd knows it.
  const row = (item.row ?? {}) as { project?: unknown; meta?: { project?: unknown } };
  const own = oneLine(row.project ?? row.meta?.project);
  const named = item.project ?? own;
  const known = named ? findProject(settings, named) : undefined;
  const closed = settings.manifestIssues?.invalid.map((i) => i.file) ?? [];
  if (named && !known && closed.length) {
    throw new InboundUnreadableError(`A project file can't be read (${closed.slice(0, 3).join(", ")}), so the item's project can't be looked up.`);
  }
  const project = item.project ?? known?.key;
  const { task, created } = store.createUnless((tasks) => {
    const found = tasksByItem(tasks).get(input.source);
    const hidden = found ? undefined : hiddenIn(tasks);
    if (hidden) throw new InboundUnreadableError(`${hidden} Repair it first: it may already be this item's task.`);
    return found;
  }, { ...input, ...(project ? { project } : {}) }, body);
  const { status: _status, ...link } = linkOf(task);
  return { task: link, created };
}
