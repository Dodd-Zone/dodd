// The tasks that /tasks lists at an address, old or new: the page's own redirect, address and filters (app/tasks/page.tsx), without drawing it.
import type { ProjectChoice, Task } from "@dodd/tasks";
import { DEFAULT_SETTINGS, labelChoices } from "@dodd/tasks";
import { readFilters } from "../../lib/filter-params.ts";
import { tasksRedirect } from "../../lib/old-addresses.ts";
import { matching, specOf } from "../../lib/pages/list-spec.ts";
import { taskFields } from "../../lib/pages/task-fields.ts";

export function tasksAt(href: string, rows: Task[], today: string, projects: ProjectChoice[] = [], statuses = DEFAULT_SETTINGS.statuses): Task[] {
  const query = new URL(tasksRedirect(new URL(href, "http://x").searchParams, statuses) ?? href, "http://x").searchParams;
  const { priorities } = DEFAULT_SETTINGS;
  const fields = taskFields({ rows, today, timeZone: "UTC", statuses, priorities, projects, labels: labelChoices(rows), chips: {}, problems: [] }, query.get("view") === "board");
  return matching(fields, readFilters(specOf(fields), query), rows);
}
