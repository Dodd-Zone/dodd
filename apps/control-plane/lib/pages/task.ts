// The loader of one task, for its panel and its own page: the file, and what is tied to it. What can't be read of that is named in
// `partial`; only a file that isn't there makes the task missing, or `trashed`.
// Pinned by scripts/task-record.selftest.ts.

import path from "node:path";
import { deliverTaskAnswersFor, listComments, type TaskComment } from "@dodd/tasks";
import { slugsNamedBy } from "@dodd/tasks/derive";
import { projectKeyOfChoices } from "@dodd/tasks/selectors";
import type { CleanHtml } from "@dodd/ui/document/html";
import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { statPaths } from "@/lib/data/fs-browse";
import { missionSlugs, readMission, readmeOf } from "@/lib/data/missions";
import { cantRead, withoutPath } from "@/lib/data/read-error";
import { taskChipsFor } from "@/lib/data/task-chips";
import { projectChoices, taskStore, workspaceToday } from "@/lib/data/tasks";
import { entriesIn, statOf, tiesOfTask, type StepOfTask } from "@/lib/data/ties";
import { resolveWikiLink } from "@/lib/links";
import { makeLogger } from "@/lib/logger";
import { renderMarkdown } from "@/lib/markdown";
import { classifyLink, isAbsolutePath } from "@/lib/task-links";
import type { ProjectChoice, Task, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";
import { missionHomes, type TieAgent, type TieUnread } from "@/lib/ties";
import type { PageError } from "./page-view";
import { recordLoader } from "./record-view";
import { stateOf } from "./task-fields";
import { notesOf, withoutChecklist } from "./task-text";
import { isRefused } from "./words";

export interface TaskNote extends Pick<TaskComment, "id" | "at" | "author" | "session" | "text"> {
  html: CleanHtml;
}
export interface TaskPath {
  /** As it stands in the task. */
  path: string;
  /** `outside`: not in a folder Dodd may look into, so whether it is there is not known. */
  kind: "dir" | "file" | "missing" | "outside";
}
export interface TaskRecord {
  task: Task;
  state: ReturnType<typeof stateOf>;
  /** Its notes without the checklist, as HTML. */
  notes: CleanHtml;
  /** The key of its project, also where the task is still filed under a former name; null without one that is registered. */
  project: string | null;
  missions: { slug: string; title: string }[];
  steps: StepOfTask[];
  working: TieAgent[];
  paths: TaskPath[];
  /** Pull requests, issues and other pages, and items of the library. Without `href` it leads nowhere. */
  links: { label: string; href?: string }[];
  /** `null`: they can't be read. */
  comments: TaskNote[] | null;
  chips: DashboardTaskChip[];
  /** What its properties can be. */
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  projects: ProjectChoice[];
  today: string;
}

const log = makeLogger("tasks");
const ID = /^T-\d{4,}$/;
/** Other programs empty a file before they write it. One that was written so short ago is read again after AGAIN_MS before it is called damaged. */
const FRESH_MS = 1000, AGAIN_MS = 150;
const isFresh = (file: string) => { try { return Math.abs(Date.now() - (statOf(file)?.mtimeMs ?? 0)) < FRESH_MS; } catch { return false; } };
const at = (file: string) => path.join(CONTENT_ROOT, file);
const NAMES: Record<string, string> = { roadmap: "Roadmaps", presence: "Working agents" };

function readComments(id: string, partial: PageError[]): TaskNote[] | null {
  try {
    // An answer that belongs here arrives first. If that fails it stays pending, and the comments are still shown.
    deliverTaskAnswersFor({ stateDir: STATE_ROOT, contentDir: CONTENT_ROOT }, id);
  } catch (err) {
    log.warn("answer delivery failed", { id, error: (err as Error).message });
  }
  const inContent = (file: string) => path.relative(CONTENT_ROOT, file).replaceAll(path.sep, "/");
  try {
    const unread: string[] = [];
    const comments = listComments(CONTENT_ROOT, id, (file, what) => {
      unread.push(typeof what === "number" ? `${what === 1 ? "One line" : `${what} lines`} of content/${inContent(file)} can't be read.` : cantRead(inContent(file), what));
    });
    partial.push(...unread.map((reason) => ({ name: "Comments", reason: comments.length ? `${reason} The others are shown.` : reason })));
    // "None yet" would be a guess.
    if (unread.length && !comments.length) return null;
    return comments.map(({ id, at, author, session, text }) => ({ id, at, author, text, html: inTask(text), ...(session ? { session } : {}) }));
  } catch (err) {
    partial.push({ name: "Comments", reason: cantRead(inContent((err as NodeJS.ErrnoException).path ?? at(`tasks/comments/${id}.jsonl`)), err) });
    return null;
  }
}

/** The missions it names, or without one the mission its project is about. */
function missionsOf(task: Task, homes: ReturnType<typeof missionHomes>, partial: PageError[]): TaskRecord["missions"] {
  try {
    const slugs = missionSlugs(), own = [...slugsNamedBy(task)].filter((slug) => slugs.includes(slug)), home = homes.get(task.project ?? "");
    return (own.length || !home ? own : [home]).flatMap((slug) => {
      const mission = readMission(slug);
      if (mission && "unread" in mission) partial.push({ name: `content/${readmeOf(slug)}`, reason: mission.unread });
      return mission ? [{ slug, title: "unread" in mission ? slug : mission.title }] : [];
    });
  } catch (err) {
    partial.push({ name: "content/missions", reason: (err as Error).message });
    return [];
  }
}

const itemHref = (id: string) => `/library?item=${encodeURIComponent(id)}`;
const inTask = (markdown: string) => renderMarkdown(markdown, { itemHref });

/** What it links to, without the missions, which stand under the linked records. */
function linksOf(task: Task, missions: TaskRecord["missions"]): TaskRecord["links"] {
  const known = new Set(missions.map((m) => m.slug));
  return [...new Set([...(task.links ?? []), ...(task.refs ?? [])])].flatMap((value) => {
    const link = classifyLink(value);
    if (link.kind === "url") return [{ label: link.label, href: link.href }];
    if (link.kind === "text") return task.links?.includes(value) ? [{ label: link.text }] : [];
    if (link.kind !== "wiki" || [...slugsNamedBy({ links: [value] })].some((slug) => known.has(slug))) return [];
    const item = resolveWikiLink(link.target);
    return [{ label: item?.title || link.label, ...(item ? { href: itemHref(item.id) } : {}) }];
  });
}

/** The files and folders it is about. A part of a path is one of the workspace. */
function pathsOf(task: Task): TaskPath[] {
  const kindOf = (value: string) => classifyLink(value).kind;
  const paths = [...new Set([...(task.refs ?? []).filter((ref) => !["url", "wiki"].includes(kindOf(ref))), ...(task.links ?? []).filter((link) => kindOf(link) === "path")])];
  const whole = paths.map((p) => (isAbsolutePath(p) ? p : path.resolve(WORKSPACE_ROOT, p)));
  const kinds = statPaths(whole);
  return paths.map((p, i) => ({ path: p, kind: kinds[whole[i]!] ?? "outside" }));
}

export const loadTask = recordLoader<TaskRecord>("Task", async (id) => {
  if (!ID.test(id)) return null; // it becomes a part of a path
  const store = taskStore();
  // The store takes a folder that it may not look into for an empty one: the task would look deleted.
  const look = (folder: string) => {
    try {
      entriesIn(at(folder));
    } catch (err) {
      throw new Error(cantRead(folder, err).replace("the file", "the folder"));
    }
  };
  look("tasks");
  let task = store.get(id);
  if (task?.broken && !isRefused(task.broken) && isFresh(at(task.path))) {
    await new Promise((soon) => setTimeout(soon, AGAIN_MS));
    task = store.get(id);
  }
  if (!task) {
    look(".trash/tasks");
    const trashed = store.trashed().find((t) => t.id === id);
    return trashed ? { trashed: trashed.title } : null;
  }
  const partial: PageError[] = [];
  if (task.broken) partial.push({ name: `content/${task.path}`, reason: `${withoutPath(task.broken)}. ${isRefused(task.broken) ? "Check the file" : "Repair the file by hand"}; until then it can't be changed here.` });
  const settings = store.settings(), settingsFile = "tasks/settings.yaml";
  try {
    statOf(at(settingsFile)); // as with the comments
    if (settings.error) partial.push({ name: `content/${settingsFile}`, reason: `${withoutPath(settings.error.split("\n")[0]!).replace(/[:.]$/, "")}. The built-in statuses are used.` });
  } catch (err) {
    partial.push({ name: `content/${settingsFile}`, reason: cantRead(settingsFile, err) });
  }
  const all = store.list();
  const unread: TieUnread[] = [];
  const { steps, working } = tiesOfTask(id, all, unread);
  partial.push(...unread.map(({ source, reason }) => ({ name: NAMES[source] ?? source, reason })));

  const projects = projectChoices(all);
  const project = projectKeyOfChoices(projects)(task.project);
  const today = workspaceToday();
  const missions = missionsOf(task, missionHomes(settings.projects), partial);
  const { statuses } = settings;
  return {
    task, state: stateOf(task, statuses, today), notes: inTask(task.broken ? "" : withoutChecklist(notesOf(task.body))),
    project: projects.some((p) => p.group === "project" && p.value === project) ? project : null,
    missions, steps, working, paths: pathsOf(task), links: linksOf(task, missions),
    comments: readComments(id, partial), chips: taskChipsFor([task])[id] ?? [],
    statuses, priorities: settings.priorities, projects, today, partial,
  };
});
