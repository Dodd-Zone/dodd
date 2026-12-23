// What a new task can be linked to. Asked when the dialog opens, as reading every roadmap takes a moment.
// Pinned by scripts/task-create.selftest.ts.

import { freeSteps, type FreeStep } from "@/lib/data/free-steps";
import { readMissions } from "@/lib/data/missions";
import { cantRead } from "@/lib/data/read-error";
import { pageLoader, type PageError } from "./page-view";

export interface TaskLinks {
  missions: { slug: string; title: string }[];
  steps: FreeStep[];
}

/** One source that can't be read leaves the other one as it is. */
function part<T>(folder: string, partial: PageError[], read: () => T[]): T[] {
  try {
    return read();
  } catch (err) {
    partial.push({ name: `content/${folder}`, reason: cantRead(folder, err).replace("the file", "the folder") });
    return [];
  }
}

export const loadTaskLinks = pageLoader<TaskLinks, []>("Missions and roadmaps", { missions: [], steps: [] }, () => {
  const partial: PageError[] = [];
  return {
    missions: part("missions", partial, () => readMissions(partial).filter((m) => m.status !== "archived").map(({ slug, title }) => ({ slug, title }))),
    steps: part("roadmaps", partial, () => freeSteps(partial)),
    partial,
  };
});
