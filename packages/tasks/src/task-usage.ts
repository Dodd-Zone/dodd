// How the tasks use the task settings: how many have each status and priority, and
// which project labels are no project. Pure: the dashboard's loader
// (apps/control-plane/lib/data/task-usage.ts) reads the files.

import { normalizeProjectName, projectMatches } from "@dodd/core-lib/project-identity";
import type { Task } from "./schema.ts";
import { projectResolver, type LoadedSettings } from "./settings.ts";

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
  /** Labels on tasks that are no project, most open tasks first. */
  unknownProjects: UnknownProject[];
  withoutProject: { open: number; total: number };
  /** Task files that can't be read: in no other number. */
  broken: number;
  unread: UnreadSource[];
}

const SETTINGS_SOURCE = "content/tasks/settings.yaml";

/** Why something failed, in one line that names no path of this computer. */
export function plainReason(problem: unknown): string {
  const text = problem instanceof Error ? problem.message : String(problem);
  const code = (problem as { code?: unknown } | null)?.code ?? /^(E[A-Z0-9]+):/.exec(text)?.[1];
  if (typeof code === "string" && /^E[A-Z0-9]+$/.test(code)) {
    if (code === "EACCES" || code === "EPERM") return `not allowed (${code})`;
    if (code === "EBUSY") return "in use by another program (EBUSY)";
    return `a file system error (${code})`;
  }
  return text.split("\n")[0].replace(/(?<![\w.~-])(?:[A-Za-z]:[\\/]|\\\\|\/)[^'"\n)]*/g, "<path>").replace(/:$/, "");
}

/** Whether settings.yaml itself could be used; the loader's `error` also carries a project manifest's problem. */
export function settingsReadable(settings: LoadedSettings): boolean {
  return !settings.error || settings.error === settings.identityError;
}

/** The open and all tasks under each stored label that is no project. A label is a project when projectResolver
 *  finds it: by key, name or alias, in the settings or a project.yaml. A label that a project file which can't be
 *  used may own is left out (the file is named in `unread` instead), and so is every label while the settings or
 *  the projects folder can't be read: each would look unknown. */
export function unknownProjectLabels(tasks: readonly Task[], settings: LoadedSettings): UnknownProject[] {
  const invalid = settings.manifestIssues?.invalid ?? [];
  if (!settingsReadable(settings) || (settings.identityError && !settings.manifestIssues)) return [];
  const projectOf = projectResolver(settings);
  const keys = new Set(settings.projects.map((p) => p.key));
  const claimed = new Set(invalid.flatMap((i) => [...i.keys, ...i.names, ...i.aliases]).map(normalizeProjectName));
  // A file whose own names can't be told may own any label: one that Dodd once gave a key of (APP-3 under APP),
  // or that a settings row names, is then taken for a project.
  const nameless = invalid.some((i) => i.identityIncomplete);
  const keyed = new Set(tasks.flatMap((t) => (t.project && t.key?.startsWith(`${t.project}-`) ? [t.project] : [])));
  const found = new Map<string, UnknownProject>();
  for (const t of tasks) {
    if (t.broken) continue;
    const label = projectOf(t.project);
    if (!label || keys.has(label) || claimed.has(normalizeProjectName(label))) continue;
    if (nameless && (keyed.has(label) || projectMatches(settings.projects, label).length === 1)) continue;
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
  const statusIds = new Set(settings.statuses.map((s) => s.id));
  const unknown = new Map<string, number>();
  if (readable) for (const t of good) if (!statusIds.has(t.status)) unknown.set(t.status, (unknown.get(t.status) ?? 0) + 1);
  const loose = good.filter((t) => projectOf(t.project) === null);

  return {
    statuses: count(listed ? [...statusIds] : [], good.map((t) => t.status)),
    priorities: count(listed ? settings.priorities.map((p) => p.id) : [], good.map((t) => t.priority)),
    unknownStatuses: [...unknown].map(([id, n]) => ({ id, count: n })).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)),
    unknownProjects: unknownProjectLabels(good, settings),
    withoutProject: { open: loose.filter((t) => t.category !== "closed").length, total: loose.length },
    broken: broken.length,
    unread: [
      ...unread,
      ...(readable ? [] : [{ source: SETTINGS_SOURCE, reason: plainReason(settings.error) }]),
      ...(settings.manifestIssues
        ? settings.manifestIssues.invalid.map(({ file }) => ({ source: file, reason: "not a valid project file, or it can't be read" }))
        : settings.identityError ? [{ source: "content/projects", reason: plainReason(settings.identityError) }] : []),
      ...broken.map((t) => ({ source: `content/${t.path}`, reason: plainReason(t.broken) })),
    ],
  };
}
