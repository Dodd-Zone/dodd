import "server-only";

// The steps of a roadmap that a new task can be made for: still to do, and no task does them yet. A step's address is
// `<roadmap>/<stream>:<step>`, as in lib/data/ties.ts. Pinned by scripts/task-create.selftest.ts.

import { updateRoadmapStep, type ResolvedRoadmap } from "@dodd/roadmaps";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { bumpContentGeneration } from "@/lib/content-watch";
import { toRepair } from "@/lib/data/read-error";
import { loadRoadmap, loadRoadmaps, roadmapsNow } from "@/lib/data/roadmaps";
import type { PageError } from "@/lib/pages/page-view";

export interface FreeStep {
  key: string;
  title: string;
  roadmap: string;
}

const OVER = ["done", "dropped", "archived"];

function stepsOf(roadmap: ResolvedRoadmap): FreeStep[] {
  return roadmap.streams.flatMap((stream) => {
    const items = stream.phases.flatMap((phase) => phase.items);
    const named = (id: string) => items.filter((item) => [item.id, item.step].includes(id)).length;
    return items.flatMap((item) => {
      const id = item.id ?? item.step;
      // One name for two steps is an address of neither.
      return id && named(id) === 1 && !item.task && !item.linkedTask && !OVER.includes(item.status) ? [{ key: `${roadmap.slug}/${stream.id}:${id}`, title: item.title, roadmap: roadmap.title }] : [];
    });
  });
}

/** Of every roadmap that is not over. */
export function freeSteps(partial: PageError[]): FreeStep[] {
  const now = roadmapsNow();
  return loadRoadmaps().filter((r) => !OVER.includes(r.status)).flatMap(({ slug }) => {
    const roadmap = loadRoadmap(slug, now);
    if (!roadmap) return [];
    for (const broken of [roadmap, ...roadmap.streams]) if (broken.error) partial.push({ name: `content/roadmaps/${slug}`, reason: toRepair(broken.error) });
    return stepsOf(roadmap);
  });
}

/** Whether a new task can be made for it, as its files are now: another program may have changed them a moment ago. */
export function isFreeStep(key: string): boolean {
  const slug = key.slice(0, key.indexOf("/"));
  if (!/^[a-zA-Z0-9][\w.-]*$/.test(slug)) return false; // it becomes a part of a path
  bumpContentGeneration();
  const roadmap = loadRoadmap(slug);
  return Boolean(roadmap && stepsOf(roadmap).some((step) => step.key === key));
}

/** Writes the task into the step. */
export function giveStep(key: string, task: string): void {
  const [slug, rest] = [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
  const colon = rest.lastIndexOf(":");
  updateRoadmapStep({ contentDir: CONTENT_ROOT, stateDir: STATE_ROOT, slug, streamId: rest.slice(0, colon), stepId: rest.slice(colon + 1), task });
}
