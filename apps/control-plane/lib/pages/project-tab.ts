// What a tab of a project's page is (app/projects/[key]/tabs, one folder for each). The page does the rest: which tab is open, its
// address, loading, failure, what is missing, nothing there, and an error while it is drawn. How to build one: docs/dashboard.md.

import type { ComponentType } from "react";
import type { PageView } from "./page-view";

/** The project, as every part of the page gets it. */
export interface TabProject {
  key: string;
  name: string;
}

interface TabBase<V extends object> {
  /** `?tab=<id>`. */
  id: string;
  name: string;
  /** What is said beside the name in the strip of tabs: "unavailable". */
  mark?: string;
  /** Called only while the tab is open. `query` is the address without its "?". */
  load: (key: string, query: string) => Promise<PageView<V>>;
}

/**
 * `Content` is drawn once `load` has arrived; `none` says that there is nothing, in one sentence. `List` is for a list page
 * (components/page/ListPage): it gets the promise, because it draws its own loading, failures, empty state and side panel, and it
 * brings its own `events`. Both get the project; what the address says is in useSearchParams, and writeFilters changes it.
 */
export type ProjectTab<V extends object = object> = TabBase<V> & (
  | { Content: ComponentType<{ project: TabProject; view: PageView<V> }>; none?: (view: V) => string | null; List?: undefined }
  | { List: ComponentType<{ project: TabProject; view: Promise<PageView<V>> }>; Content?: undefined }
);

/** The tab for the table, which holds tabs of every kind of data. The page only ever hands a tab what its own `load` gave. */
export const projectTab = <V extends object>(tab: ProjectTab<V>) => tab as unknown as ProjectTab;

/** Why a project has no tabs of its own though it has a file, and the way to them. The same sentence in Settings and at the address of a tab. */
export const olderFile = (file: string) => `This project's file is in an older form: ${file}. For a logo, repositories and tabs of its own here, ask an agent to bring the file up to date.`;

/**
 * Which tab opens: the one of the address, else the one that the project opens with, or none and `why`. One that can't show its page
 * (`closed`) says so in its own place, but no project opens there by itself. `moved`: ids that a page of the project had before.
 */
export function whichTab(tabs: readonly { id: string; name: string }[], asked: string | null, first: string | undefined, { closed, moved }: { closed: ReadonlySet<string>; moved: ReadonlyMap<string, string> }): { id?: string; why?: string } {
  const named = (id: string) => tabs.find((t) => t.id === id);
  if (asked) return named(asked) ? { id: asked } : { why: `This project has no tab “${asked.slice(0, 40)}”` };
  if (!first) return {};
  const tab = named(moved.get(first) ?? first);
  if (!tab) return { why: `This project should open with the tab “${first}”, which it doesn't have` };
  return closed.has(tab.id) ? { why: `This project opens with “${tab.name}”, which can't be shown now` } : { id: tab.id };
}
