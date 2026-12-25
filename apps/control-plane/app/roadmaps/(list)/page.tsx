import { PageTitle } from "@/components/shell/TopBar";
import { RoadmapsList } from "@/components/roadmaps/RoadmapsList";
import { loadRoadmapsPage } from "@/lib/pages/roadmaps";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/roadmaps");

export default function RoadmapsPage() {
  return (
    <>
      <PageTitle title="Roadmaps" />
      <RoadmapsList view={loadRoadmapsPage()} />
    </>
  );
}
