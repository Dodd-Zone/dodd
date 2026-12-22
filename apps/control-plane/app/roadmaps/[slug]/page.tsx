import { notFound } from "next/navigation";
import { RoadmapDetailView } from "@/components/roadmaps/RoadmapDetailView";
import { loadRoadmap, loadRoadmapTaskMeta } from "@/lib/data/roadmaps";
import { STATE_ROOT } from "@/lib/config";
import { ago } from "@/lib/format/display";
import { prSummary, withPrStates } from "@/lib/roadmap-pr";
import { renderMarkdown } from "@/lib/markdown";
import { taskChipsFor } from "@/lib/data/task-chips";
import { taskStore } from "@/lib/data/tasks";
import { NOT_FOUND_TITLES, pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function RoadmapDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const loaded = loadRoadmap(slug);
  // An unknown slug answers 404, like every other missing page; the block is in not-found.tsx.
  if (!loaded) notFound();
  // Cached pull request states only: opening the page asks nothing (its Refresh button does).
  const { roadmap, prs } = withPrStates(STATE_ROOT, loaded);
  // Chips are read on each render (not with the cached task meta): the scan behind them changes on its own.
  const taskMeta = { ...loadRoadmapTaskMeta(), chips: taskChipsFor(taskStore().list()) };
  const renderedSections: Record<string, string> = {};
  for (const sec of roadmap.sections) {
    if (sec.markdown) renderedSections[sec.id] = renderMarkdown(sec.markdown);
  }
  for (const s of roadmap.streams) {
    for (const sec of s.sections) {
      if (sec.markdown) renderedSections[sec.id] = renderMarkdown(sec.markdown);
    }
  }
  return <RoadmapDetailView roadmap={roadmap} taskMeta={taskMeta} renderedSections={renderedSections} prLine={prs.total ? prSummary(prs, ago) : undefined} />;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return loadRoadmap(slug) ? pageMeta(`/roadmaps/${encodeURIComponent(slug)}`) : { title: NOT_FOUND_TITLES.roadmap };
}
