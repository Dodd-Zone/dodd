// The brief's one roadmap line, shared by the dashboard's /api/brief and the
// MCP server's files-only dodd_brief, so both say the same thing.

import type { RoadmapSummary } from "./types.ts";
import { countsAsWaiting, sumWaiting } from "./waiting.ts";

/** "Roadmaps: 2 active, 1 stalled (2026-q4), 1 step ready, 3 waiting on you (/review), 1 drift -> /roadmaps", or "" with no
 *  active roadmap. The first two stalled ones are named. */
export function roadmapsBriefLine(summaries: readonly RoadmapSummary[]): string {
  const active = summaries.filter(countsAsWaiting);
  if (!active.length) return "";
  const waiting = sumWaiting(active).total;
  const drift = active.reduce((acc, r) => acc + r.driftCount, 0);
  const ready = active.reduce((acc, r) => acc + r.readyCount, 0);
  const stalled = active.filter((r) => r.stalledSince).map((r) => r.slug);
  const parts = [
    `${active.length} active`,
    stalled.length ? `${stalled.length} stalled (${stalled.slice(0, 2).join(", ")}${stalled.length > 2 ? ", …" : ""})` : "",
    ready ? `${ready} step${ready === 1 ? "" : "s"} ready` : "",
    waiting ? `${waiting} waiting on you (/review)` : "",
    drift ? `${drift} drift` : "",
  ].filter(Boolean);
  return `Roadmaps: ${parts.join(", ")} -> /roadmaps`;
}
