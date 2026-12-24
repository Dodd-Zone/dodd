import { projectTab } from "@/lib/pages/project-tab";
import type { TasksView } from "@/lib/pages/task-fields";
import { loadTasksTab } from "./load";
import { TasksTab } from "./TasksTab";

export const tasks = projectTab<TasksView>({ id: "tasks", name: "Tasks", load: loadTasksTab, List: TasksTab });
