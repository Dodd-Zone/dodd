// What the page of one project reads (app/projects/[key]). findProject says which project it is, before anything is sent: only it can still
// answer "there is none". The other loaders fill the header and what the tabs share; each fails for itself and names what it could not read.
// Pinned by scripts/project-page.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import { invalidManifestMessage, readMachineRegistry, readProjectDocuments, ProjectRegistryError, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { loadTaskSettings, projectResolver } from "@dodd/tasks";
import { mayLack, type CountFlow, type CountSeries, type CountsUnread, type ProjectCountRow } from "@dodd/tasks/counts";
import { slugsNamedBy } from "@dodd/tasks/derive";
import { CONTENT_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadCounts } from "@/lib/data/counts";
import { readDoc } from "@/lib/data/doc-cache";
import { loadProjects } from "@/lib/data/projects";
import { taskStore } from "@/lib/data/tasks";
import { loadTies } from "@/lib/data/ties";
import { resolveBranding, type Branding } from "@/lib/project-branding";
import type { Tie } from "@/lib/ties";
import type { MissionsView } from "./mission-fields";
import { loadMissionsPage } from "./missions";
import { pageLoader, type PageError } from "./page-view";
import { listedProject, type ProjectState } from "./projects";
import { whyUnread } from "./unread";
import { counted } from "./words";

/** The project as its file says it, or as the task settings do where it has none. */
export interface OpenProject {
  key: string;
  name: string;
  purpose?: string;
  repos: { id: string; remote: string }[];
  /** null: only the task settings know this project. */
  record: ManifestRecord | null;
  /** Then the file it has in the form of before, which names its key as `project`. */
  oldFile?: string;
  branding: Branding;
}
/** `unread`: whether there is such a project can't be said, or its file can't be used. */
export type FoundProject = { project: OpenProject } | { none: true } | { unread: PageError };

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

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
  let records: ManifestRecord[], old: ReturnType<typeof readProjectDocuments>["legacy"];
  try {
    ({ canonical: records, legacy: old } = readProjectDocuments(WORKSPACE_ROOT, (issue) => invalid.push(issue)));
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
  if (row) {
    const file = old.find(({ data }) => (data as { project?: unknown } | null)?.project === key);
    return { project: { key, name: row.name, purpose: row.description, repos: [], record: null, oldFile: file && `${file.directory}/project.yaml`, branding: resolveBranding("", row.color ? { accent: row.color } : undefined) } };
  }
  if (settings.error) return { unread: { name: "content/tasks/settings.yaml", reason: settings.error.split("\n")[0]! } };
  return { none: true };
});

/** `path`: the folder on this PC, as .dodd/machine.yaml says. `unset`: it names none. */
export interface LocalRepo { id: string; remote: string; path: string | null; state: "ok" | "missing" | "unread" | "unset" }
export interface ProjectFacts {
  state: ProjectState;
  /** The last change of its tasks, missions and sessions, in ms. */
  lastActivity: number | null;
  /** How many of its missions are active; null: the missions can't be read. */
  missions: number | null;
  /** Missions of nobody knows which project, because their file can't be read: the number of missions is then "at least". */
  lostMissions: number;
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

const NO_FACTS: ProjectFacts = { state: "Unknown", lastActivity: null, missions: null, lostMissions: 0, repos: [] };

/** How the project stands, as in the Projects list, and where its repositories are. */
export const loadProjectFacts = pageLoader("This project", NO_FACTS, async (key: string) => {
  const found = findProject(key);
  const { repos, partial } = await localRepos(key, "project" in found ? found.project.repos : []);
  const read = await loadProjects();
  const project = read.ok ? read.model.detail(key) : null;
  const tasks = whyUnread("tasks");
  if (!read.ok || !project) return { ...NO_FACTS, repos, partial: [...partial, tasks ? { name: "Tasks", reason: tasks } : { name: "Tasks and missions", reason: read.ok ? "The project is not listed any more" : read.error }] };

  const missions = read.unread.items ?? whyUnread("missions");
  const lost = missions ? [] : lostMissions();
  // What a mission of this project has lost. One whose own file is lost may be another's: `lost`.
  const sessions = missions ? [] : read.unread.lost?.filter((l) => project.missions.some((m) => m.slug === l.mission)) ?? [];
  return {
    state: listedProject(project).state,
    lastActivity: project.lastActivity,
    missions: missions ? null : project.missions.filter((m) => m.status === "active").length,
    lostMissions: lost.length,
    repos,
    partial: [
      ...partial,
      ...(tasks ? [{ name: "Tasks", reason: tasks }] : []),
      // One damaged mission may be another project's: it is said at the number, and by name where the missions are listed.
      ...(missions ? [{ name: "Missions", reason: missions }] : []),
      ...sessions.map(({ reason }) => ({ name: "Sessions", reason: `This project may have changed later than its last activity says. Correct what can't be read, then retry. ${reason}` })),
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

/** What says that an agent works on a project: its record, the task it names, and the repositories of the project files. */
const AGENTS: Record<string, string> = { presence: "Agents", tasks: "Tasks", project: "content/projects" };
/** One line for each thing that can't be read, however many sources say it. */
export const sourcesOf = (unread: readonly CountsUnread[], of: (source: string) => string): PageError[] =>
  [...new Map(unread.map((u) => [`${u.source}\n${u.reason}`, { name: of(u.source), reason: u.reason }])).values()];

/** Why a number is "at least", in a few words: the first reason up to its first stop, and how many more there are. */
function whyShort(unread: readonly string[]): string {
  const reasons = [...new Set(unread.map((reason) => reason.split(/[:.](?:\s|$)/)[0]!))];
  return reasons.length > 1 ? `${reasons[0]}, and ${reasons.length - 1} more` : reasons[0] ?? "";
}

/** `short`: why the tasks' numbers and the waiting one are "at least". The number says it itself: nothing else on the page is wrong. */
export interface ProjectNumbers { figures: ProjectFigures | null; short: { tasks: string; waiting: string } }
const NO_NUMBERS: ProjectNumbers = { figures: null, short: { tasks: "", waiting: "" } };

/** The project's numbers from the shared counter. They are never counted here. Which of them are "at least" is what the Projects list says:
 *  the counter doesn't know whose a damaged file is. */
export const loadProjectFigures = pageLoader("The numbers", NO_NUMBERS, async (key: string) => {
  const counts = await loadCounts(), { projects, unread } = counts;
  const read = await loadProjects(counts), own = read.ok ? read.model.projects.find((p) => p.key === key) : undefined;
  const files = read.ok ? read.model.unreadable.filter((t) => !t.project || t.project === key).length : 0;
  const row = projects.find((p) => p.key === key);
  const tasks = whyUnread("tasks");
  const waiting = unread.filter((u) => u.source !== "jobs" && u.source !== "tasks" && mayLack(u, key));
  const noWaiting = row?.waiting.now === null;
  const inPart = (of: CountSeries): CountSeries => (own ? { ...of, partial: Boolean(own.tasksUnread) } : of);
  return {
    figures: row && !tasks ? { open: inPart(row.open), overdue: inPart(row.overdue), waiting: own ? { ...row.waiting, now: own.questions, partial: Boolean(own.atLeast) } : row.waiting, done: doneThisWeek(row.flow) } : null,
    short: {
      tasks: files ? `${counted(files, "task file")} can't be read` : own && !own.tasksUnread ? "" : whyShort(unread.flatMap((u) => (u.source === "tasks" ? u.reason : []))),
      waiting: noWaiting ? "" : whyShort(own ? own.waitingUnread ?? [] : waiting.map((u) => u.reason)),
    },
    partial: [...(tasks ? [{ name: "Tasks", reason: tasks }] : []), ...(noWaiting ? sourcesOf(waiting, () => "Waiting on me") : [])],
  };
});

/** Who works on the project and what waits in it; `missions`: the same for each of its missions that has any, and for those that its tasks name; `steps`: the steps that something holds. */
export interface ProjectTies extends Tie { missions: Record<string, Tie>; steps: Record<string, Tie>; unread: string[] }
const NO_TIES: ProjectTies = { waiting: [], working: [], missions: {}, steps: {}, unread: [] };

/** The missions that the project's tasks name, also those of no project or of another: a task leads to them on this page. */
function namedByTasks(key: string): string[] {
  if (whyUnread("tasks")) return []; // the page says so already
  const store = taskStore(), projectOf = projectResolver(store.settings());
  return store.list().flatMap((t) => (!t.broken && projectOf(t.project) === key ? [...slugsNamedBy(t)] : []));
}

/** The slow one: what it says is filled in where it belongs. Often a source of it is partial, so a page says so only where it matters. */
export const loadProjectTies = pageLoader("Who works on this project", NO_TIES, async (key: string) => {
  const [ties, read] = await Promise.all([loadTies(), loadProjects()]);
  const own = read.ok ? read.model.detail(key)?.missions.map((m) => m.slug) ?? [] : [];
  const here = new Set([...own, ...namedByTasks(key)]);
  return {
    ...(ties.projects[key] ?? { waiting: [], working: [] }),
    missions: Object.fromEntries(Object.entries(ties.missions).filter(([slug]) => here.has(slug))),
    steps: Object.fromEntries(Object.entries(ties.steps).filter(([, step]) => step.waiting.length)),
    unread: [...new Set(ties.unread.map((u) => u.source))],
    partial: sourcesOf(ties.unread.filter((u) => Object.hasOwn(AGENTS, u.source)), (source) => AGENTS[source]!),
  };
});

/** The project's missions as the Missions page has them, the last changed first. */
export const loadProjectMissions = pageLoader("Missions", { rows: [], statuses: [] } as MissionsView, async (key: string) => {
  const refused = whyUnread("missions");
  if (refused) throw new Error(refused);
  const { error, rows, statuses, partial } = await loadMissionsPage();
  if (error) throw new Error(error.reason);
  // Whose a damaged mission is can't be said, so each project names it: every one that the Missions page does, and what the header counts.
  const damaged = partial.filter((p) => p.item), names = new Set(damaged.map((p) => p.name));
  // A task that can't be read is said beside the tasks, and a folder of them that can't above every tab.
  const settings = whyUnread("tasks") ? "" : "content/tasks/settings.yaml";
  return {
    rows: rows.filter((m) => m.project === key).sort((a, b) => b.lastActivity.localeCompare(a.lastActivity)), statuses,
    partial: [...damaged, ...lostMissions().filter((p) => !names.has(p.name)).map((p) => ({ ...p, item: true })), ...partial.flatMap((p) => (p.roadmap ? [{ ...p, name: p.name.replace(/^content\/roadmaps\/?/, (found) => (found.endsWith("/") ? "Roadmaps: " : "Roadmaps")) }] : p.name === settings ? [{ ...p, name: "Task settings" }] : []))],
  };
});
