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
}
export type ProjectState = "Needs attention" | "On track" | "Quiet" | "Paused" | "Archived" | "Unknown";

/**
 * A project needs attention while a decision waits for you or a task is overdue, is on track while a task is due today or something
 * changed today or yesterday, and is quiet otherwise. While the decisions can't be read, only an overdue task is certain.
 */
export function projectState({ status, overdue, dueToday, decisions, lastActivity }: ProjectWork, today: string, timeZone: string): ProjectState {
  if (status === "paused") return "Paused";
  if (status === "archived") return "Archived";
  if (overdue || decisions) return "Needs attention";
  if (decisions === null) return "Unknown";
  return dueToday || (lastActivity && dateInZone(lastActivity, timeZone) >= addDays(today, -1)) ? "On track" : "Quiet";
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
  const { projects, invalid, unassigned, otherLabels } = read.model;
  const { questions, items, settings } = read.unread;
  const [today, timeZone] = [workspaceToday(), workspaceTimeZone()];
  const rows = projects.map(({ key, name, purpose, status, open, late: overdue, dueToday, questions: waiting, lastActivity }): ListedProject => {
    const work = { status, overdue, dueToday, decisions: questions ? null : waiting, lastActivity };
    return { key, name, purpose, open, ...work, state: projectState(work, today, timeZone), weight: projectWeight(work) };
  });
  return {
    rows,
    labels: otherLabels,
    counts: {
      projects: rows.length,
      attention: questions ? null : rows.filter((r) => r.state === "Needs attention").length,
      unfiled: unassigned,
    },
    partial: [
      ...invalid.map(({ file, key, open }) => ({ name: key, reason: `${file} is not a valid project file. ${open ? `${counted(open, "open task")} of this project ${open === 1 ? "is" : "are"} not in the list. ` : ""}Correct the file, then retry.`, item: true })),
      ...(questions ? [{ name: "Decisions", reason: questions }] : []),
      ...(items ? [{ name: "Missions and sessions", reason: `${items}. The last activity is that of the tasks only.` }] : []),
      ...(settings ? [{ name: "content/tasks/settings.yaml", reason: settings }] : []),
    ],
  };
});
