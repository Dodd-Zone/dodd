// What the Missions toolbar keeps, shared by the register and the map so a view
// switch never hides data (pure, so scripts/mission-register.selftest.ts can pin it).

import type { MissionCard, MissionsData } from "@/lib/data/missions";

/** The cards the filter bar keeps: a search overrides the status; a project narrows both. */
export function keepCards(cards: MissionCard[], status: string, q: string, project: string): MissionCard[] {
  return cards.filter((m) => (!project || m.project === project) && (!q ? m.status === status : `${m.title} ${m.slug} ${m.project ?? ""}`.toLowerCase().includes(q)));
}

/** Whether "Open ground" (Needs-you items and tasks in no mission) shows: on the default Active view with no search and no project. */
export function showOpenGround(data: Pick<MissionsData, "openGround">, status: string, q: string, project: string): boolean {
  return !q && !project && status === "active" && (data.openGround.flags.length > 0 || data.openGround.tasks.length > 0);
}
