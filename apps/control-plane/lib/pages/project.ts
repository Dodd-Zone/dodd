// What the page of one project reads (app/projects/[key]). findProject says which project it is, before anything is sent: only it can still
// answer "there is none". The other loaders fill the header and what the tabs share; each fails for itself and names what it could not read.
// Pinned by scripts/project-page.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import { invalidManifestMessage, readMachineRegistry, readProjectDocuments, ProjectRegistryError, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { loadTaskSettings } from "@dodd/tasks";
import type { CountFlow, CountsUnread, ProjectCountRow } from "@dodd/tasks/counts";
import { CONTENT_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadCounts } from "@/lib/data/counts";
import { readDoc } from "@/lib/data/doc-cache";
import { loadMissionCheckpoints } from "@/lib/data/mission-checkpoints";
import { loadProjects } from "@/lib/data/projects";
import { workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import { loadTies } from "@/lib/data/ties";
import type { Checkpoint } from "@/lib/mission-checkpoints";
import { resolveBranding, type Branding } from "@/lib/project-branding";
import type { Tie } from "@/lib/ties";
import { pageLoader, type PageError } from "./page-view";
import { projectState, type ProjectState } from "./projects";
import { counted } from "./words";

/** The project as its file says it, or as the task settings do where it has none. */
export interface OpenProject {
  key: string;
  name: string;
  purpose?: string;
  repos: { id: string; remote: string }[];
  /** null: only the task settings know this project. */
  record: ManifestRecord | null;
  branding: Branding;
}
/** `unread`: whether there is such a project can't be said, or its file can't be used. */
export type FoundProject = { project: OpenProject } | { none: true } | { unread: PageError };

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Why a folder can't be listed. One that isn't there can: nothing is in it. Some stores take a folder they may not look at for none. */
export function whyUnread(...at: string[]): string | null {
  try {
    fs.readdirSync(path.join(CONTENT_ROOT, ...at));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") return `The folder content/${at.join("/")} can't be read. Check who may open it, then retry.`;
  }
  return null;
}

/** The missions whose README is there but can't be used. No list names them, and whose they are can't be said, so each project's page does. */
const lostMissions = cache((): PageError[] => {
  let folders: fs.Dirent[];
  try {
    folders = fs.readdirSync(path.join(CONTENT_ROOT, "missions"), { withFileTypes: true });
  } catch {
    return []; // whyUnread() says so for the whole folder
  }
  return folders.flatMap((entry): PageError[] => {
    if (!entry.isDirectory() || /^[_.]/.test(entry.name)) return [];
    const at = `content/missions/${entry.name}/README.md`, file = path.join(CONTENT_ROOT, "missions", entry.name, "README.md");
    const doc = readDoc(file);
    if (doc) return doc.headerError ? [{ name: entry.name, reason: `The header of ${at} is not valid, so whose mission it is isn't known. Correct it, then retry.` }] : [];
    try {
      fs.statSync(file);
    } catch (err) {
      if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return [];
    }
    return [{ name: entry.name, reason: `${at} can't be read, so whose mission it is isn't known. Check who may open it, then retry.` }];
  });
});

export const findProject = cache((key: string): FoundProject => {
  const invalid: InvalidProjectManifest[] = [];
  let records: ManifestRecord[];
  try {
    records = readProjectDocuments(WORKSPACE_ROOT, (issue) => invalid.push(issue)).canonical;
  } catch (err) {
    return { unread: { name: "content/projects", reason: err instanceof ProjectRegistryError ? err.message : reasonOf(err) } };
  }
  const record = records.find(({ manifest }) => manifest.key === key);
  if (record) {
    const { name, purpose, repos = [], branding } = record.manifest;
    return { project: { key, name, purpose, repos: repos.map(({ id, remote }) => ({ id, remote })), record, branding: resolveBranding(path.join(WORKSPACE_ROOT, record.directory), branding) } };
  }
  // A file whose key can't be made out may be the one that was asked for.
  const broken = invalid.find((i) => i.keys.includes(key)) ?? invalid.find((i) => i.identityIncomplete);
  if (broken) return { unread: { name: broken.file, reason: invalidManifestMessage(broken.file) } };
  const tasks = whyUnread("tasks");
  if (tasks) return { unread: { name: "content/tasks", reason: tasks } };
  const settings = loadTaskSettings(CONTENT_ROOT, records);
  const row = settings.projects.find((p) => p.key === key);
  if (row) return { project: { key, name: row.name, purpose: row.description, repos: [], record: null, branding: resolveBranding("", row.color ? { accent: row.color } : undefined) } };
  if (settings.error) return { unread: { name: "content/tasks/settings.yaml", reason: settings.error.split("\n")[0]! } };
  return { none: true };
});

/** `path`: the folder on this PC, as .dodd/machine.yaml says. `unset`: it names none. */
export interface LocalRepo { id: string; remote: string; path: string | null; state: "ok" | "missing" | "unread" | "unset" }
export interface ProjectFacts {
  state: ProjectState;
  /** The last change of its tasks, missions and sessions, in ms. */
  lastActivity: number | null;
  /** How many of its missions are active. */
  missions: number | null;
  repos: LocalRepo[];
}

async function localRepos(key: string, repos: OpenProject["repos"]): Promise<{ repos: LocalRepo[]; partial: PageError[] }> {
  if (!repos.length) return { repos: [], partial: [] };
  let bases: Record<string, { base?: string }> = {};
  const partial: PageError[] = [];
  try {
    bases = readMachineRegistry(WORKSPACE_ROOT).registry.projects?.[key]?.repos ?? {};
  } catch (err) {
    partial.push({ name: ".dodd/machine.yaml", reason: reasonOf(err) });
  }
  return {
    partial,
    repos: await Promise.all(repos.map(async ({ id, remote }): Promise<LocalRepo> => {
      const at = bases[id]?.base;
      if (!at) return { id, remote, path: null, state: partial.length ? "unread" : "unset" };
      const state = await fs.promises.stat(at).then((s) => (s.isDirectory() ? "ok" : "missing"), (err: NodeJS.ErrnoException) => (err.code === "ENOENT" || err.code === "ENOTDIR" ? "missing" : "unread"));
      return { id, remote, path: at, state };
    })),
  };
}

const NO_FACTS: ProjectFacts = { state: "Unknown", lastActivity: null, missions: null, repos: [] };

/** How the project stands, by the rule of the Projects list, and where its repositories are. */
export const loadProjectFacts = pageLoader("This project", NO_FACTS, async (key: string) => {
  const found = findProject(key);
  const { repos, partial } = await localRepos(key, "project" in found ? found.project.repos : []);
  const read = await loadProjects();
  const project = read.ok ? read.model.detail(key) : null;
  if (!read.ok || !project) return { ...NO_FACTS, repos, partial: [...partial, { name: "Tasks and missions", reason: read.ok ? "The project is not listed any more" : read.error }] };

  const tasks = whyUnread("tasks");
  const missions = read.unread.items ?? whyUnread("missions");
  const lost = missions ? [] : lostMissions();
  const work = {
    status: project.status, overdue: project.late, dueToday: project.dueToday, decisions: read.unread.questions ? null : project.questions, lastActivity: project.lastActivity,
    tasksUnread: Boolean(tasks) || read.model.unreadable.some((t) => t.project === key || !t.project), activityUnread: Boolean(missions) || lost.length > 0,
  };
  return {
    state: projectState(work, workspaceToday(), workspaceTimeZone()),
    lastActivity: project.lastActivity,
    missions: missions || lost.length ? null : project.missions.filter((m) => m.status === "active").length,
    repos,
    partial: [
      ...partial,
      ...(tasks ? [{ name: "Tasks", reason: tasks }] : []),
      ...(missions ? [{ name: "Missions", reason: missions }] : lost),
      ...(read.unread.questions ? [{ name: "Questions", reason: `Which questions wait is not known. The system says: ${read.unread.questions}` }] : []),
    ],
  };
});

export type ProjectFigures = Pick<ProjectCountRow, "open" | "overdue" | "waiting"> & { done: { now: number; before: number; days: number[] } | null };

/** The last seven days, today among them, against the seven before. A dropped task was never done. */
export function doneThisWeek(flow: CountFlow): ProjectFigures["done"] {
  if (!flow) return null;
  const days = flow.map((d) => d.done);
  const sum = (of: number[]) => of.reduce((n, d) => n + d, 0);
  return { now: sum(days.slice(-7)), before: sum(days.slice(-14, -7)), days };
}

const SOURCE: Record<string, string> = { tasks: "Tasks", waiting: "What waits for you" };
/** One line for each thing that can't be read, however many sources say it. */
export const sourcesOf = (unread: readonly CountsUnread[], of: (source: string) => string): PageError[] =>
  [...new Map(unread.map((u) => [`${u.source}\n${u.reason}`, { name: of(u.source), reason: u.reason }])).values()];

/** The project's numbers from the shared counter. They are never counted here. */
export const loadProjectFigures = pageLoader("The numbers", { figures: null } as { figures: ProjectFigures | null }, async (key: string) => {
  const { projects, unread } = await loadCounts();
  const row = projects.find((p) => p.key === key);
  const tasks = whyUnread("tasks");
  return {
    figures: row && !tasks ? { open: row.open, overdue: row.overdue, waiting: row.waiting, done: doneThisWeek(row.flow) } : null,
    partial: [...(tasks ? [{ name: "Tasks", reason: tasks }] : []), ...sourcesOf(unread.filter((u) => u.source !== "jobs"), (source) => SOURCE[source] ?? SOURCE.waiting!)],
  };
});

/** Who works on the project and what waits in it; `missions`: the same for each of its missions that has any. */
export interface ProjectTies extends Tie { missions: Record<string, Tie>; unread: string[] }
const NO_TIES: ProjectTies = { waiting: [], working: [], missions: {}, unread: [] };

/** The slow one: what it says is filled in where it belongs. Often a source of it is partial, so a page says so only where it matters. */
export const loadProjectTies = pageLoader("Who works on this project", NO_TIES, async (key: string) => {
  const [ties, read] = await Promise.all([loadTies(), loadProjects()]);
  const own = read.ok ? read.model.detail(key)?.missions.map((m) => m.slug) ?? [] : [];
  return {
    ...(ties.projects[key] ?? { waiting: [], working: [] }),
    missions: Object.fromEntries(own.flatMap((slug) => (ties.missions[slug] ? [[slug, ties.missions[slug]]] : []))),
    unread: [...new Set(ties.unread.map((u) => u.source))],
    partial: sourcesOf(ties.unread.filter((u) => u.source === "presence"), () => "Agents"),
  };
});

export interface ListedMission {
  slug: string;
  title: string;
  /** The word in its file: "active", "on-hold". */
  status: string;
  lastActivity: number;
  /** Its checkpoints: the roadmap steps that name it. */
  progress: { total: number; done: number; running: number; waiting: number; blocked: number };
}

function progressOf(checkpoints: Checkpoint[] = []): ListedMission["progress"] {
  const is = (status: Checkpoint["status"]) => checkpoints.filter((c) => c.status === status).length;
  return { total: checkpoints.length - is("dropped"), done: is("done"), running: is("doing"), waiting: is("waiting"), blocked: is("blocked") };
}

/** The project's missions, the last changed first. */
export const loadProjectMissions = pageLoader("Missions", { rows: [] as ListedMission[] }, async (key: string) => {
  const refused = whyUnread("missions");
  if (refused) throw new Error(refused);
  const read = await loadProjects();
  if (!read.ok) throw new Error(read.error);
  if (read.unread.items) throw new Error(read.unread.items);
  const roadmaps = whyUnread("roadmaps");
  const { bySlug, unreadable } = loadMissionCheckpoints();
  const missions = read.model.detail(key)?.missions ?? [];
  return {
    rows: missions.map(({ slug, title, status, lastActivity }) => ({ slug, title, status, lastActivity, progress: progressOf(bySlug.get(slug)) })).sort((a, b) => b.lastActivity - a.lastActivity),
    partial: [...lostMissions(), ...(roadmaps || unreadable ? [{ name: "Checkpoints", reason: `${roadmaps ?? `${counted(unreadable, "roadmap")} can't be read.`} Missions can have more checkpoints than are counted here.` }] : [])],
  };
});
