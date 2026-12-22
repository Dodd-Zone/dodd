// What the project pages show, built from what the workspace already holds (G2a, G2b). Pure: the
// loader (lib/data/projects.ts) reads the manifests, the task store, the mission items and the open
// questions and hands them here, so the page, its states and its tests share one shape.
//
// A project is listed when it has a project.yaml (`source: "manifest"`) or when task settings still
// carry it as a row with no manifest (`source: "tasks"`, a legacy row). A manifest that does not
// validate is listed apart as `invalid`, so one broken file never hides the others.

import type { InvalidProjectManifest, ManifestRecord } from "@dodd/core-lib/project-identity";
import type { ProjectKeyOf, Task, TaskProject } from "@dodd/tasks";
import { compareTasks, isOpen, isOverdue, localDate } from "@dodd/tasks/derive";

export type ProjectStatus = "active" | "paused" | "archived";

export interface ProjectMission {
  slug: string;
  title: string;
  status: string;
  href: string;
}

export interface ProjectTaskLine {
  id: string;
  /** The project key of the task, such as ATL-138, when the store set one. */
  key: string;
  title: string;
  status: string;
  statusLabel: string;
  due?: string;
  late: boolean;
  updated: string;
}

/** One line of "Recent work": a task, a mission or a recorded session of the project, newest first. */
export interface ProjectRecent {
  kind: "task" | "mission" | "session";
  id: string;
  title: string;
  /** Status or mission, and the date. */
  meta: string;
  href: string;
  when: number;
}

export interface ProjectQuestion {
  id: string;
  question: string;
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
  questions: number;
  missions: ProjectMission[];
}

export interface ProjectDetail extends ProjectCard {
  revision?: string;
  openTasks: ProjectTaskLine[];
  recentClosed: ProjectTaskLine[];
  questionList: ProjectQuestion[];
  /** The tasks, missions and sessions touched most recently: the recorded work. */
  recent: ProjectRecent[];
}

export interface ProjectsModel {
  projects: ProjectCard[];
  /** Manifests that did not validate, named by file. */
  invalid: { file: string }[];
  unassigned: { open: number; tasks: ProjectTaskLine[] };
  /** Every open task, the number the Tasks page shows: the projects' open tasks, the unassigned ones and the others below. */
  openTotal: number;
  /** Open tasks whose stored project label no listed project claims (the store keeps a free-text label as it is): counted here, never dropped. */
  otherLabels: { label: string; open: number }[];
}

export interface ProjectInput {
  manifests: readonly ManifestRecord[];
  invalid: readonly InvalidProjectManifest[];
  /** The task settings' projects (a manifest's project is in this list too). */
  settingsProjects: readonly TaskProject[];
  tasks: readonly Task[];
  projectOf: ProjectKeyOf;
  statusLabels: Readonly<Record<string, string>>;
  missions: readonly { slug: string; id: string; title: string; status: string | null; project?: string; mtime: number }[];
  /** Recorded session logs, each under the mission folder it was filed in. */
  sessions: readonly { id: string; title: string; mission: string; mtime: number }[];
  questions: readonly { id: string; question: string; taskId?: string | null }[];
  today: string;
}

const MAX_LINES = 12;

export function buildProjects(input: ProjectInput): ProjectsModel & { detail: (key: string) => ProjectDetail | null } {
  const { tasks, projectOf, today } = input;
  const line = (t: Task): ProjectTaskLine => ({
    id: t.id, key: t.key ?? t.id, title: t.title, status: t.status, statusLabel: input.statusLabels[t.status] ?? t.status,
    ...(t.due ? { due: t.due } : {}), late: isOverdue(t, today), updated: t.updated,
  });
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
  const missionsOf = (key: string): ProjectMission[] => {
    const link = rows.get(key)?.link?.replace(/^\/|\/$/g, "") ?? "";
    return input.missions
      .filter((m) => (m.project && projectOf(m.project) === key) || link === `missions/${m.slug}`)
      .map((m) => ({ slug: m.slug, title: m.title, status: m.status ?? "draft", href: `/library?item=${encodeURIComponent(m.id)}` }));
  };

  const card = (key: string): ProjectCard => {
    const m = manifests.get(key)?.manifest;
    const row = rows.get(key);
    const mine = byProject.get(key) ?? [];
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
      questions: questionsOf(key).length,
      missions: missionsOf(key),
    };
  };

  // The workspace's calendar day. A task's `updated` is a UTC moment, so its first ten characters can name the day before.
  const day = (ms: number) => localDate(new Date(ms));
  const updatedDay = (iso: string) => (iso.includes("T") && Number.isFinite(Date.parse(iso)) ? day(Date.parse(iso)) : iso.slice(0, 10));
  const recentWork = (key: string): ProjectRecent[] => {
    const own = missionsOf(key);
    const slugs = new Set(own.map((m) => m.slug));
    const byId = new Map(input.missions.map((m) => [m.slug, m]));
    return [
      ...(byProject.get(key) ?? []).map((t): ProjectRecent => ({ kind: "task", id: t.id, title: `${t.key ?? t.id} ${t.title}`, meta: `${input.statusLabels[t.status] ?? t.status} · ${updatedDay(t.updated)}`, href: `/tasks?task=${encodeURIComponent(t.id)}`, when: Date.parse(t.updated) || 0 })),
      ...own.map((m): ProjectRecent => ({ kind: "mission", id: m.slug, title: m.title, meta: `Mission · ${m.status} · ${day(byId.get(m.slug)?.mtime ?? 0)}`, href: m.href, when: byId.get(m.slug)?.mtime ?? 0 })),
      ...input.sessions.filter((s) => slugs.has(s.mission)).map((s): ProjectRecent => ({ kind: "session", id: s.id, title: s.title, meta: `Session · ${s.mission.replace(/^\d{4}-\d{2}-\d{2}-/, "")} · ${day(s.mtime)}`, href: `/library?item=${encodeURIComponent(s.id)}`, when: s.mtime })),
    ].sort((a, b) => b.when - a.when).slice(0, 6);
  };

  const projects = keys.map(card).sort((a, b) => Number(a.status === "archived") - Number(b.status === "archived") || a.name.localeCompare(b.name));
  const loose = tasks.filter((t) => !projectOf(t.project) && isOpen(t)).sort(compareTasks);
  const listed = new Set(keys);
  const strays = new Map<string, number>();
  for (const t of tasks) {
    const key = projectOf(t.project);
    if (key && !listed.has(key) && isOpen(t)) strays.set(key, (strays.get(key) ?? 0) + 1);
  }
  return {
    projects,
    openTotal: tasks.filter(isOpen).length,
    otherLabels: [...strays].map(([label, open]) => ({ label, open })).sort((a, b) => b.open - a.open || a.label.localeCompare(b.label)),
    invalid: input.invalid.map(({ file }) => ({ file })),
    unassigned: { open: loose.length, tasks: loose.slice(0, 5).map(line) },
    detail(key) {
      if (!keys.includes(key)) return null;
      const mine = byProject.get(key) ?? [];
      return {
        ...card(key),
        ...(manifests.get(key) ? { revision: manifests.get(key)!.revision } : {}),
        openTasks: mine.filter(isOpen).sort(compareTasks).slice(0, MAX_LINES).map(line),
        recentClosed: mine.filter((t) => !isOpen(t)).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 3).map(line),
        questionList: questionsOf(key).map(({ id, question }) => ({ id, question })),
        recent: recentWork(key),
      };
    },
  };
}

/** `ATL` and a name, for a chip or a switcher option. */
export const projectLabel = (p: Pick<ProjectCard, "key" | "name">) => `${p.key} · ${p.name}`;
