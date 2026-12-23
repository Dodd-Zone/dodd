import { loadRoadmapsPage, type ListedRoadmap } from "@/lib/pages/roadmaps";
import { projectTab } from "@/lib/pages/project-tab";
import { RoadmapsTab } from "./RoadmapsTab";

export const roadmaps = projectTab<{ rows: ListedRoadmap[] }>({ id: "roadmaps", name: "Roadmaps", load: () => loadRoadmapsPage(), List: RoadmapsTab });
