import "server-only";

// Reads what GET /api/tasks/usage answers; the counting is @dodd/tasks' taskUsage. Nothing is written.

import fs from "node:fs";
import path from "node:path";
import { plainReason, taskUsage, type Task, type TaskUsage, type UnreadSource } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { taskStore } from "@/lib/data/tasks";

export function loadTaskUsage(): TaskUsage {
  const store = taskStore();
  const unread: UnreadSource[] = [];
  /** False when the folder is there and can't be listed: list() and the project reader don't say why. */
  const listable = (source: string, folder: string) => {
    try {
      fs.readdirSync(folder);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        unread.push({ source, reason: plainReason(error) });
        return false;
      }
    }
    return true;
  };
  // list() takes a folder it may not look into for an empty one.
  const tasks: Task[] | null = listable("content/tasks", store.dir) ? store.list() : null;
  listable("content/projects", path.join(CONTENT_ROOT, "projects"));
  return taskUsage(tasks, store.settings(), unread);
}
