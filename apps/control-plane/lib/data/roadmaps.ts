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
const refused = (error: string | undefined) => /^(?:Could not parse [^:]+: )?E[A-Z]+: |^(?:File|The folder) can't be read \(E/.test(error ?? "");
/** Nothing says why a roadmap's project can't be read. It is only the damage in its own files when all of them can be opened and none names a
 *  mission: a repair gives them a new date. Else a file was refused, or a mission is damaged, which nothing here watches. */
function damagedItself(slug: string): boolean {
  const dir = path.join(CONTENT_ROOT, "roadmaps", slug);
  try {
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(?:ya?ml|json|md)$/i.test(e.name));
    return files.every((e) => !/\bmissions?\b/.test(fs.readFileSync(path.join(e.parentPath, e.name), "utf8")));
  } catch {
    return false;
  }
}
const errorsOf = (r: { error?: string; streamErrors?: { reason: string }[] }) => [r.error, ...(r.streamErrors ?? []).map((s) => s.reason)].filter((e): e is string => Boolean(e));
/** Something of it was refused, or may have been, so it is read again at the next request. */
const readAgain = (r: { slug: string; projectUnread?: boolean }, errors: string[]) => errors.some(refused) || (Boolean(r.projectUnread) && !damagedItself(r.slug));
export const isRefused = (r: RoadmapSummary): boolean => readAgain(r, errorsOf(r));

/** A folder that can't be entered has no files for the store, which asks only whether they are there: it would be an empty
 *  roadmap. */
function entered<R extends { slug: string; error?: string }>(r: R): R {
  if (r.error) return r;
  try {
    fs.statSync(path.join(CONTENT_ROOT, "roadmaps", r.slug, "roadmap.yaml"));
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code !== "ENOENT") return { ...r, error: `The folder can't be read (${code})` };
  }
  return r;
}

export function loadRoadmaps(): RoadmapSummary[] {
  const dirs = watchedDirs(), list = () => listRoadmaps(CONTENT_ROOT, STATE_ROOT).map(entered);
  if (!dirs.length) return list();
  return reuseWhileUnchanged("roadmaps-list", dirs, list, (all) => !all.some(isRefused));
}

export function loadRoadmap(slug: string): ResolvedRoadmap | null {
  const dirs = watchedDirs(), load = () => {
    const r = getRoadmap(CONTENT_ROOT, STATE_ROOT, slug);
    return r && entered(r);
  };
  if (!dirs.length) return load();
  return reuseWhileUnchanged(`roadmap:${slug}`, dirs, load, (r) => !r || !readAgain(r, [r, ...r.streams].flatMap((part) => part.error ?? [])));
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
