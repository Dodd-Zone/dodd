// What waits on the owner, across roadmaps, for the Roadmaps list ("Waiting on you", Q94).
// Pure (no server-only imports) so the list component and its self-test can use it.

import type { ResolvedRoadmap, RoadmapSummary } from "@dodd/roadmaps/types";
import { countsAsWaiting } from "@dodd/roadmaps/waiting";

export interface RoadmapWaitingRow {
  slug: string;
  roadmapTitle: string;
  kind: "action" | "decision";
  title: string;
  streamId?: string;
  streamTitle?: string;
  /** The linked Dodd task's key, shown as the row's lead. */
  taskKey?: string;
}

/** Waiting items of every roadmap that has some, most recently touched roadmap first, leaving out complete and
 *  archived ones (countsAsWaiting, as the heading and the brief do); the loader passes each roadmap's resolved
 *  copy (or null when it could not be read). */
export function waitingRows(summaries: RoadmapSummary[], load: (slug: string) => ResolvedRoadmap | null): RoadmapWaitingRow[] {
  const rows: RoadmapWaitingRow[] = [];
  const asked = new Set<string>(); // a question on a task two roadmaps use is listed once, under the more recent one
  for (const s of [...summaries].sort((a, b) => b.mtime - a.mtime)) {
    if (!s.waitingCount || !countsAsWaiting(s)) continue;
    const full = load(s.slug);
    for (const w of full?.waitingOnOwner ?? []) {
      if (w.decisionId && asked.has(w.decisionId)) continue;
      if (w.decisionId) asked.add(w.decisionId);
      rows.push({ slug: s.slug, roadmapTitle: s.title, kind: w.kind, title: w.title, streamId: w.streamId, streamTitle: w.streamTitle, taskKey: w.taskKey });
    }
  }
  return rows;
}
