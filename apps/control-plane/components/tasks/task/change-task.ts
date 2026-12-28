// Every change of a task's own file from its panel. They go out one after another, each from the version that the one before left, so two
// quick changes both arrive. Pinned by scripts/task-record.selftest.ts.

import { ApiError, patchTask, type Task, type TaskPatch } from "@/lib/tasks-client";

/** What somebody wanted to change is not what they saw any more. */
export class ChangedElsewhere extends Error {
  constructor() {
    super("it was changed elsewhere");
  }
}

/** By task id, the version that the last change here left: newer than what the page has read until it reads again. */
const newest = new Map<string, Task>();
const last = new Map<string, Promise<unknown>>();

/**
 * `patchOf` gets the task as it is when its turn comes, and once more as it really is where somebody else has changed it since. It throws
 * ChangedElsewhere when the very thing it changes is not what was shown; a change of anything else stays, beside this one. The answer is
 * the task as it is stored then.
 */
export function changeTask(shown: Task, patchOf: (now: Task) => TaskPatch): Promise<Task> {
  const save = async (now: Task) => {
    const patch = patchOf(now);
    const seen = Object.fromEntries((Object.keys(patch) as (keyof TaskPatch & keyof Task)[]).map((name) => [name, now[name] ?? null]));
    const stored = await patchTask(now.id, patch, now.updated, seen);
    newest.set(now.id, stored);
    return stored;
  };
  const turn = async () => {
    const before = newest.get(shown.id);
    try {
      return await save(before && before.updated > shown.updated ? before : shown);
    } catch (err) {
      // A file that can't be read gives a stand-in (`broken`): it is no version of the task, and nothing is saved over it or from it.
      if (!(err instanceof ApiError && err.status === 409 && err.current) || err.current.broken) throw err;
      newest.set(shown.id, err.current);
      return await save(err.current);
    }
  };
  const mine = (last.get(shown.id) ?? Promise.resolve()).then(turn, turn);
  last.set(shown.id, mine);
  return mine;
}

/** One property, over the value that was shown, or over another one of ours that is still on its way. */
export const setProperty = <K extends keyof TaskPatch & keyof Task>(task: Task, name: K, to: TaskPatch[K], ...from: Task[K][]) =>
  changeTask(task, (now) => {
    if (!from.some((one) => (now[name] ?? "") === (one ?? ""))) throw new ChangedElsewhere();
    return { [name]: to };
  });
