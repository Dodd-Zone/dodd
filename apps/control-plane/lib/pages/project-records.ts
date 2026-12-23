// Where a record of a project opens. The project's tabs Tasks and Missions have no panel yet: until their lists stand there, one record opens
// on the page of all of them, which then shows only this project. Back, and closing the record, return to the project.
// Pinned by e2e/specs/38-project-page.spec.mjs.

const PLACES = { tasks: { param: "task", page: "/tasks" }, missions: { param: "mission", page: "/missions" } } as const;

export function recordHref(project: string, tab: keyof typeof PLACES, id: string, filters?: URLSearchParams): string {
  const { param, page } = PLACES[tab];
  const query = new URLSearchParams(filters);
  query.delete("tab");
  query.set("project", project);
  query.set(param, id);
  return `${page}?${query}`;
}

/** Where an address of the project that names a record leads: `?tab=tasks&task=T-0001`. null: it names none. */
export function namedRecord(project: string, query: URLSearchParams): string | null {
  const tab = query.get("tab");
  if (tab !== "tasks" && tab !== "missions") return null;
  const id = query.get(PLACES[tab].param);
  return id ? recordHref(project, tab, id, query) : null;
}
