import { RoadmapListView } from "@/components/roadmaps/RoadmapListView";
import { loadRoadmap, loadRoadmaps } from "@/lib/data/roadmaps";
import { waitingRows } from "@/lib/roadmap-waiting";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default function RoadmapsPage() {
  const roadmaps = loadRoadmaps();
  // "Waiting on you" across roadmaps; each roadmap's resolved copy is cached while its files are unchanged.
  const waiting = waitingRows(roadmaps, loadRoadmap);
  return <RoadmapListView roadmaps={roadmaps} waiting={waiting} now={Date.now()} />;
}

export const metadata = pageMeta("/roadmaps");
