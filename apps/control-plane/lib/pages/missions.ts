// The loaders of the Missions list and of one mission. A mission whose file can't be read has no status to show, so it is named above the
// list instead of standing in it; opened by its address it shows what is known without the file.
// Pinned by scripts/missions.selftest.ts and scripts/page-reads.selftest.ts.

import type { Task } from "@dodd/tasks";
import { compareTasks, isOpen } from "@dodd/tasks/derive";
import { missionStatuses } from "@/lib/capture";
import { missionSlugs, missionsOfPage, readAround, readMission, readmeOf, sessionLogs } from "@/lib/data/missions";
import { workspaceToday } from "@/lib/data/tasks";
import { lastActivityOf } from "@/lib/mission-activity";
import { progressOf, type MissionStream } from "@/lib/mission-checkpoints";
import type { ListedMission, MissionsView } from "./mission-fields";
import { pageLoader, type PageError } from "./page-view";
import { recordLoader } from "./record-view";
import { stateOf } from "./task-fields";

/** A task of a mission, as its row needs it. */
export interface MissionTask extends Pick<Task, "id" | "key" | "title" | "owner" | "due"> {
  state: ReturnType<typeof stateOf>;
}
export interface MissionRecord extends Omit<ListedMission, "status" | "lastActivity" | "steps"> {
  /** `null`: its file can't be read. */
  status: string | null;
  statuses: string[];
  streams: MissionStream[];
  /** The open ones, the most urgent first. */
  tasks: MissionTask[];
  /** Its README, in content/. */
  file: string;
}

const stepsOf = (streams: readonly MissionStream[]) => progressOf(streams.flatMap((s) => s.steps));

export const loadMissionsPage = pageLoader<MissionsView, []>("Missions", { rows: [], statuses: [] }, () => {
  const { missions, lost } = missionsOfPage();
  const partial: PageError[] = [...lost];
  const { tasksOf, streamsOf, projectOf } = readAround(missionSlugs(), partial);
  const rows = missions.map(({ recorded, ...m }) => {
    const streams = streamsOf(m.slug);
    return {
      ...m,
      project: projectOf(m),
      progress: stepsOf(streams),
      steps: streams.flatMap((s) => s.steps.map(({ tie, status }) => ({ ...(tie ? { tie } : {}), status }))),
      lastActivity: new Date(lastActivityOf(recorded, sessionLogs(m.slug, partial), tasksOf(m.slug))).toISOString(),
    };
  });
  return { rows, statuses: missionStatuses(), partial };
});

/** A mission with what was read around it, for its panel and its own page; null where there is none. */
export function readRecord(slug: string) {
  // Only a name from the folder itself: any other could lead out of it.
  const slugs = missionSlugs();
  const found = slugs.includes(slug) ? readMission(slug) : null;
  if (!found) return null;
  const partial: PageError[] = [];
  const file = readmeOf(slug);
  if ("unread" in found) partial.push({ name: `content/${file}`, reason: found.unread });
  const { tasksOf, streamsOf, projectOf, statuses } = readAround(slugs, partial);
  const known = "unread" in found ? { slug, title: slug, status: null } : { slug, title: found.title, status: found.status, project: projectOf(found) };
  const today = workspaceToday();
  const streams = streamsOf(slug);
  const tasks = tasksOf(slug);
  const row = (t: Task): MissionTask => ({ id: t.id, key: t.key, title: t.title, owner: t.owner, due: t.due, state: stateOf(t, statuses, today) });
  const record: MissionRecord & { partial: PageError[] } = {
    ...known, file, streams, partial, statuses: missionStatuses(), progress: stepsOf(streams),
    tasks: tasks.filter(isOpen).sort(compareTasks).map(row),
  };
  return { record, tasks, row, recorded: "unread" in found ? null : found.recorded };
}

export const loadMission = recordLoader<MissionRecord>("Mission", async (slug) => readRecord(slug)?.record ?? null);
