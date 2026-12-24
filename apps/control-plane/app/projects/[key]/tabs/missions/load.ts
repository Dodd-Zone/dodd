import { missionStatuses } from "@/lib/capture";
import type { MissionsView } from "@/lib/pages/mission-fields";
import { pageLoader } from "@/lib/pages/page-view";
import { loadProjectMissions } from "@/lib/pages/project";

/** The project's own missions for the list of the Missions page, with all of its choices. */
export const loadMissionsTab = pageLoader("Missions", { rows: [], statuses: [] } as MissionsView, async (key: string) => {
  const { rows, partial, error } = await loadProjectMissions(key);
  if (error) throw new Error(error.reason);
  return { rows: rows.map((m) => ({ ...m, project: key, lastActivity: new Date(m.lastActivity).toISOString() })), statuses: missionStatuses(), partial };
});
