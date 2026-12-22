// Old Tasks addresses and the ones the rebuilt page reads (page-specs, section
// 2.1). A pure table: nothing calls it yet, because today's Tasks page still
// reads the old parameters. The rebuild of that page switches it on.

import type { WorkScope } from "@dodd/tasks/selectors";

/**
 * What each old `scope=` says in the new address. Section 2.1 names open, overdue
 * and ready; the rest are the other work scopes that links use today, with the
 * built-in status ids. "planned" has no filter of its own and shows the open tasks.
 */
export const SCOPE_REDIRECTS: Record<WorkScope, Partial<Record<"due" | "owner" | "status", string>>> = {
  open: {},
  overdue: { due: "overdue" },
  ready: { owner: "agent", status: "todo" },
  "overdue-ready": { due: "overdue", owner: "agent", status: "todo" },
  "overdue-workable": { due: "overdue" },
  "due-today": { due: "today" },
  "due-week": { due: "week" },
  "in-progress": { status: "doing" },
  waiting: { status: "waiting" },
  blocked: { status: "blocked" },
  planned: {},
};

/** The new address for an old Tasks query, or null when it needs no change. Other parameters are kept. */
export function tasksRedirect(query: string | URLSearchParams): string | null {
  const q = new URLSearchParams(query);
  const before = q.toString();
  const view = q.get("view");
  const scope = q.get("scope") ?? "";
  const show = q.get("show");
  const unfiled = q.get("unfiled");
  for (const name of ["scope", "show", "unfiled"]) q.delete(name);

  // show=: the list's finished or everything. A scope decides it instead, as on today's page.
  if (show === "done" || show === "all") q.set("status", show);
  if (Object.hasOwn(SCOPE_REDIRECTS, scope)) {
    q.delete("status");
    for (const [name, value] of Object.entries(SCOPE_REDIRECTS[scope as WorkScope])) q.set(name, value);
  }
  // view=: Today and Week become due filters on the list, which is the default.
  if (view === "today" || view === "week" || view === "list") q.delete("view");
  if ((view === "today" || view === "week") && !q.has("due")) q.set("due", view);
  if (unfiled === "1") q.set("project", "none");
  if (q.get("owner") === "ai") q.set("owner", "agent");

  const after = q.toString();
  if (after === before) return null;
  return after ? `/tasks?${after}` : "/tasks";
}
