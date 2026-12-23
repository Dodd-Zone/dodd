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
