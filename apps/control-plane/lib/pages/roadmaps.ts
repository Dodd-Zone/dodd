// The loader of the Roadmaps list. A roadmap whose own file can't be read has no numbers to show, so it is named above the list
// instead of standing in it as "0 of 0".
// Pinned by scripts/roadmap-list.selftest.ts and scripts/page-reads.selftest.ts.

import type { RoadmapSummary } from "@dodd/roadmaps/types";
import { toRepair } from "@/lib/data/read-error";
import { loadRoadmaps } from "@/lib/data/roadmaps";
import { pageLoader, type PageError } from "./page-view";
import { whyUnread } from "./unread";

export type ListedRoadmap = Omit<RoadmapSummary, "error">;

/** The roadmaps that may be of any project: the page of a project names them, because its list can't. */
export const ofNobodyKnown = (rows: readonly ListedRoadmap[]): PageError[] =>
  rows.flatMap(({ slug, projectUnread }) => (projectUnread ? [{ name: slug, reason: "Whose roadmap it is isn't known: one of its files, or a mission it names, can't be read. Correct the file, then retry." }] : []));

export const loadRoadmapsPage = pageLoader("Roadmaps", { rows: [] as ListedRoadmap[] }, () => {
  // The steps take their state from their tasks, so both folders are read. The store's own error holds a path of this PC.
  const refused = whyUnread("roadmaps") ?? whyUnread("tasks");
  if (refused) throw new Error(refused);
  const all = loadRoadmaps();
  return {
    // The stream errors of a row are said in the same plain words; a project's page shows them.
    rows: all.filter((r) => !r.error).map((r) => (r.streamErrors ? { ...r, streamErrors: r.streamErrors.map((e) => ({ ...e, reason: toRepair(e.reason) })) } : r)),
    partial: all.flatMap(({ slug, error }) => (error ? [{ name: slug, reason: toRepair(error), item: true }] : [])),
  };
});
