// The records that open inside a project's page, beside its tab: `?tab=tasks&task=T-0001` (components/projects/ProjectRecords.tsx).

/** What names one in the address. */
export const PROJECT_RECORDS: readonly string[] = ["task", "mission"];

/** The address as far as it says which page of the project it is. An open record is no other page, and neither is the form in which a source of
 *  Context is read (`view`), which the page changes by itself: what stands there from before stays with both. */
export function pageAddress(query: URLSearchParams): string {
  const at = new URLSearchParams(query);
  for (const name of [...PROJECT_RECORDS, ...(at.get("tab") === "context" ? ["view"] : [])]) at.delete(name);
  return at.toString();
}

/** Which of them an address of another page opens, as in the rows of the Feed. null: that page stays its own. */
export function recordAt(href: string | null): { kind: "task" | "mission"; id: string } | null {
  const [, task, mission] = /^(?:\/tasks\?task=([^&#]+)|\/missions\/([^/?#]+))$/.exec(href ?? "") ?? [];
  return task ? { kind: "task", id: decodeURIComponent(task) } : mission ? { kind: "mission", id: decodeURIComponent(mission) } : null;
}
