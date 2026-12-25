// The loader of the Projects list, and the one place that works out how a project stands and what its numbers are: `listedProject`.
// Overview and the project's page take both from it (RD-51). Pinned by scripts/project-hub.selftest.ts and project-one-state.selftest.ts.

import { addDays } from "@dodd/tasks/derive";
import { loadProjects } from "@/lib/data/projects";
import { workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import type { ProjectCard, ProjectStatus } from "@/lib/projects-model";
import { dateInZone } from "@/lib/zone-time";
import { pageLoader, type PageError } from "./page-view";
import { counted } from "./words";
import { NOT_COUNTED } from "@/lib/review-paused";

/** What waits in a project, and when it last changed. `null` could not be read. */
export interface ProjectWork {
  status: ProjectStatus;
  overdue: number;
  dueToday: number;
  /** What waits for the owner, by the shared counter. */
  decisions: number | null;
  /** More may wait than `decisions` says. */
  atLeast?: boolean;
  /** The last change of its tasks, missions and sessions, in ms. */
  lastActivity: number | null;
  /** A task file of this project, or of nobody knows which, can't be read: the task may be overdue. */
  tasksUnread?: boolean;
  /** The same of its missions and their sessions: the last change may be later. */
  activityUnread?: boolean;
}
export type ProjectState = "Needs attention" | "On track" | "Quiet" | "Paused" | "Archived" | "Unknown";

/**
 * A project needs attention while something waits for you or a task is overdue, is on track while a task is due today or something
 * changed today or yesterday, and is quiet otherwise. "Unknown" is a project where something that can't be read could change that.
 */
export function projectState({ status, overdue, dueToday, decisions, lastActivity, tasksUnread, activityUnread }: ProjectWork, today: string, timeZone: string): ProjectState {
  if (status === "paused") return "Paused";
  if (status === "archived") return "Archived";
  if (overdue || decisions) return "Needs attention";
  if (decisions === null || tasksUnread) return "Unknown";
  if (dueToday || (lastActivity && dateInZone(lastActivity, timeZone) >= addDays(today, -1))) return "On track";
  return activityUnread ? "Unknown" : "Quiet";
}

/** What comes first: what waits for you counts most, then an overdue task, then one that is due today. Equal ones stand by their last change. */
export const projectWeight = ({ overdue, dueToday, decisions }: ProjectWork): number => 3 * (decisions ?? 0) + 2 * overdue + dueToday;

export interface ListedProject extends ProjectWork {
  key: string;
  name: string;
  purpose?: string;
  open: number;
  state: ProjectState;
  weight: number;
}
/** One project as every page shows it: its numbers, what of them is only "at least", and how it stands. */
export function listedProject({ key, name, purpose, status, open, late: overdue, dueToday, questions: decisions, atLeast, lastActivity, tasksUnread, activityUnread }: ProjectCard): ListedProject {
  const work = { status, overdue, dueToday, decisions, atLeast, lastActivity, tasksUnread, activityUnread };
  return { key, name, purpose, open, ...work, state: projectState(work, workspaceToday(), workspaceTimeZone()), weight: projectWeight(work) };
}

/** The line for missions and sessions that can't be read. */
export function activityLine({ items, activity }: { items?: string; activity?: string }): PageError[] {
  const reason = items ? `The last activity is that of the tasks only. Check the folder content/missions, then retry. The system says: ${items}`
    : activity ? `A project may have changed later than its last activity says. Correct what can't be read, then retry. ${activity}` : null;
  return reason ? [{ name: "Missions and sessions", reason }] : [];
}

/** `labels`: names on open tasks that are not a project. */
export interface ProjectsPage {
  rows: ListedProject[];
  labels: { label: string; open: number }[];
  /** A damaged record of approvals: what waits in a project can't be counted. */
  uncounted?: boolean;
}

/** How many projects need attention, for the line beside the title: "3 need attention", "3+ need attention" where another one may. "" for none. */
export function attentionWords({ attention, attentionAtLeast }: { attention: number | null; attentionAtLeast: number | null }): string {
  if (attention === null) return attentionAtLeast ? `${attentionAtLeast}+ need attention` : "none known to need attention";
  return attention ? `${attention} ${attention === 1 ? "needs" : "need"} attention` : "";
}

export const loadProjectsPage = pageLoader("Projects", { rows: [], labels: [] } as ProjectsPage, async () => {
  const read = await loadProjects();
  if (!read.ok) throw new Error(read.error);
  const { projects, invalid, unassigned, otherLabels, unreadable } = read.model;
  const { questions, questionFiles = [], waiting = [], settings } = read.unread;
  const rows = projects.map(listedProject);
  return {
    rows,
    uncounted: waiting.some((r) => r.startsWith(NOT_COUNTED)),
    // Without the settings, a project that only they name would be called no project.
    labels: settings ? [] : otherLabels,
    counts: {
      projects: rows.length,
      // null: another one may need attention. A paused or archived project never does, whatever can't be read.
      attention: rows.some((r) => r.state === "Unknown" && (r.decisions === null || r.tasksUnread)) ? null : rows.filter((r) => r.state === "Needs attention").length,
      // What is known to need attention.
      attentionAtLeast: rows.filter((r) => r.state === "Needs attention").length,
      unfiled: unassigned,
    },
    partial: [
      ...invalid.map(({ file, key, open }) => ({ name: key, reason: `${file} is not a valid project file. ${open ? `${counted(open, "open task")} of this project ${open === 1 ? "is" : "are"} not counted here. ` : ""}Correct the file, then retry.`, item: true })),
      ...unreadable.map(({ id, path, why }) => ({ name: `Task ${id}`, reason: `${path} can't be read: ${why}. The task is in none of the numbers. Correct the file, then retry.` })),
      ...(questions ? [{ name: "Decisions", reason: `Which decisions wait for you is not known. Check the folder .dodd/decisions, then retry. The system says: ${questions}` }] : []),
      ...questionFiles.map(({ id, reason }) => ({ name: `Question ${id}`, reason: `.dodd/decisions/${id}.json can't be read: ${reason}. It may be one more that waits. Correct the file, then retry.` })),
      // The folder of the questions has its own line above.
      // What the damaged record of approvals stops is said above the rows, with the link to Review.
      ...(questions ? [] : waiting.filter((r) => !r.startsWith(NOT_COUNTED)).map((reason) => ({ name: "Waiting on me", reason }))),
      ...activityLine(read.unread),
      ...(settings ? [{ name: "Task settings", reason: `content/tasks/settings.yaml can't be used: ${settings.split("\n")[0]!.replace(/[.:]$/, "")}. Projects that only this file names are missing, and numbers can be too high: a status of your own for finished tasks counts as open.` }] : []),
    ],
  };
});
