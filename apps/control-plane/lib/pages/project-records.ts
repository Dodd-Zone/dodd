// The records that open inside a project's page, beside its tab: `?tab=tasks&task=T-0001` (components/projects/ProjectRecords.tsx).

/** The tabs with room for one. The others bring their own panel, or hold none. */
export const RECORD_TABS: ReadonlySet<string> = new Set(["overview", "tasks", "missions"]);
/** What names one in the address. */
export const PROJECT_RECORDS: readonly string[] = ["task", "mission"];

/** Which of them an address of another page opens, as in the rows of the Feed. null: that page stays its own. */
export function recordAt(href: string | null): { kind: "task" | "mission"; id: string } | null {
  const [, task, mission] = /^(?:\/tasks\?task=([^&#]+)|\/missions\/([^/?#]+))$/.exec(href ?? "") ?? [];
  return task ? { kind: "task", id: decodeURIComponent(task) } : mission ? { kind: "mission", id: decodeURIComponent(mission) } : null;
}
