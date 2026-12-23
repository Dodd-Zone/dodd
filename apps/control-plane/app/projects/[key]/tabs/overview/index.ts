import { readWidget } from "@dodd/project-context/project-feeds";
import { WORKSPACE_ROOT } from "@/lib/config";
import { loadProjects } from "@/lib/data/projects";
import { ago } from "@/lib/format/display";
import type { WidgetCard } from "@/components/projects/ProjectWidgets";
import { pageLoader } from "@/lib/pages/page-view";
import { findProject } from "@/lib/pages/project";
import { projectTab } from "@/lib/pages/project-tab";
import { widgetFeeds } from "@/lib/project-widgets";
import type { ProjectDetail } from "@/lib/projects-model";
import { OverviewTab } from "./OverviewTab";

export interface Overview { detail: ProjectDetail; widgets: WidgetCard[]; feeds: string | null }

const load = pageLoader("The overview", {} as Overview, async (key: string) => {
  const read = await loadProjects();
  if (!read.ok) throw new Error(read.error);
  const detail = read.model.detail(key);
  if (!detail) throw new Error("The project is not there any more");
  const found = findProject(key);
  const defined = ("project" in found && found.project.record?.manifest.ui?.widgets) || [];
  // The kept value of a feed: only Refresh asks for a new one.
  const widgets = defined.map(({ id, label, source }): WidgetCard => {
    const state = readWidget(WORKSPACE_ROOT, key, { id, label, source }, { keepCache: true });
    return { id, label, state, ...(state.state === "ok" && state.fetchedAt ? { age: ago(state.fetchedAt) } : {}) };
  });
  const fetched = widgets.flatMap((w) => (w.state.state === "ok" && w.state.fetchedAt ? [w.state.fetchedAt] : [])).sort();
  return { detail, widgets, feeds: widgetFeeds(defined).length ? (fetched.length ? `Feed values fetched ${ago(fetched[0])}` : "No feed value cached") : null };
});

export const overview = projectTab<Overview>({ id: "overview", name: "Overview", load, Content: OverviewTab });
