import { projectTab } from "@/lib/pages/project-tab";
import type { TasksView } from "@/lib/pages/task-fields";
import { loadProjectTasks } from "./load";
import { TasksTab } from "./TasksTab";

export const tasks = projectTab<TasksView>({ id: "tasks", name: "Tasks", load: loadProjectTasks, Content: TasksTab, none: ({ rows }) => (rows.length ? null : "No tasks yet") });
