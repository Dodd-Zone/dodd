// The loader of the Library: every document of the workspace, from one scan. Pinned by scripts/library-read.selftest.ts.

import { displayTitle } from "@/lib/format/display";
import { loadViewsConfig, readItems, type Item } from "@/lib/scan";
import { placeOf } from "./library-fields";
import { pageLoader, type PageError } from "./page-view";

/** One row. There are thousands of them, so it holds only what the list and the head of the open document need. */
export interface ListedDocument {
  /** Its path in the workspace: missions/…/README.md. */
  id: string;
  kind: string;
  title: string;
  /** When its file last changed, epoch ms. To mark a report read does not count. */
  at: number;
  /** Its own project, else that of the mission it belongs to. */
  project?: string;
  status?: string;
  reviewed?: boolean;
  job?: string;
  tags?: string[];
  /** Of a mission: what its status is changed by. */
  slug?: string;
}
export interface LibraryPage {
  rows: ListedDocument[];
  /** Documents that are listed by their name and place, because their header can't be read. */
  headers: PageError[];
  /** The status of the missions that are in work, as the workspace names it, if it has one. */
  active?: string;
}

/** The row of an item. `missionProject`: the project of the mission it belongs to, where it names none itself. */
export const listed = (i: Item, missionProject: () => string | undefined): ListedDocument => ({
  id: i.id, kind: i.kind, title: displayTitle(i), at: i.mtime,
  project: (i.project as string | undefined) ?? missionProject(),
  status: i.status && i.kind !== "report" ? String(i.status) : undefined,
  reviewed: i.kind === "report" ? i.reviewed : undefined,
  job: i.job, tags: i.tags.length ? i.tags.map((t) => String(t).trim().toLowerCase()) : undefined,
  slug: i.kind === "mission" ? (i.slug ?? i.mission) : undefined,
});

export const loadLibraryPage = pageLoader("The library", { rows: [], headers: [] } as LibraryPage, () => {
  const { items, problems } = readItems();
  const said = (header: boolean) => problems.filter((p) => Boolean(p.header) === header).map((p) => ({ name: placeOf(p.id), reason: p.reason, item: p.id.endsWith(".md") }));
  const partial = said(false);
  if (!items.length && partial.length) throw new Error(partial.map((p) => `${p.name}: ${p.reason}`).join(". "));

  const project = (item: Item) => item.project as string | undefined;
  const ofMission = new Map(items.filter((i) => i.kind === "mission" && project(i)).map((i) => [i.mission ?? i.slug, project(i)]));
  const rows = items.map((i) => listed(i, () => (i.mission ? ofMission.get(i.mission) : undefined)));
  const active = loadViewsConfig().find((v) => v.id === "missions-active")?.filter?.status;
  return {
    rows, headers: said(true), active, partial,
    counts: { unread: rows.filter((r) => r.kind === "report" && !r.reviewed).length, active: active ? rows.filter((r) => r.kind === "mission" && r.status === active).length : null },
  };
});
