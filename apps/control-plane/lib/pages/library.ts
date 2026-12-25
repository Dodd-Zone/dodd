// The loader of the Library: every document of the workspace, from one scan. Pinned by scripts/library-read.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { HEADER_TOO_LARGE } from "@dodd/core-lib/frontmatter";
import { CONTENT_ROOT } from "@/lib/config";
import { reuseWhileUnchanged } from "@/lib/content-watch";
import { taskStore, workspaceToday } from "@/lib/data/tasks";
import { displayTitle } from "@/lib/format/display";
import { loadViewsConfig, readItems, type Item } from "@/lib/scan";
import { FOLDERS, placeOf, shortName, UNREADABLE, type DocumentState } from "./library-fields";
import { pageLoader, type PageError } from "./page-view";
import { stateOf } from "./task-fields";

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
  /** The word in its file. What people read is `stateOfDocument` in library-fields.ts. */
  status?: string;
  /** Of a task: how the page Tasks says it. Only the server has the settings that name a status. */
  state?: DocumentState;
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

/** What the page Tasks says about each task, by its place. Without the task settings nothing is known, and the word of its file is read. */
export function taskStates(): ReadonlyMap<string, DocumentState> {
  const folder = path.join(CONTENT_ROOT, "tasks");
  if (!fs.existsSync(folder)) return new Map();
  return reuseWhileUnchanged("task-states", [folder], () => {
    try {
      const store = taskStore(), { statuses } = store.settings(), today = workspaceToday();
      return new Map<string, DocumentState>(store.list().map((t) => {
        if (t.broken) return [t.path, UNREADABLE];
        const state = stateOf(t, statuses, today);
        return [t.path, state.kind === "late" ? { ...state, word: stateOf({ ...t, due: undefined }, statuses, today).label } : state];
      }));
    } catch {
      return null;
    }
  }, (states) => states !== null) ?? new Map();
}

/** The row of an item. `missionProject`: the project of the mission it belongs to, where it names none itself. `states`: taskStates(). */
export const listed = (i: Item, missionProject: () => string | undefined, states: ReadonlyMap<string, DocumentState>): ListedDocument => ({
  id: i.id, kind: i.kind, title: displayTitle(i), at: i.mtime,
  project: (i.project as string | undefined) ?? missionProject(),
  status: i.status && i.kind !== "report" && states.get(i.id)?.label !== UNREADABLE.label ? String(i.status) : undefined,
  state: states.get(i.id),
  reviewed: i.kind === "report" ? i.reviewed : undefined,
  job: i.job, tags: i.tags.length ? i.tags.map((t) => String(t).trim().toLowerCase()) : undefined,
  slug: i.kind === "mission" ? (i.slug ?? i.mission) : undefined,
});

export const loadLibraryPage = pageLoader("The library", { rows: [], headers: [] } as LibraryPage, () => {
  const { items, problems } = readItems();
  // The sentence names a document as the list does; its place and the reader's own words are in the fold.
  const partial = problems.filter((p) => !p.header).map((p) => ({ name: FOLDERS[p.id] ?? shortName(p.id), reason: `${placeOf(p.id)}: ${p.reason}`, item: p.id.endsWith(".md") }));
  if (!items.length && partial.length) throw new Error(partial.map((p) => p.reason).join(". "));
  const damaged = new Map(problems.filter((p) => p.header).map((p) => [p.id, p.reason.replace(/[:.]$/, "")]));
  const wrong = (reason: string) => (reason === HEADER_TOO_LARGE ? reason : `the lines between the two "---" at the top aren't valid YAML (${reason})`);
  const headers = items.filter((i) => damaged.has(i.id)).map((i) => ({ name: displayTitle(i), reason: `${placeOf(i.id)}: ${wrong(damaged.get(i.id)!)}.`, item: true }));

  const project = (item: Item) => item.project as string | undefined;
  const ofMission = new Map(items.filter((i) => i.kind === "mission" && project(i)).map((i) => [i.mission ?? i.slug, project(i)]));
  const states = taskStates();
  const rows = items.map((i) => listed(i, () => (i.mission ? ofMission.get(i.mission) : undefined), states));
  const active = loadViewsConfig().find((v) => v.id === "missions-active")?.filter?.status;
  return {
    rows, headers, active, partial,
    counts: { unread: rows.filter((r) => r.kind === "report" && !r.reviewed).length, active: active ? rows.filter((r) => r.kind === "mission" && r.status === active).length : null },
  };
});
