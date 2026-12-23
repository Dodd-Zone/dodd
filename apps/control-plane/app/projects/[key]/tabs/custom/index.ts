// The tabs that a project brings itself: its reports, in the order of its project.yaml, and its app once that is approved.

import fs from "node:fs";
import path from "node:path";
import { approvedApp, viewCapabilities } from "@dodd/project-context/project-views";
import { WORKSPACE_ROOT } from "@/lib/config";
import { pageLoader } from "@/lib/pages/page-view";
import { findProject, type OpenProject } from "@/lib/pages/project";
import { projectTab, type ProjectTab } from "@/lib/pages/project-tab";
import { appReason, kitOverride, projectMounts, type Mount } from "@/lib/project-documents";
import type { ViewCapabilitiesResult } from "@/lib/project-app-api";
import { AppTab, ReportTab } from "./CustomTab";

export interface Report { id: string; label: string; path: string; provenance: NonNullable<Mount["provenance"]>; kitNotice?: string }
export interface App { label: string; artifact: { algorithm: "sha256"; digest: string; bytes: number }; access: ViewCapabilitiesResult }

/** The project of an open page is there; a project without a file has no tabs of its own. */
const recordOf = (key: string) => {
  const found = findProject(key);
  return "project" in found ? found.project.record : null;
};

const loadReport = pageLoader("This page", {} as Report, (key: string, id: string) => {
  const record = recordOf(key);
  const mount = record && projectMounts(WORKSPACE_ROOT, record).mounts.find((m) => m.id === id);
  if (mount?.state !== "ok") throw new Error(mount ? `${mount.path}: ${mount.reason}` : "It is not in the project any more");
  return { id, label: mount.label, path: mount.path, provenance: mount.provenance!, kitNotice: kitOverride(WORKSPACE_ROOT).notice };
});

const loadApp = pageLoader("The app", {} as App, (key: string) => {
  const app = approvedApp(WORKSPACE_ROOT, key);
  if (app.status !== "ok") throw new Error(appReason(app.status));
  return { label: app.manifest.label, artifact: app.artifact, access: viewCapabilities(WORKSPACE_ROOT, key) };
});

export function hasApp(record: NonNullable<OpenProject["record"]>): boolean {
  try {
    return fs.lstatSync(path.join(WORKSPACE_ROOT, record.directory, "app", "view.yaml")).isFile();
  } catch {
    return false;
  }
}

/** `closed`: why a tab can't be shown now, by its id. `refused`: the entries of project.yaml that are no tab at all. */
export function customTabs({ key, record }: OpenProject): { tabs: ProjectTab[]; closed: Map<string, string>; refused: string[] } {
  if (!record) return { tabs: [], closed: new Map(), refused: [] };
  const { mounts, refused } = projectMounts(WORKSPACE_ROOT, record);
  const closed = new Map(mounts.flatMap((m) => (m.state === "ok" ? [] : [[m.id, m.reason!]])));
  const tabs = mounts.map((m) => projectTab<Report>({ id: m.id, name: m.state === "ok" ? m.label : `${m.label} (unavailable)`, load: () => loadReport(key, m.id), Content: ReportTab }));
  if (hasApp(record)) {
    const { status } = approvedApp(WORKSPACE_ROOT, key);
    tabs.push(projectTab<App>({ id: "app", name: "App", load: () => loadApp(key), Content: AppTab }));
    if (status !== "ok") closed.set("app", appReason(status));
  }
  // A report in the project's folder or its views/ stands there under the name of its file.
  const lost = refused.filter((r) => !mounts.some((m) => m.path === r.path));
  return { tabs, closed, refused: lost.map(({ id, path: at }) => `The page ${at} has no tab: “${id}” in project.yaml is the name of another tab, or not valid. Give it another id.`) };
}
