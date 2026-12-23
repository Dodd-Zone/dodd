import { viewCapabilities } from "@dodd/project-context/project-views";
import { WORKSPACE_ROOT } from "@/lib/config";
import { loadProjects } from "@/lib/data/projects";
import { pageLoader } from "@/lib/pages/page-view";
import { findProject } from "@/lib/pages/project";
import { projectTab } from "@/lib/pages/project-tab";
import type { ViewCapabilitiesResult } from "@/lib/project-app-api";
import type { Branding } from "@/lib/project-branding";
import { settingsValues, type SettingsValues } from "@/lib/project-settings";
import type { ProjectDetail } from "@/lib/projects-model";
import { customTabs, hasApp } from "../custom";
import { SettingsTab } from "./SettingsTab";

export interface SettingsView {
  detail: ProjectDetail;
  values: SettingsValues | null;
  branding: Branding;
  /** The tabs it can open with. */
  first: string[];
  access: ViewCapabilitiesResult | null;
}

const load = pageLoader("Settings", {} as SettingsView, async (key: string) => {
  const found = findProject(key);
  const read = await loadProjects();
  if (!read.ok) throw new Error(read.error);
  const detail = read.model.detail(key);
  if (!("project" in found) || !detail) throw new Error("The project is not there any more");
  const { record, branding } = found.project;
  return {
    detail,
    values: record && settingsValues(record.manifest),
    branding,
    first: ["overview", ...customTabs(found.project).tabs.map((t) => t.id)],
    access: record && hasApp(record) ? viewCapabilities(WORKSPACE_ROOT, key) : null,
    partial: read.unread.items ? [{ name: "Missions", reason: read.unread.items }] : [],
  };
});

export const settings = projectTab<SettingsView>({ id: "settings", name: "Settings", load, Content: SettingsTab });
