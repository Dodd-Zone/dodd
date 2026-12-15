// The brief's one roadmap line, shared by the dashboard's /api/brief and the
// MCP server's files-only dodd_brief, so both say the same thing.

import type { RoadmapSummary } from "./types.ts";

/** "Roadmaps: 2 active, 1 step ready, 3 waiting on you, 1 drift -> /roadmaps", or "" with no active roadmap. */
export function roadmapsBriefLine(summaries: readonly RoadmapSummary[]): string {
  const active = summaries.filter((r) => r.status !== "complete" && r.status !== "archived");
  if (!active.length) return "";
  const waiting = active.reduce((acc, r) => acc + r.waitingCount, 0);
  const drift = active.reduce((acc, r) => acc + r.driftCount, 0);
  const ready = active.reduce((acc, r) => acc + r.readyCount, 0);
  const parts = [
    `${active.length} active`,
    ready ? `${ready} step${ready === 1 ? "" : "s"} ready` : "",
    waiting ? `${waiting} waiting on you` : "",
    drift ? `${drift} drift` : "",
  ].filter(Boolean);
  return `Roadmaps: ${parts.join(", ")} -> /roadmaps`;
}
