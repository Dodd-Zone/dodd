import type { MissionsView } from "@/lib/pages/mission-fields";
import { loadProjectMissions } from "@/lib/pages/project";
import { projectTab } from "@/lib/pages/project-tab";
import { MissionsTab } from "./MissionsTab";

export const missions = projectTab<MissionsView>({ id: "missions", name: "Missions", load: loadProjectMissions, List: MissionsTab });
