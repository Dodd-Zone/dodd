// The loader of the Roadmaps list. A roadmap whose own file can't be read has no numbers to show, so it is named above the list
// instead of standing in it as "0 of 0".
// Pinned by scripts/roadmap-list.selftest.ts and scripts/page-reads.selftest.ts.

import type { RoadmapSummary } from "@dodd/roadmaps/types";
import { loadRoadmaps } from "@/lib/data/roadmaps";
import { pageLoader } from "./page-view";

/** `project`: the key of its project. The core does not say it yet, so until then no roadmap has one. */
export type ListedRoadmap = Omit<RoadmapSummary, "error"> & { project?: string };

export const loadRoadmapsPage = pageLoader("Roadmaps", { rows: [] as ListedRoadmap[] }, () => {
  const all = loadRoadmaps();
  return {
    rows: all.filter((r) => !r.error),
    partial: all.flatMap(({ slug, error }) => (error ? [{ name: slug, reason: error.split("\n")[0]!, item: true }] : [])),
  };
});
