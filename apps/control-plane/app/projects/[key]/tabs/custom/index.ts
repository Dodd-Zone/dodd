// The tabs that a project brings itself: its reports, in the order of its project.yaml, and its app.

import type { OpenProject } from "@/lib/pages/project";
import { projectTab, type ProjectTab } from "@/lib/pages/project-tab";
import { AppTab, ReportTab } from "./CustomTab";
import { loadApp, loadReport, ownTabs, type App, type OwnTabs, type Report } from "./load";

export function customTabs(project: OpenProject): Pick<OwnTabs, "closed" | "moved" | "notices"> & { tabs: ProjectTab[] } {
  const { reports, app, ...said } = ownTabs(project), { key } = project;
  const tabs = reports.map(({ id, label }) => projectTab<Report>({ id, name: label, mark: said.closed.has(id) ? "unavailable" : undefined, load: () => loadReport(key, id), Content: ReportTab }));
  if (app) tabs.push(projectTab<App>({ id: "app", name: "App", load: () => loadApp(key), Content: AppTab }));
  return { ...said, tabs };
}
