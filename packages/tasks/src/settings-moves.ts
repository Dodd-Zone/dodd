// Where the tasks of a removed status, priority or project go. A save that can't move
// every task keeps these in .dodd/tasks/pending-moves.json, so saving once more moves
// the rest to the chosen place, although the removed entry is then gone from the settings.

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import type { Task, TaskPatch } from "./schema.ts";
import { defaultStatus, findProject, type TaskSettings } from "./settings.ts";
import type { SettingsRemap } from "./store.ts";
import { plainReason } from "./task-usage.ts";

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
}

/** Old id (for a project: the label stored on tasks) -> new one; null: none. */
export interface Moves {
  statuses: Map<string, string | null>;
  priorities: Map<string, string | null>;
  projects: Map<string, string | null>;
}

const Entries = z.record(z.string(), z.string().nullable());
const PendingSchema = z.object({ statuses: Entries, priorities: Entries, projects: Entries });

const file = (stateDir: string) => join(stateDir, "tasks", "pending-moves.json");

export const noMoves = (): Moves => ({ statuses: new Map(), priorities: new Map(), projects: new Map() });

export const hasMoves = (m: Moves): boolean => m.statuses.size + m.priorities.size + m.projects.size > 0;

/** What an earlier save left. `error`: the file is there and can't be used, so it is not written over. */
export function readPendingMoves(stateDir: string): { moves: Moves; error?: string } {
  let text: string;
  try {
    text = readFileSync(file(stateDir), "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { moves: noMoves(), ...(code === "ENOENT" || code === "ENOTDIR" ? {} : { error: plainReason(e) }) };
  }
  try {
    const d = PendingSchema.parse(JSON.parse(text));
    return { moves: { statuses: new Map(Object.entries(d.statuses)), priorities: new Map(Object.entries(d.priorities)), projects: new Map(Object.entries(d.projects)) } };
  } catch {
    return { moves: noMoves(), error: "it is damaged" };
  }
}

/** Keep the moves for a later save, or forget them (null or none). A memory that can't be written stops no save. */
export function keepPendingMoves(stateDir: string, moves: Moves | null): void {
  try {
    if (!moves || !hasMoves(moves)) return rmSync(file(stateDir), { force: true });
    const d = { statuses: Object.fromEntries(moves.statuses), priorities: Object.fromEntries(moves.priorities), projects: Object.fromEntries(moves.projects) };
    writeFileAtomic(file(stateDir), `${JSON.stringify(d, null, 1)}\n`);
  } catch {
    // The tasks that could not move are still named in the answer.
  }
}

const hasStatus = (s: TaskSettings, id: string | null | undefined): id is string => s.statuses.some((x) => x.id === id);
const hasPriority = (s: TaskSettings, id: string | null | undefined): id is string => s.priorities.some((x) => x.id === id);

/** The moves of this save on top of the ones still open. An entry that is back in the settings is dropped. */
export function movesOf(old: TaskSettings, saved: TaskSettings, remap: SettingsRemap, pending: Moves, tasks: readonly Task[]): Moves {
  const moves: Moves = {
    statuses: new Map([...pending.statuses].filter(([from]) => !hasStatus(saved, from))),
    priorities: new Map([...pending.priorities].filter(([from]) => !hasPriority(saved, from))),
    projects: new Map([...pending.projects].filter(([from]) => !findProject(saved, from))),
  };
  const asked = (map: Record<string, string> | undefined, from: string) => (map && Object.hasOwn(map, from) ? map[from] : undefined);
  // The remap also names ids no settings had (a hand edit), so its ids count too.
  const was = (list: { id: string }[], map: Record<string, string> | undefined) => new Set([...list.map((x) => x.id), ...Object.keys(map ?? {})]);
  for (const id of was(old.statuses, remap.statuses)) {
    if (hasStatus(saved, id)) continue;
    const to = asked(remap.statuses, id);
    if (hasStatus(saved, to)) moves.statuses.set(id, to);
    else if (hasStatus(old, id)) moves.statuses.set(id, defaultStatus(saved));
  }
  for (const id of was(old.priorities, remap.priorities)) {
    if (hasPriority(saved, id)) continue;
    const to = asked(remap.priorities, id);
    if (hasPriority(saved, to)) moves.priorities.set(id, to);
    else if (hasPriority(old, id)) moves.priorities.set(id, null);
  }
  // Only a project that was in the settings and is gone; free-text projects stay.
  const project = (label: string, key: string) => {
    if (findProject(saved, label)) return;
    const to = asked(remap.projects, label) ?? asked(remap.projects, key);
    moves.projects.set(label, to && findProject(saved, to) ? to : null);
  };
  for (const p of old.projects) {
    if (!findProject(saved, p.key)) for (const label of [p.key, p.name, ...(p.aliases ?? [])]) project(label, p.key);
  }
  for (const t of tasks) {
    const removed = t.broken ? undefined : findProject(old, t.project);
    if (removed) project(t.project!, removed.key);
  }
  return moves;
}

/** Where `from` ends up: a target removed since then leads on to its own target. */
function follow(map: Map<string, string | null>, from: string, valid: (id: string) => boolean): string | null | undefined {
  const seen = new Set([from]);
  let to = map.get(from);
  while (to && !valid(to) && map.has(to) && !seen.has(to)) {
    seen.add(to);
    to = map.get(to);
  }
  return to && !valid(to) ? undefined : to;
}

export interface MovePlan {
  patch: TaskPatch;
  moves: Omit<TaskMove, "count">[];
}

/** What one task, as it is now, needs under the saved settings. `old` only names a removed project by its key. */
export function planTask(t: Task, old: TaskSettings, saved: TaskSettings, moves: Moves): MovePlan {
  const plan: MovePlan = { patch: {}, moves: [] };
  if (!hasStatus(saved, t.status)) {
    const to = follow(moves.statuses, t.status, (id) => hasStatus(saved, id)) ?? defaultStatus(saved);
    plan.patch.status = to;
    plan.moves.push({ kind: "status", from: t.status, to });
  }
  if (t.priority && !hasPriority(saved, t.priority)) {
    const to = follow(moves.priorities, t.priority, (id) => hasPriority(saved, id)) ?? null;
    plan.patch.priority = to;
    plan.moves.push({ kind: "priority", from: t.priority, to });
  }
  if (t.project && moves.projects.has(t.project) && !findProject(saved, t.project)) {
    const to = follow(moves.projects, t.project, (id) => Boolean(findProject(saved, id))) ?? null;
    plan.patch.project = to;
    plan.moves.push({ kind: "project", from: findProject(old, t.project)?.key ?? t.project, to });
  }
  return plan;
}
