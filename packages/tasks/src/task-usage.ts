// How the tasks use the task settings: how many have each status and priority, and
// which project labels are no project. Pure: the dashboard's loader
// (apps/control-plane/lib/data/task-usage.ts) reads the files.

import type { Task } from "./schema.ts";
import { projectResolver, type LoadedSettings } from "./settings.ts";
import { isLockFault } from "./write-lock.ts";

export interface UnreadSource {
  /** A workspace-relative path. */
  source: string;
  reason: string;
}

export interface UnknownProject {
  label: string;
  open: number;
  total: number;
}

export interface TaskUsage {
  /** Every status id in the settings, 0 included; open and closed tasks. */
  statuses: Record<string, number>;
  priorities: Record<string, number>;
  /** Tasks whose status isn't in the settings. */
  unknownStatuses: { id: string; count: number }[];
  unknownPriorities: { id: string; count: number }[];
  /** Labels on tasks that are no project, most open tasks first. */
  unknownProjects: UnknownProject[];
  /** `open` is null while it can't be told which statuses are closed. */
  withoutProject: { open: number | null; total: number };
  /** Task files that can't be read: in no other number. */
  broken: number;
  unread: UnreadSource[];
}

const SETTINGS_SOURCE = "content/tasks/settings.yaml";

const SENTENCES: Record<string, string> = {
  EACCES: "not allowed", EPERM: "not allowed", EBUSY: "in use by another program", EISDIR: "a folder stands in its place",
  ENOTDIR: "a file stands in place of a folder", ENOSPC: "the disk is full", EIO: "the disk failed", EMFILE: "too many files are open",
};

/** Why something failed, as one of a fixed set of sentences: no text of an error or a file gets through, so no path
 *  of this computer and nothing a file holds can. */
export function plainReason(problem: unknown): string {
  const { code, errcode } = (problem ?? {}) as { code?: unknown; errcode?: unknown };
  if (errcode === 5) return "another task write is in progress";
  // The writers take turns by a small database in .dodd/run: no task's file is wrong.
  if (isLockFault(problem)) return "Dodd can't write in its folder .dodd";
  const text = problem instanceof Error ? problem.message : String(problem);
  const found = typeof code === "string" ? code : /^(E[A-Z]+):|\((E[A-Z]+)\)$/.exec(text)?.slice(1).find(Boolean);
  return found && Object.hasOwn(SENTENCES, found) ? `${SENTENCES[found]} (${found})` : "it is damaged";
}

/** Whether settings.yaml itself could be used; the loader's `error` also carries a project manifest's problem. */
export function settingsReadable(settings: LoadedSettings): boolean {
  return !settings.error || settings.error === settings.identityError;
}

/** The open and all tasks under each stored label that is no project. A label is a project when projectResolver
 *  finds it: by key, name or alias, in the settings or a project.yaml. While the settings, the projects folder or a
 *  project file can't be read, the names of some project can't be known, so no label is called unknown. */
export function unknownProjectLabels(tasks: readonly Task[], settings: LoadedSettings): UnknownProject[] {
  if (!settingsReadable(settings) || settings.identityError) return [];
  const projectOf = projectResolver(settings);
  const keys = new Set(settings.projects.map((p) => p.key));
  const found = new Map<string, UnknownProject>();
  for (const t of tasks) {
    if (t.broken) continue;
    const label = projectOf(t.project);
    if (!label || keys.has(label)) continue;
    const row = found.get(label) ?? { label, open: 0, total: 0 };
    row.total += 1;
    if (t.category !== "closed") row.open += 1;
    found.set(label, row);
  }
  return [...found.values()].sort((a, b) => b.open - a.open || b.total - a.total || a.label.localeCompare(b.label));
}

/** `tasks` is null when the tasks folder can't be read: then `unread` says why and no number means anything.
 *  While settings.yaml can't be used, its ids aren't known: statuses and priorities are counted as the tasks
 *  name them, and none is called unknown. */
export function taskUsage(tasks: readonly Task[] | null, settings: LoadedSettings, unread: readonly UnreadSource[] = []): TaskUsage {
  const readable = settingsReadable(settings);
  const good = (tasks ?? []).filter((t) => !t.broken);
  const broken = (tasks ?? []).filter((t) => t.broken);
  const projectOf = projectResolver(settings);

  const count = (ids: string[], values: (string | undefined)[]) => {
    const n = new Map(ids.map((id) => [id, 0]));
    for (const v of values) if (v && (n.has(v) || !readable)) n.set(v, (n.get(v) ?? 0) + 1);
    return Object.fromEntries(n);
  };
  const listed = tasks && readable;
  const statusIds = settings.statuses.map((s) => s.id);
  const priorityIds = settings.priorities.map((p) => p.id);
  const unknown = (ids: string[], values: (string | undefined)[]) => {
    const n = new Map<string, number>();
    for (const v of values) if (readable && v && !ids.includes(v)) n.set(v, (n.get(v) ?? 0) + 1);
    return [...n].map(([id, c]) => ({ id, count: c })).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  };
  const loose = good.filter((t) => projectOf(t.project) === null);

  return {
    statuses: count(listed ? statusIds : [], good.map((t) => t.status)),
    priorities: count(listed ? priorityIds : [], good.map((t) => t.priority)),
    unknownStatuses: unknown(statusIds, good.map((t) => t.status)),
    unknownPriorities: unknown(priorityIds, good.map((t) => t.priority)),
    unknownProjects: unknownProjectLabels(good, settings),
    withoutProject: { open: listed ? loose.filter((t) => t.category !== "closed").length : null, total: loose.length },
    broken: broken.length,
    unread: [
      ...unread,
      ...(readable ? [] : [{ source: SETTINGS_SOURCE, reason: plainReason(settings.error) }]),
      ...(settings.manifestIssues
        ? settings.manifestIssues.invalid.map(({ file }) => ({ source: file, reason: "not a valid project file, or it can't be read" }))
        : settings.identityError && !unread.some((u) => u.source === "content/projects") ? [{ source: "content/projects", reason: plainReason(settings.identityError) }] : []),
      ...broken.map((t) => ({ source: `content/${t.path}`, reason: plainReason(t.broken) })),
    ],
  };
}
