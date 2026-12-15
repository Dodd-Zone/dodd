import "server-only";

// The roadmaps behind the mission checkpoints: every roadmap, resolved once per
// request from the roadmap store's own cache (loadRoadmap watches the files).
// A roadmap that cannot be read is counted, not hidden: the inspector says that
// some checkpoints may be missing.

import { checkpointsBySlug, type Checkpoint } from "@/lib/mission-checkpoints";
import { loadRoadmap, loadRoadmaps } from "@/lib/data/roadmaps";
import type { ResolvedRoadmap } from "@dodd/roadmaps/types";

export function loadMissionCheckpoints(): { bySlug: Map<string, Checkpoint[]>; unreadable: number } {
  const roadmaps: ResolvedRoadmap[] = [];
  let unreadable = 0;
  try {
    for (const s of loadRoadmaps()) {
      let r: ResolvedRoadmap | null = null;
      try {
        r = loadRoadmap(s.slug);
      } catch {
        /* counted below */
      }
      if (!r || r.error) unreadable += 1;
      else roadmaps.push(r);
    }
  } catch {
    unreadable += 1;
  }
  return { bySlug: checkpointsBySlug(roadmaps), unreadable };
}
