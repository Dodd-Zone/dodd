// The tabs of a project's page, in their order. Each one is a folder beside this file; whoever builds a tab changes only its folder.

import type { OpenProject } from "@/lib/pages/project";
import type { ProjectTab } from "@/lib/pages/project-tab";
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
  /** Why the tab that was asked for is not the open one, and what of the project's own tabs can't be shown at all. */
  notices: string[];
}

/** `asked`: `?tab=` of the address. Without one the tab that the project opens with, if it can be shown now. */
export function tabsFor(project: OpenProject, asked: string | null): OpenTabs {
  const custom = customTabs(project);
  const tabs = [...TABS, ...custom.tabs];
  const own = project.record?.manifest.ui?.defaultTab;
  // Settings opens only when somebody asks for it.
  const wanted = asked ?? (own === settings.id ? undefined : own);
  const tab = tabs.find((t) => t.id === wanted);
  const why = wanted ? custom.closed.get(wanted) : undefined;
  // A report that can't be read says so in its own place. An app that may not run has none.
  if (tab && (!why || (asked && tab.id !== "app"))) return { tabs, open: tab, notices: custom.refused };
  return { tabs, open: overview, notices: [...(asked ? [why ?? `This project has no tab “${asked.slice(0, 40)}”, so the overview is shown.`] : []), ...custom.refused] };
}
