// Where the tasks of a removed status, priority or project go. Nothing is remembered
// between saves: a save that left a task behind names it, and the same remap again
// moves it, also for ids no setting has any more.

import type { Task, TaskPatch } from "./schema.ts";
import { defaultStatus, findProject, type TaskSettings } from "./settings.ts";
import type { SettingsRemap } from "./store.ts";

export type MoveKind = "status" | "priority" | "project";

export interface TaskMove {
  kind: MoveKind;
  from: string;
  to: string | null;
  count: number;
}

export interface TaskNotMoved {
  id: string;
  reason: string;
  /** Where the task was to go. `from` is what it stores, so it can be sent as a remap entry. */
  moves: { kind: MoveKind; from: string; to: string | null }[];
}

export interface PlannedMove {
  kind: MoveKind;
  /** For a removed project its key, however the task names it. */
  from: string;
  stored: string;
  to: string | null;
}

const asked = (map: Record<string, string> | undefined, from: string) => (map && Object.hasOwn(map, from) ? map[from] : undefined);
const hasStatus = (s: TaskSettings, id: string) => s.statuses.some((x) => x.id === id);
const hasPriority = (s: TaskSettings, id: string) => s.priorities.some((x) => x.id === id);
const hasKey = (s: TaskSettings, key: string) => s.projects.some((p) => p.key === key);

/** Whether this save drops a status, priority or project, or is asked again to move one's tasks. */
export function removesAnything(old: TaskSettings, saved: TaskSettings, remap: SettingsRemap): boolean {
  return old.statuses.some((s) => !hasStatus(saved, s.id))
    || old.priorities.some((p) => !hasPriority(saved, p.id))
    || old.projects.some((p) => !hasKey(saved, p.key))
    || Object.keys(remap.statuses ?? {}).some((id) => !hasStatus(saved, id))
    || Object.keys(remap.priorities ?? {}).some((id) => !hasPriority(saved, id))
    || Object.keys(remap.projects ?? {}).some((label) => !findProject(saved, label));
}

/** What one task, as it is now, needs under the saved settings: only a value that this save removes, or that the request names, moves. Any other
 *  one that is in no list stays as it is. It may be a task that an earlier save left behind, and only a person knows where that belongs. */
export function planTask(t: Task, old: TaskSettings, saved: TaskSettings, remap: SettingsRemap): { moves: PlannedMove[] } {
  const moves: PlannedMove[] = [];
  const add = (kind: MoveKind, stored: string, to: string | null, from = stored) => moves.push({ kind, from, stored, to });
  const toStatus = asked(remap.statuses, t.status);
  if (!hasStatus(saved, t.status) && (hasStatus(old, t.status) || toStatus !== undefined)) {
    add("status", t.status, toStatus && hasStatus(saved, toStatus) ? toStatus : defaultStatus(saved));
  }
  const toPriority = t.priority ? asked(remap.priorities, t.priority) : undefined;
  if (t.priority && !hasPriority(saved, t.priority) && (hasPriority(old, t.priority) || toPriority !== undefined)) {
    add("priority", t.priority, toPriority && hasPriority(saved, toPriority) ? toPriority : null);
  }
  const label = t.project;
  if (label && !findProject(saved, label)) {
    const was = findProject(old, label);
    const target = (to: string | undefined) => findProject(saved, to)?.key ?? null;
    // A project that only has a new name keeps its tasks.
    if (was && hasKey(saved, was.key)) add("project", label, was.key);
    else if (was) add("project", label, target(asked(remap.projects, label) ?? asked(remap.projects, was.key)), was.key);
    // Named by this request, for a task left over from an earlier one. Any other label is free text and stays.
    else if (asked(remap.projects, label) !== undefined) add("project", label, target(asked(remap.projects, label)));
  }
  return { moves };
}

export function patchOf(moves: readonly PlannedMove[]): TaskPatch {
  const patch: TaskPatch = {};
  for (const { kind, to } of moves) {
    if (kind === "status") patch.status = to!;
    else patch[kind] = to;
  }
  return patch;
}
