// Where the investigation workbench lives and how old links reach it.
//
// v0.50 moved investigation triage under Missions (/missions/investigations).
// The files stay in content/vault/investigations/<slug>/README.md, so content
// links, backlinks and evidence paths are unchanged; only the dashboard route
// moved. The old routes (/investigations, /library/investigations) redirect
// here with every query parameter, so a saved bookmark opens the same view.
//
// Pure (no server-only imports): server pages, the data tier and the client use it.

export const INVESTIGATIONS_PATH = "/missions/investigations";

/** The workbench with one investigation selected. */
export function investigationHref(slug: string): string {
  return `${INVESTIGATIONS_PATH}?slug=${encodeURIComponent(slug)}`;
}

/** An old workbench route's query parameters -> the new route, every
 *  parameter kept in order (repeated keys too). */
export function legacyInvestigationsTarget(params: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) q.append(key, one);
  }
  const query = q.toString();
  return query ? `${INVESTIGATIONS_PATH}?${query}` : INVESTIGATIONS_PATH;
}

/** An investigation's triage state on the mission lifecycle, derived on read.
 *  Nothing is written back: the README keeps its own status word, and a triage
 *  write still stores open, active or resolved. No triage state maps to on-hold. */
export const MISSION_STATUS_OF_TRIAGE = {
  open: "draft",
  active: "active",
  resolved: "complete",
} as const satisfies Record<"open" | "active" | "resolved", string>;
