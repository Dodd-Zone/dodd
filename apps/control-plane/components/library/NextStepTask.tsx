"use client";

// Turning an open next step (an unchecked "- [ ]" line in a mission README or
// session summary) into a task. Only the step's key travels: the server looks
// the step up and builds the task (POST /api/next-steps/task), so a page of
// hundreds of steps does not carry every step's text a second time as props.
// The mission file is not edited: the box stays open there; the step shows
// its task here instead.

import Link from "next/link";
import { useState } from "react";
import { askConfirm } from "@/components/shell/AppDialog";

async function makeTask(key: string): Promise<string> {
  const r = await fetch("/api/next-steps/task", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key }),
  });
  const data = (await r.json().catch(() => ({}))) as { id?: string; taskId?: string; error?: string };
  if (r.status === 409 && data.taskId) return data.taskId;
  if (!r.ok || !data.id) throw new Error(data.error || `HTTP ${r.status}`);
  return data.id;
}

export function NextStepTask({ stepKey, taskId: initial }: { stepKey: string; taskId?: string }) {
  const [taskId, setTaskId] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (taskId) {
    return (
      <Link className="ns-task" href={`/tasks?task=${encodeURIComponent(taskId)}`} title="The task made from this step">
        {taskId}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className="btn tiny secondary ns-make"
      disabled={busy}
      title={error ?? "Make a task from this step (the mission file is not changed)"}
      data-state={error ? "error" : undefined}
      onClick={async () => {
        setBusy(true);
        setError(null);
        try {
          setTaskId(await makeTask(stepKey));
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "Making…" : error ? "Failed, retry" : "Make a task"}
    </button>
  );
}

/** "Make tasks for all": every step of one mission that has no task yet. */
export function NextStepsAllTasks({ stepKeys, missionTitle }: { stepKeys: string[]; missionTitle: string }) {
  const [state, setState] = useState<{ done: number; failed: number } | null>(null);
  if (!stepKeys.length) return null;
  if (state) {
    return (
      <span className="ns-bulk-note" role="status">
        {state.done} task{state.done === 1 ? "" : "s"} made{state.failed ? `, ${state.failed} failed` : ""}. Reload to see them on each step.
      </span>
    );
  }
  return (
    <button
      type="button"
      className="btn tiny secondary"
      onClick={async () => {
        const n = `${stepKeys.length} task${stepKeys.length === 1 ? "" : "s"}`;
        if (!(await askConfirm(`One for each open step of "${missionTitle}" that has none.`, { title: `Make ${n}?`, confirmLabel: `Make ${n}` }))) return;
        let done = 0;
        let failed = 0;
        for (const k of stepKeys) {
          try {
            await makeTask(k);
            done++;
          } catch {
            failed++;
          }
        }
        setState({ done, failed });
      }}
    >
      Make tasks for all {stepKeys.length}
    </button>
  );
}
