// The Overview reads its parts beside each other, and each one arrives by itself: a slow or a broken source holds up only its own part.

import { readWidget } from "@dodd/project-context/project-feeds";
import type { Task } from "@dodd/tasks";
import { WORKSPACE_ROOT } from "@/lib/config";
import { loadProjectWorktrees } from "@/lib/data/project-worktrees";
import { ago } from "@/lib/format/display";
import { loadFeedPage, type FeedEvent } from "@/lib/pages/feed";
import { pageLoader, type PageError, type PageView } from "@/lib/pages/page-view";
import { findProject, loadProjectMissions, type ListedMission } from "@/lib/pages/project";
import { whyUnread } from "@/lib/pages/unread";
import { loadRoadmapsPage, ofNobodyKnown, type ListedRoadmap } from "@/lib/pages/roadmaps";
import type { TasksView } from "@/lib/pages/task-fields";
import type { ProjectWorktrees } from "@/lib/project-worktrees";
import { widgetFeeds } from "@/lib/project-widgets";
import { loadProjectTasks } from "../tasks/load";

/** How many rows a part shows; its heading leads to the rest. */
/** Every worktree of the project, as far as anybody reads down: the Overview shows the first few and the rest on a press. */
const TASKS = 8, WORKTREES = 60, EVENTS = 8;

export interface Fact { id: string; label: string; state: "ok" | "invalid" | "revoked"; value?: string; unit?: string; asOf?: string }
export interface Facts { facts: Fact[]; /** How old the values of the feeds are; null: none comes from a feed. */ feeds: string | null }
export type RecentTask = Pick<Task, "id" | "key" | "title" | "owner" | "status" | "due">;
export interface RecentTasks extends Pick<TasksView, "statuses"> { rows: RecentTask[] }
export type RoadmapProgress = Pick<ListedRoadmap, "slug" | "title" | "counts">;
/** null: no pack brings worktrees, or the installed one is too old to say whose they are. */
export interface Worktrees { worktrees: Pick<ProjectWorktrees, "state" | "rows" | "total"> | null }

export interface Overview {
  facts: Promise<PageView<Facts>>;
  missions: Promise<PageView<{ rows: ListedMission[] }>>;
  roadmaps: Promise<PageView<{ rows: RoadmapProgress[]; others: number }>>;
  tasks: Promise<PageView<RecentTasks>>;
  worktrees: Promise<PageView<Worktrees>>;
  activity: Promise<PageView<{ rows: FeedEvent[] }>>;
}

const loadFacts = pageLoader("Project facts", { facts: [], feeds: null } as Facts, (key: string) => {
  const found = findProject(key);
  const defined = ("project" in found && found.project.record?.manifest.ui?.widgets) || [];
  const partial: PageError[] = [], fetched: string[] = [];
  const facts = defined.map(({ id, label, source }): Fact => {
    // The kept value of a feed: only Refresh asks for a new one.
    const read = readWidget(WORKSPACE_ROOT, key, { id, label, source }, { keepCache: true });
    if (read.state === "revoked") return { id, label, state: "revoked" };
    if (read.state !== "ok") {
      // One that has no value yet, or whose feed was not asked yet, is nothing that went wrong.
      if ("reason" in read) partial.push({ name: label, reason: `Its value can't be used (${read.reason}). Correct what writes it, then retry.` });
      return { id, label, state: "invalid" };
    }
    if (read.fetchedAt) fetched.push(read.fetchedAt);
    const { value, unit, updatedAt } = read.value;
    return { id, label: read.value.label ?? label, state: "ok", value: value === null ? "" : String(value), unit, asOf: updatedAt };
  });
  return { facts, partial, feeds: widgetFeeds(defined).length ? (fetched.length ? `Feed values fetched ${ago(fetched.sort()[0]!)}` : "No feed value cached") : null };
});

const loadRoadmapProgress = pageLoader("Roadmaps", { rows: [], others: 0 } as { rows: RoadmapProgress[]; others: number }, async (key: string) => {
  const all = await loadRoadmapsPage();
  if (all.error) throw new Error(all.error.reason);
  const own = all.rows.filter((r) => r.project === key), active = own.filter((r) => r.status === "active");
  return {
    rows: active.map(({ slug, title, counts }) => ({ slug, title, counts })),
    others: own.length - active.length,
    partial: [
      // Whose a roadmap is stands in the file that can't be read.
      ...all.partial.map(({ name }) => ({ name, reason: `content/roadmaps/${name} can't be read, so whose roadmap it is isn't known. Correct the file, then retry.` })),
      ...ofNobodyKnown(all.rows),
      ...active.flatMap(({ slug, streamErrors = [] }) => streamErrors.map(({ stream, reason }) => ({ name: `${slug}, stream ${stream}`, reason }))),
    ],
  };
});

const loadRecentTasks = pageLoader("Tasks", { rows: [], statuses: [] } as RecentTasks, async (key: string) => {
  const { rows, statuses, partial, error } = await loadProjectTasks(key);
  if (error) throw new Error(error.reason);
  const newest = rows.filter((t) => !t.broken).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, TASKS);
  return { rows: newest.map(({ id, key: name, title, owner, status, due }) => ({ id, key: name, title, owner, status, due })), statuses, partial };
});

const loadWorktrees = pageLoader("Worktrees", { worktrees: null } as Worktrees, (key: string) => {
  const read = loadProjectWorktrees(key, WORKTREES);
  if (!read) return { worktrees: null };
  const { state, rows, total, unread } = read;
  return { worktrees: state === "off" || state === "old" ? null : { state, rows, total }, partial: unread.map(({ source, reason }) => ({ name: source === "project" ? "content/projects" : source, reason })) };
});

const loadActivity = pageLoader("Recent activity", { rows: [] as FeedEvent[] }, async (key: string) => {
  const { rows, read, partial, error } = await loadFeedPage(`project=${encodeURIComponent(key)}`);
  if (error) throw new Error(error.reason);
  // The Feed takes a project that it doesn't know out of its filter, and would then show everybody's.
  if ((JSON.parse(read) as { project?: string[] }).project?.join() !== key) throw new Error("Its events can't be told from those of other projects. Retry.");
  return { rows: rows.slice(0, EVENTS), partial };
});

export const loadOverview = pageLoader("The overview", {} as Overview, (key: string) => ({
  facts: loadFacts(key), missions: loadProjectMissions(key), roadmaps: loadRoadmapProgress(key), tasks: loadRecentTasks(key), worktrees: loadWorktrees(key), activity: loadActivity(key),
}));
