// What the Missions list shows of a mission, and what it can be searched, filtered and sorted by, over what its loader read
// (lib/pages/missions.ts). Pure, for the server and the browser. Pinned by scripts/missions.selftest.ts.

import type { StatusName } from "@dodd/ui";
import { NONE } from "@/lib/filter-params";
import type { Checkpoint, progressOf } from "@/lib/mission-checkpoints";
import { ALL, choose, order, pick, search, type ListFields } from "./list-spec";

export interface ListedMission {
  slug: string;
  title: string;
  /** The word in its file. */
  status: string;
  project?: string;
  /** Its checkpoints, as the files say. `total` is 0 for a mission without any. */
  progress: ReturnType<typeof progressOf>;
  /** The same checkpoints, so that the row's bar can count the ones that a question holds (countsTied). */
  steps: Pick<Checkpoint, "tie" | "status">[];
  /** ISO time (lib/mission-activity.ts). */
  lastActivity: string;
}
export interface MissionsView {
  rows: ListedMission[];
  /** The words that the settings allow. */
  statuses: string[];
}

const STATUS: Record<string, readonly [word: string, mark: StatusName]> = {
  draft: ["Draft", "todo"], active: ["Active", "active"], "on-hold": ["On hold", "off"], complete: ["Complete", "done"],
};
/** In the order of a mission's life, then the words of the owner's own settings. */
export const inOrder = (words: readonly string[]): string[] => [...new Set([...Object.keys(STATUS).filter((s) => words.includes(s)), ...words])];
/** A word of the owner's own settings stands as it is. */
export const statusWord = (status: string): string => STATUS[status]?.[0] ?? status;
export const statusMark = (status: string): { kind: StatusName; label: string } => ({ kind: STATUS[status]?.[1] ?? "todo", label: statusWord(status) });

const share = ({ progress: { done, total } }: ListedMission) => (total ? done / total : -1);
const latest = (a: ListedMission, b: ListedMission) => b.lastActivity.localeCompare(a.lastActivity) || a.title.localeCompare(b.title);

export function missionFields({ rows, statuses }: MissionsView = { rows: [], statuses: Object.keys(STATUS) }): ListFields<ListedMission> {
  // A file may hold a word that the settings don't have: it can be chosen as well.
  const words = inOrder([...statuses, ...rows.map((m) => m.status)]);
  return {
    q: search("Search missions", (m) => [m.title, m.slug, m.project]),
    project: choose("Project", [...[...new Set(rows.flatMap((m) => m.project ?? []))].sort(), NONE], (m) => m.project ?? NONE, "No project"),
    status: pick("Status", Object.fromEntries(words.map((s) => [s, statusWord(s)])), (m) => m.status, words.includes("active") ? "active" : ALL),
    sort: order({
      activity: ["Activity", latest],
      progress: ["Progress", (a, b) => share(b) - share(a) || latest(a, b)],
      title: ["Title", (a, b) => a.title.localeCompare(b.title)],
    }, "activity"),
  };
}
