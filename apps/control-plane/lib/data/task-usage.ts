import "server-only";

// Reads what GET /api/tasks/usage answers; the counting is @dodd/tasks' taskUsage. Nothing is written.

import fs from "node:fs";
import { plainReason, taskUsage, type Task, type TaskUsage, type UnreadSource } from "@dodd/tasks";
import { taskStore } from "@/lib/data/tasks";

export function loadTaskUsage(): TaskUsage {
  const store = taskStore();
  const unread: UnreadSource[] = [];
  let tasks: Task[] | null = [];
  try {
    // list() takes a folder it may not look into for an empty one.
    fs.readdirSync(store.dir);
    tasks = store.list();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      tasks = null;
      unread.push({ source: "content/tasks", reason: plainReason(error) });
    }
  }
  return taskUsage(tasks, store.settings(), unread);
}
