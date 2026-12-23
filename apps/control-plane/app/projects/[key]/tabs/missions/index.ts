import { loadProjectMissions, type ListedMission } from "@/lib/pages/project";
import { projectTab } from "@/lib/pages/project-tab";
import { MissionsTab } from "./MissionsTab";

export const missions = projectTab<{ rows: ListedMission[] }>({ id: "missions", name: "Missions", load: loadProjectMissions, Content: MissionsTab, none: ({ rows }) => (rows.length ? null : "No missions yet") });
