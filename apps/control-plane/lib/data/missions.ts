import "server-only";

// The missions on disk (content/missions/<slug>/README.md) and what belongs to them: the tasks that name them, the roadmap steps that are
// their checkpoints, and when something last changed. Only what isn't there counts as empty; what can't be read is named.
// Pinned by scripts/missions.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { projectResolver, splitFrontmatter, type Task, type TaskStatusDef } from "@dodd/tasks";
import { getRoadmap } from "@dodd/roadmaps";
import type { ResolvedRoadmap } from "@dodd/roadmaps/types";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { displayTitle } from "@/lib/format/display";
import { deriveCard } from "@/lib/fs-utils";
import { loggedAt, recordedAt, tasksByMission } from "@/lib/mission-activity";
import { streamsByMission, type MissionStream } from "@/lib/mission-checkpoints";
import type { PageError } from "@/lib/pages/page-view";
import { missionHomes } from "@/lib/ties";
import { someRefused } from "./counts";
import { readListing } from "./doc-cache";
import { cantRead, codeOf, withoutPath } from "./read-error";
import { loadRoadmap } from "./roadmaps";
import { taskStore, workspaceTimeZone } from "./tasks";
import { entriesIn, statOf } from "./ties";

export interface Mission {
  slug: string;
  title: string;
  /** The word in its file: draft, active, on-hold, complete, or another one. */
  status: string;
  project?: string;
  /** When it was last recorded itself, in ms (lib/mission-activity.ts). */
  recorded: number;
}
/** What the pages need beside the missions themselves. */
export interface AroundMissions {
  /** The project that a mission's file names, also by a former key; without one, the project whose `link` in the task settings is this mission.
   *  As it stands in the file while the settings can't be read. */
  projectOf: (mission: Pick<Mission, "slug" | "project">) => string | undefined;
  tasksOf: (slug: string) => Task[];
  streamsOf: (slug: string) => MissionStream[];
  /** What a task's status can be. */
  statuses: TaskStatusDef[];
}

const at = (file: string) => path.join(CONTENT_ROOT, file);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
/** The status in a mission's file. */
export const missionStatusOf = (value: unknown) => text(value) || "draft";
export const readmeOf = (slug: string) => `missions/${slug}/README.md`;

/** When the mission itself was last recorded, for every page that shows it. `mtime`: of its README. */
export const missionRecorded = (slug: string, mtime: number): number => recordedAt({ slug, data: readListing(at(readmeOf(slug)))?.data ?? {}, mtime }, workspaceTimeZone());

/** A mission; `null` where there is none, and the reason where its file can't be read. `slug`: one of missionSlugs(). */
export function readMission(slug: string): Mission | { unread: string } | null {
  const file = readmeOf(slug);
  try {
    const stat = statOf(at(file));
    if (!stat) return null;
    const { data, body } = splitFrontmatter(fs.readFileSync(at(file), "utf8"));
    const project = text(data.project);
    return {
      slug, title: displayTitle({ title: text(data.title) || (deriveCard(body).h1 ?? ""), slug }), recorded: missionRecorded(slug, stat.mtimeMs),
      status: missionStatusOf(data.status), ...(/^[A-Z][A-Z0-9]{1,9}$/.test(project) ? { project } : {}),
    };
  } catch (err) {
    return codeOf(err) === "ENOENT" ? null : { unread: cantRead(file, err) };
  }
}

/** The folder names. Throws, in words for the page, when the folder around them can't be read. */
export function missionSlugs(): string[] {
  try {
    return entriesIn(at("missions")).filter((e) => e.isDirectory() && !/^[_.]/.test(e.name)).map((e) => e.name);
  } catch (err) {
    throw new Error(cantRead("missions", err).replace("the file", "the folder"));
  }
}

/** Every mission. A folder without a README is none yet. */
export function readMissions(partial: PageError[]): Mission[] {
  return missionSlugs().flatMap((slug) => {
    const found = readMission(slug);
    if (found && "unread" in found) partial.push({ name: slug, reason: found.unread, item: true });
    return found && !("unread" in found) ? [found] : [];
  });
}

/** When the sessions of the mission were logged, in ms. */
export function sessionLogs(slug: string, partial: PageError[]): number[] {
  const folder = `missions/${slug}/sessions`;
  try {
    return entriesIn(at(folder)).filter((e) => e.isDirectory()).flatMap(({ name }) => {
      const log = statOf(path.join(at(folder), name, "summary.md"));
      return log ? [loggedAt(name, log.mtimeMs, workspaceTimeZone())] : [];
    });
  } catch (err) {
    partial.push({ name: `content/${folder}`, reason: `${cantRead(folder, err).replace("the file", "the folder")} The last activity of this mission may be later.` });
    return [];
  }
}

interface Store {
  tasks: Task[];
  homes: ReturnType<typeof missionHomes>;
  projectOf: ReturnType<typeof projectResolver>;
  statuses: TaskStatusDef[];
  /** One of the files may not be read. That can change without a change of its date, so nothing that came of it is kept. */
  refused: boolean;
}
/** `null`: no task can be read. Then there are no checkpoints either: a step takes its state from its task. */
function readStore(partial: PageError[]): Store | null {
  const none = "Tasks and checkpoints are missing here.";
  const file = "tasks/settings.yaml";
  let settings: ReturnType<ReturnType<typeof taskStore>["settings"]>;
  try {
    statOf(at(file)); // the settings take one that they may not look at for none
    settings = taskStore().settings();
  } catch (err) {
    partial.push({ name: `content/${file}`, reason: `${cantRead(file, err)} ${none}` });
    return null;
  }
  const homes = missionHomes(settings.projects);
  try {
    entriesIn(at("tasks")); // the store takes a folder that it may not look into for an empty one
    // Named only where the folder is fine: else the folder is what is wrong.
    const error = settings.error && withoutPath(settings.error.split("\n")[0]!).replace(/[:.]$/, "");
    if (error) partial.push({ name: `content/${file}`, reason: `${error}. A mission may miss the tasks of its project here.` });
    const all = taskStore().list(), broken = all.filter((t) => t.broken);
    for (const t of broken) partial.push({ name: `content/${t.path}`, reason: `${withoutPath(t.broken!)}. Which tasks belong to a mission, and when they changed, may be missing here.` });
    return { tasks: all.filter((t) => !t.broken), homes, projectOf: projectResolver(settings), statuses: settings.statuses, refused: someRefused(all) };
  } catch (err) {
    partial.push({ name: "content/tasks", reason: `${cantRead("tasks", err).replace("the file", "the folder")} ${none}` });
    return null;
  }
}

function readRoadmaps(refused: boolean, partial: PageError[]): ResolvedRoadmap[] {
  const lost = "Checkpoints may be missing here.";
  const named = (name: string, reason: string, title?: string) => partial.push({ name: title || `content/${name}`, reason: `${reason} ${lost}` });
  try {
    return entriesIn(at("roadmaps")).filter((e) => e.isDirectory() && !/^[_.]/.test(e.name)).flatMap(({ name }) => {
      const folder = `roadmaps/${name}`;
      try {
        if (statOf(at(`${folder}/README.md`))) splitFrontmatter(fs.readFileSync(at(`${folder}/README.md`), "utf8")); // it can name the mission; the store passes over a damaged one
        const kept = refused ? null : loadRoadmap(name);
        const whole = kept && !kept.error && !kept.streams.some((s) => s.error);
        const roadmap = whole ? kept : getRoadmap(CONTENT_ROOT, STATE_ROOT, name);
        const streams = roadmap?.streams.filter((s) => s.error).map((s) => s.title) ?? [];
        if (!roadmap || roadmap.error) named(folder, `Correct the files in content/${folder}, then retry.`, roadmap?.title);
        else if (streams.length) named(folder, `These streams of content/${folder} can't be read: ${streams.join(", ")}. Correct their files, then retry.`, roadmap.title);
        return roadmap ?? [];
      } catch (err) {
        named(folder, cantRead(`${folder}/README.md`, err));
        return [];
      }
    });
  } catch (err) {
    named("roadmaps", cantRead("roadmaps", err).replace("the file", "the folder"));
    return [];
  }
}

/** `slugs`: every mission there is, so that a task that names one of them is not taken for its project's. */
export function readAround(slugs: readonly string[], partial: PageError[]): AroundMissions {
  const store = readStore(partial);
  if (!store) return { tasksOf: () => [], streamsOf: () => [], projectOf: (m) => m.project, statuses: [] };
  const byMission = tasksByMission(store.tasks, slugs, store.homes);
  const streams = streamsByMission(readRoadmaps(store.refused, partial));
  const linked = new Map([...store.homes].map(([key, slug]) => [slug, key]));
  return { tasksOf: (slug) => byMission.get(slug) ?? [], streamsOf: (slug) => streams.get(slug) ?? [], projectOf: (m) => (m.project ? store.projectOf(m.project) ?? undefined : linked.get(m.slug)), statuses: store.statuses };
}
