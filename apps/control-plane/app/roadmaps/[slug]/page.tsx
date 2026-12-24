import { notFound } from "next/navigation";
import { RoadmapPage } from "@/components/roadmaps/RoadmapPage";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { loadRoadmapPage } from "@/lib/pages/roadmap";
import { idOf } from "@/lib/pages/words";
import { NOT_FOUND_TITLES, pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function RoadmapRoute({ params }: { params: Promise<{ slug: string }> }) {
  const view = await loadRoadmapPage(idOf((await params).slug));
  // An unknown slug answers 404, like every other missing page; the block is in not-found.tsx.
  if (view.missing) notFound();
  // Nothing could be read: the page says so, with Retry.
  return (
    <>
      <RecordTitle />
      <RoadmapPage view={view} />
    </>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const slug = idOf((await params).slug);
  const { missing, title = "" } = await loadRoadmapPage(slug);
  return missing ? { title: NOT_FOUND_TITLES.roadmap } : pageMeta(`/roadmaps/${encodeURIComponent(slug)}`, {}, { id: slug, title });
}
