// The loader of the Projects list, and the one rule for how a project stands. Overview shows projects by the same rule (RD-51).
// Pinned by scripts/project-hub.selftest.ts.

import { addDays } from "@dodd/tasks/derive";
import { loadProjects } from "@/lib/data/projects";
import { workspaceTimeZone, workspaceToday } from "@/lib/data/tasks";
import type { ProjectStatus } from "@/lib/projects-model";
import { dateInZone } from "@/lib/zone-time";
import { pageLoader } from "./page-view";
import { counted } from "./words";

/** What waits in a project, and when it last changed. `null` could not be read. */
export interface ProjectWork {
  status: ProjectStatus;
  overdue: number;
  dueToday: number;
  decisions: number | null;
  /** The last change of its tasks, missions and sessions, in ms. */
  lastActivity: number | null;
  /** A task file of this project can't be read: the task may be overdue. */
  tasksUnread?: boolean;
  /** Missions and sessions can't be read: the last change may be later. */
  activityUnread?: boolean;
}
export type ProjectState = "Needs attention" | "On track" | "Quiet" | "Paused" | "Archived" | "Unknown";

/**
 * A project needs attention while a decision waits for you or a task is overdue, is on track while a task is due today or something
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

/** What comes first: a decision counts most, then an overdue task, then one that is due today. Equal ones stand by their last change. */
export const projectWeight = ({ overdue, dueToday, decisions }: ProjectWork): number => 3 * (decisions ?? 0) + 2 * overdue + dueToday;

export interface ListedProject extends ProjectWork {
  key: string;
  name: string;
  purpose?: string;
  open: number;
  state: ProjectState;
  weight: number;
}
/** `labels`: names on open tasks that are not a project. */
export interface ProjectsPage {
  rows: ListedProject[];
  labels: { label: string; open: number }[];
}

export const loadProjectsPage = pageLoader("Projects", { rows: [], labels: [] } as ProjectsPage, async () => {
  const read = await loadProjects();
  if (!read.ok) throw new Error(read.error);
  const { projects, invalid, unassigned, otherLabels, unreadable } = read.model;
  const { questions, items, settings } = read.unread;
  const [today, timeZone] = [workspaceToday(), workspaceTimeZone()];
  const rows = projects.map(({ key, name, purpose, status, open, late: overdue, dueToday, questions: waiting, lastActivity }): ListedProject => {
    const work = { status, overdue, dueToday, decisions: questions ? null : waiting, lastActivity, tasksUnread: unreadable.some((t) => t.project === key), activityUnread: Boolean(items) };
    return { key, name, purpose, open, ...work, state: projectState(work, today, timeZone), weight: projectWeight(work) };
  });
  return {
    rows,
    // Without the settings, a project that only they name would be called no project.
    labels: settings ? [] : otherLabels,
    counts: {
      projects: rows.length,
      attention: questions || unreadable.length ? null : rows.filter((r) => r.state === "Needs attention").length,
      unfiled: unassigned,
    },
    partial: [
      ...invalid.map(({ file, key, open }) => ({ name: key, reason: `${file} is not a valid project file. ${open ? `${counted(open, "open task")} of this project ${open === 1 ? "is" : "are"} not counted here. ` : ""}Correct the file, then retry.`, item: true })),
      ...unreadable.map(({ id, path, why }) => ({ name: `Task ${id}`, reason: `${path} can't be read: ${why}. The task is in none of the numbers. Correct the file, then retry.` })),
      ...(questions ? [{ name: "Decisions", reason: `Which decisions wait for you is not known. Check the folder .dodd/decisions, then retry. The system says: ${questions}` }] : []),
      ...(items ? [{ name: "Missions and sessions", reason: `The last activity is that of the tasks only. Check the folder content/missions, then retry. The system says: ${items}` }] : []),
      ...(settings ? [{ name: "Task settings", reason: `content/tasks/settings.yaml can't be used: ${settings.split("\n")[0]!.replace(/[.:]$/, "")}. Projects that only this file names are missing, and numbers can be too high: a status of your own for finished tasks counts as open.` }] : []),
    ],
  };
});
