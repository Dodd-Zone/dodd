// The tabs of a project's page, in their order. Each one is a folder beside this file; whoever builds a tab changes only its folder.

import type { OpenProject } from "@/lib/pages/project";
import { olderFile, whichTab, type ProjectTab } from "@/lib/pages/project-tab";
import { context } from "./context";
import { customTabs } from "./custom";
import { missions } from "./missions";
import { overview } from "./overview";
import { roadmaps } from "./roadmaps";
import { settings } from "./settings";
import { tasks } from "./tasks";

const TABS: readonly ProjectTab[] = [overview, tasks, missions, roadmaps, context, settings];

export interface OpenTabs {
  tabs: ProjectTab[];
  open: ProjectTab;
  /** Why the tab that was asked for is not the open one, and what of the project's own tabs can't be followed. */
  notices: string[];
}

/** `asked`: `?tab=` of the address. */
export function tabsFor(project: OpenProject, asked: string | null): OpenTabs {
  const { tabs: own, notices, ...said } = customTabs(project);
  const tabs = [...TABS, ...own], first = project.record?.manifest.ui?.defaultTab;
  // Settings opens only when somebody asks for it.
  const { id, why } = whichTab(tabs, asked, first === settings.id ? undefined : first, said);
  return { tabs, open: tabs.find((t) => t.id === id) ?? overview, notices: [...(why ? [`${why}, so the overview is shown.${project.oldFile ? ` ${olderFile(project.oldFile)}` : ""}`] : []), ...notices] };
}
