"use client";

// A card dropped on a column or lane of the board: one PATCH with the task's `updated`, so a change made
// meanwhile is reported instead of overwritten.

import { useState } from "react";
import { ApiError, patchTask, type Task, type TaskPatch } from "@/lib/tasks-client";
import type { GroupBy, TaskGroup } from "@/lib/tasks-view";

/** The patch that puts a task in a lane of the board's grouping. */
function lanePatch(group: GroupBy, laneId: string): TaskPatch {
  if (group === "project") return { project: laneId || null };
  if (group === "priority") return { priority: laneId || null };
  if (group === "owner") return laneId === "me" || laneId === "ai" ? { owner: laneId } : {};
  return {};
}

export function useBoardMove({ tasks, group, lanes, onChanged }: { tasks: Task[]; group: GroupBy; lanes: TaskGroup[]; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<Record<string, { status: string; lane?: string }>>({});
  async function move(id: string, status: string, laneId: string | null) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    const patch: TaskPatch = {};
    if (t.status !== status) patch.status = status;
    const lane = laneId !== null && group !== "none" ? lanes.find((l) => l.id === laneId) : undefined;
    if (lane && !lane.tasks.includes(t)) Object.assign(patch, lanePatch(group, lane.id));
    if (!Object.keys(patch).length) return;
    setMoving((m) => ({ ...m, [id]: { status, lane: lane && !lane.tasks.includes(t) ? lane.id : undefined } }));
    setError(null);
    try {
      await patchTask(id, patch, t.updated);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? `${t.key ?? id} was changed somewhere else; the board now shows the saved version.` : (e as Error).message);
    } finally {
      setMoving((m) => {
        const { [id]: _drop, ...rest } = m;
        return rest;
      });
      onChanged();
    }
  }

  return { move, moving, error };
}
