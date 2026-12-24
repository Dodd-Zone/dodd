import type { MissionsView } from "@/lib/pages/mission-fields";
import { projectTab } from "@/lib/pages/project-tab";
import { loadMissionsTab } from "./load";
import { MissionsTab } from "./MissionsTab";

export const missions = projectTab<MissionsView>({ id: "missions", name: "Missions", load: loadMissionsTab, List: MissionsTab });
