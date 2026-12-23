import { notFound } from "next/navigation";
import { RoadmapPage } from "@/components/roadmaps/RoadmapPage";
import { loadRoadmapPage } from "@/lib/pages/roadmap";
import { idOf } from "@/lib/pages/record-view";
import { NOT_FOUND_TITLES, pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function RoadmapRoute({ params }: { params: Promise<{ slug: string }> }) {
  const view = await loadRoadmapPage(idOf((await params).slug));
  // An unknown slug answers 404, like every other missing page; the block is in not-found.tsx.
  if (view.missing) notFound();
  // Nothing could be read: the page says so, with Retry.
  return <RoadmapPage view={view} />;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const slug = idOf((await params).slug);
  return (await loadRoadmapPage(slug)).missing ? { title: NOT_FOUND_TITLES.roadmap } : pageMeta(`/roadmaps/${encodeURIComponent(slug)}`);
}
