// What the project pages show, built from what the workspace already holds (G2a, G2b). Pure: the
// loader (lib/data/projects.ts) reads the manifests, the task store, the mission items and the open
// questions and hands them here, so the page, its states and its tests share one shape.
//
// A project is listed when it has a project.yaml (`source: "manifest"`) or when task settings still
// carry it as a row with no manifest (`source: "tasks"`, a legacy row). A manifest that does not
// validate is listed apart as `invalid`, so one broken file never hides the others.

import { normalizeProjectName, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
import type { ProjectKeyOf, Task, TaskProject } from "@dodd/tasks";
import { isDueToday, isOpen, isOverdue } from "@dodd/tasks/derive";
import { missionHomes, projectsOfHomes } from "./ties";

export type ProjectStatus = "active" | "paused" | "archived";

export interface ProjectMission {
  slug: string;
  title: string;
  status: string;
  href: string;
  /** In ms (lib/mission-activity.ts). */
  lastActivity: number;
}

export interface ProjectCard {
  key: string;
  name: string;
  status: ProjectStatus;
  kind?: string;
  purpose?: string;
  aliases: string[];
  accent?: string;
  repos: string[];
  /** Where the project comes from: a project.yaml, or only a row in the task settings. */
  source: "manifest" | "tasks";
  open: number;
  closed: number;
  late: number;
  dueToday: number;
  /** What waits for the owner (`ProjectInput.waiting`); null: not known. */
  questions: number | null;
  /** More may wait than `questions` says: something could only be read in part. */
  atLeast?: boolean;
  /** Why, a sentence for each thing that could not be read. */
  waitingUnread?: string[];
  /** A task file that can't be read is this project's, or may be: its numbers of tasks can be too low. */
  tasksUnread?: boolean;
  /** The last change of its tasks, missions and sessions, in ms. */
  lastActivity: number | null;
  /** The same of its missions and their sessions: it may have changed later. */
  activityUnread?: boolean;
  missions: ProjectMission[];
}

export interface ProjectDetail extends ProjectCard {
  revision?: string;
}

export interface ProjectsModel {
  projects: ProjectCard[];
  /** Manifests that did not validate: the file, the key it gives (or its folder), and the open tasks under its names that no listed project has. */
  invalid: { file: string; key: string; open: number }[];
  /** Open tasks with no project. */
  unassigned: number;
  /** Task files that can't be read, in no other number here. `project`: the project of their key, if that can still be read. */
  unreadable: { id: string; path: string; why: string; project: string | null }[];
  /** Open tasks whose stored project label no project claims (the store keeps a free-text label as it is). With the projects' own, `unassigned` and `invalid` they are every open task that can be read. */
  otherLabels: { label: string; open: number }[];
}

export interface ProjectInput {
  manifests: readonly ManifestRecord[];
  invalid: readonly InvalidProjectManifest[];
  /** The task settings' projects (a manifest's project is in this list too). */
  settingsProjects: readonly TaskProject[];
  tasks: readonly Task[];
  projectOf: ProjectKeyOf;
  missions: readonly { slug: string; id: string; title: string; status: string | null; project?: string; lastActivity: number }[];
  questions: readonly { id: string; question: string; taskId?: string | null }[];
  /** What waits for the owner in a project, everything that does and not only questions (lib/data/projects.ts).
   *  Without it: the open questions of the project's tasks. */
  waiting?: (key: string) => Pick<ProjectCard, "questions" | "atLeast" | "waitingUnread">;
  /** No task can be read. A single file that can't is among `tasks`. */
  tasksShut?: boolean;
  /** The missions of which something can't be read; null: whose it is can't be said, so it may be any project's. */
  lostIn?: readonly (string | null)[];
  today: string;
}

/** Whose a task is by its key, where its file can't be read. */
export const projectOfKey = (task: Task, projectOf: ProjectKeyOf) => projectOf(task.key?.replace(/-\d+$/, ""));

export function buildProjects(input: ProjectInput): ProjectsModel & { detail: (key: string) => ProjectDetail | null } {
  const { projectOf, today } = input;
  // The store stands in for a file it can't read with an open task that has no project: nothing true could be counted from it.
  const tasks = input.tasks.filter((t) => !t.broken);
  const unreadable = input.tasks.flatMap((t) => (t.broken ? [{ id: t.id, path: `content/${t.path}`, why: t.broken, project: projectOfKey(t, projectOf) }] : []));
  const manifests = new Map(input.manifests.map((m) => [m.manifest.key, m]));
  const rows = new Map<string, TaskProject>(input.settingsProjects.map((p) => [p.key, p]));
  const keys = [...new Set([...input.manifests.map((m) => m.manifest.key), ...input.settingsProjects.map((p) => p.key)])];

  const byProject = new Map<string, Task[]>();
  for (const t of tasks) {
    const key = projectOf(t.project);
    if (key) byProject.set(key, [...(byProject.get(key) ?? []), t]);
  }
  const questionsOf = (key: string) => {
    const mine = new Set((byProject.get(key) ?? []).map((t) => t.id));
    return input.questions.filter((q) => q.taskId && mine.has(q.taskId));
  };
  const linked = projectsOfHomes(missionHomes(input.settingsProjects));
  const missionsOf = (key: string): ProjectMission[] => input.missions
    .filter((m) => (m.project ? projectOf(m.project) : linked.get(m.slug)) === key)
    .map((m) => ({ slug: m.slug, title: m.title, status: m.status ?? "draft", href: `/library?item=${encodeURIComponent(m.id)}`, lastActivity: m.lastActivity }));

  const card = (key: string): ProjectCard => {
    const m = manifests.get(key)?.manifest;
    const row = rows.get(key);
    const mine = byProject.get(key) ?? [];
    const missions = missionsOf(key);
    return {
      key,
      name: m?.name ?? row?.name ?? key,
      status: m?.status ?? "active",
      ...(m?.kind ? { kind: m.kind } : {}),
      ...((m?.purpose ?? row?.description) ? { purpose: m?.purpose ?? row?.description } : {}),
      aliases: m?.aliases ?? row?.aliases ?? [],
      ...((m?.branding?.accent ?? row?.color) ? { accent: m?.branding?.accent ?? row?.color } : {}),
      repos: (m?.repos ?? []).map((r) => r.id),
      source: m ? "manifest" : "tasks",
      open: mine.filter(isOpen).length,
      closed: mine.filter((t) => !isOpen(t)).length,
      late: mine.filter((t) => isOverdue(t, today)).length,
      dueToday: mine.filter((t) => isDueToday(t, today)).length,
      ...(input.waiting?.(key) ?? { questions: questionsOf(key).length }),
      ...(input.tasksShut || unreadable.some((t) => t.project === key || !t.project) ? { tasksUnread: true } : {}),
      ...(input.lostIn?.some((slug) => slug === null || missions.some((m) => m.slug === slug)) ? { activityUnread: true } : {}),
      // A task of another project can belong to one of its missions.
      lastActivity: Math.max(0, ...mine.map((t) => Date.parse(t.updated) || 0), ...missions.map((m) => m.lastActivity)) || null,
      missions,
    };
  };

  const projects = keys.map(card).sort((a, b) => Number(a.status === "archived") - Number(b.status === "archived") || a.name.localeCompare(b.name));
  const listed = new Set(keys);
  const invalid = input.invalid.map(({ file, ...i }) => ({ file, key: i.keys[0] ?? file.split("/").at(-2)!, open: 0, names: new Set([...i.keys, ...i.names, ...i.aliases].map(normalizeProjectName)) }));
  const strays = new Map<string, number>();
  for (const t of tasks) {
    const key = projectOf(t.project);
    if (!key || listed.has(key) || !isOpen(t)) continue;
    const broken = invalid.find((i) => i.names.has(normalizeProjectName(key)));
    if (broken) broken.open += 1;
    else strays.set(key, (strays.get(key) ?? 0) + 1);
  }
  return {
    projects,
    otherLabels: [...strays].map(([label, open]) => ({ label, open })).sort((a, b) => b.open - a.open || a.label.localeCompare(b.label)),
    invalid: invalid.map(({ file, key, open }) => ({ file, key, open })),
    unassigned: tasks.filter((t) => !projectOf(t.project) && isOpen(t)).length,
    unreadable,
    detail(key) {
      if (!keys.includes(key)) return null;
      return { ...card(key), ...(manifests.get(key) ? { revision: manifests.get(key)!.revision } : {}) };
    },
  };
}
