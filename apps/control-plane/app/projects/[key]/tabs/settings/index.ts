import { projectResolver } from "@dodd/tasks";
import { viewCapabilities } from "@dodd/project-context/project-views";
import { WORKSPACE_ROOT } from "@/lib/config";
import { loadProjectSettings } from "@/lib/data/project-settings-form";
import { taskStore } from "@/lib/data/tasks";
import { pageLoader } from "@/lib/pages/page-view";
import { findProject } from "@/lib/pages/project";
import { projectTab } from "@/lib/pages/project-tab";
import { whyUnread } from "@/lib/pages/unread";
import type { ViewCapabilitiesResult } from "@/lib/project-app-api";
import type { ProjectSettingsForm } from "@/lib/project-settings-form";
import { customTabs, hasApp } from "../custom";
import { SettingsTab } from "./SettingsTab";

/** What goes with a project that is only in the task settings. */
export interface Removal {
  tasks: number;
  /** The names its tasks are filed under. */
  labels: string[];
  others: { key: string; name: string }[];
  /** New tasks go to it when they name no project. */
  standard: boolean;
  /** Why its tasks can't be counted, so that it can't go now. */
  unread: string | null;
}
export interface SettingsView {
  form: ProjectSettingsForm;
  /** The project has no file, and what that means; null: it has one. */
  hint: string | null;
  /** The tabs it can open with. */
  first: { id: string; name: string }[];
  /** The names of the widgets on its Overview. */
  widgets: string[];
  /** What of the branding can't be used, so that the dashboard's own stands there. The logo says so in its field. */
  unused: string[];
  access: ViewCapabilitiesResult | null;
  /** null: a project with a file of its own is not removed here. */
  removal: Removal | null;
}

const OWN_TABS = [{ id: "overview", name: "Overview" }, { id: "tasks", name: "Tasks" }, { id: "missions", name: "Missions" }, { id: "roadmaps", name: "Roadmaps" }, { id: "context", name: "Context" }, { id: "settings", name: "Settings" }];

function removalOf(key: string): Removal {
  const store = taskStore(), settings = store.settings(), keyOf = projectResolver(settings);
  const tasks = store.list(), own = tasks.filter((t) => keyOf(t.project) === key);
  const broken = tasks.filter((t) => t.broken).length;
  return {
    tasks: own.length,
    labels: [...new Set(own.map((t) => t.project!))],
    standard: settings.defaultProject === key,
    others: settings.projects.filter((p) => p.key !== key).map((p) => ({ key: p.key, name: p.name })),
    unread: whyUnread("tasks") ?? (broken ? `${broken} task ${broken === 1 ? "file" : "files"} can't be read, and may belong to it.` : null),
  };
}

/** Only what is really missing: a project without a file is a whole project, too. */
const hintOf = (oldFile: string | undefined) =>
  oldFile
    ? `Its file ${oldFile} is an older Worktrees profile, which has no logo, repositories or tabs of its own for this page. Those need a project file: with "version: 1", "key" and "name", and for each repository an "id" and a "remote".`
    : "This project is kept in the task settings. A logo, repositories and tabs of its own need a file: content/projects/<name>/project.yaml.";

const load = pageLoader("Settings", {} as SettingsView, (key: string) => {
  const found = findProject(key), form = loadProjectSettings(key);
  if (!("project" in found) || !form) throw new Error("The project is not there any more");
  const { project } = found, { record } = project;
  return {
    form,
    hint: record ? null : hintOf(project.oldFile),
    first: [...OWN_TABS, ...customTabs(project).tabs.map(({ id, name }) => ({ id, name }))],
    widgets: (record?.manifest.ui?.widgets ?? []).map((w) => w.label),
    unused: project.branding.fallbacks.filter((f) => f.field !== "logo").map((f) => f.reason),
    access: record && hasApp(record) ? viewCapabilities(WORKSPACE_ROOT, key) : null,
    removal: form.kind === "settings" && form.editable.length ? removalOf(key) : null,
    // The header names the folders of this PC, on every tab.
    partial: form.unread.filter((u) => u.source !== ".dodd/machine.yaml").map(({ source, reason }) => ({ name: source === "logo" ? "The logo" : source, reason })),
  };
});

export const settings = projectTab<SettingsView>({ id: "settings", name: "Settings", load, Content: SettingsTab });
