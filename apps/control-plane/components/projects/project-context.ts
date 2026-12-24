"use client";

// What the page of a project has read for all of its tabs (ProjectPage.tsx).

import { createContext, useContext, useState } from "react";
import type { RowClock } from "@/components/page/ListPage";
import { usePageView } from "@/components/page/use-page-view";
import type { ProjectTies } from "@/lib/pages/project";
import type { PageView } from "@/lib/pages/page-view";

export interface ProjectPageState {
  /** What the times are read against. It moves on by itself. */
  clock: RowClock;
  /** Who works on the project and what waits in it, for the project and each of its missions. null while it is read, which takes a while. */
  ties: PageView<ProjectTies> | null;
  /** Reads the whole page again. What was typed stays. */
  refresh: () => void;
  refreshing: boolean;
  /** The same, but nobody pressed anything: it waits while the dashboard is away. */
  changed: () => void;
}

export const ProjectPageContext = createContext<ProjectPageState | null>(null);

/** Inside a tab of a project's page. */
export function useProjectPage(): ProjectPageState {
  const state = useContext(ProjectPageContext);
  if (!state) throw new Error("useProjectPage works only inside a project's page");
  return state;
}

/** What has arrived last. It stays while the page is read again. */
export function useLast<T extends object>(promise: Promise<PageView<T>>): PageView<T> | null {
  const arrived = usePageView<T>(promise, {} as T);
  const [last, setLast] = useState(arrived);
  if (arrived && arrived !== last) setLast(arrived);
  return arrived ?? last;
}
