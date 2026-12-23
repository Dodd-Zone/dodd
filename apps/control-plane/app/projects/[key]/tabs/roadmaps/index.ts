import { loadRoadmapsPage, ofNobodyKnown, type ListedRoadmap } from "@/lib/pages/roadmaps";
import { projectTab } from "@/lib/pages/project-tab";
import { RoadmapsTab } from "./RoadmapsTab";

async function load() {
  const all = await loadRoadmapsPage();
  return { ...all, partial: [...all.partial, ...ofNobodyKnown(all.rows)] };
}

export const roadmaps = projectTab<{ rows: ListedRoadmap[] }>({ id: "roadmaps", name: "Roadmaps", load, List: RoadmapsTab });
