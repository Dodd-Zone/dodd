import { PageHeading } from "@/components/ui/PageFrame";
import { RoadmapsList } from "@/components/roadmaps/RoadmapsList";
import { loadRoadmapsPage } from "@/lib/pages/roadmaps";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/roadmaps");

export default function RoadmapsPage() {
  return (
    <>
      <PageHeading title="Roadmaps" />
      <RoadmapsList view={loadRoadmapsPage()} />
    </>
  );
}
