import "server-only";

import fs from "node:fs";
import path from "node:path";
import { getRoadmap, listRoadmaps, type ResolvedRoadmap, type RoadmapSummary } from "@dodd/roadmaps";
import { labelChoices, projectChoices } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { reuseWhileUnchanged } from "@/lib/content-watch";
import { taskStore } from "@/lib/data/tasks";

function watchedDirs(): string[] {
  return [
    path.join(CONTENT_ROOT, "roadmaps"),
    path.join(CONTENT_ROOT, "tasks"),
    path.join(STATE_ROOT, "decisions"),
    path.join(STATE_ROOT, "presence"),
  ].filter((d) => fs.existsSync(d));
}

/** The file system refused a file. The right to read it can come back without a new date, so nothing read meanwhile is kept. */
const refused = (error: string | undefined) => /^E[A-Z]+: |^File can't be read \(E/.test(error ?? "");
export const isRefused = (r: RoadmapSummary): boolean => refused(r.error) || (r.streamErrors ?? []).some((s) => refused(s.reason));

export function loadRoadmaps(): RoadmapSummary[] {
  const dirs = watchedDirs();
  if (!dirs.length) return listRoadmaps(CONTENT_ROOT, STATE_ROOT);
  return reuseWhileUnchanged("roadmaps-list", dirs, () => listRoadmaps(CONTENT_ROOT, STATE_ROOT), (all) => !all.some(isRefused));
}

export function loadRoadmap(slug: string): ResolvedRoadmap | null {
  const dirs = watchedDirs();
  if (!dirs.length) return getRoadmap(CONTENT_ROOT, STATE_ROOT, slug);
  return reuseWhileUnchanged(`roadmap:${slug}`, dirs, () => getRoadmap(CONTENT_ROOT, STATE_ROOT, slug), (r) => !r || ![r, ...r.streams].some((part) => refused(part.error)));
}

export function loadRoadmapTaskMeta() {
  const tasksDir = path.join(CONTENT_ROOT, "tasks");
  const compute = () => {
    const store = taskStore();
    const tasks = store.list();
    const settings = store.settings();
    return {
      projects: projectChoices(CONTENT_ROOT, tasks),
      labels: labelChoices(tasks),
      statuses: settings.statuses,
      priorities: settings.priorities,
    };
  };
  return fs.existsSync(tasksDir) ? reuseWhileUnchanged("roadmap-task-meta", [tasksDir], compute) : compute();
}
