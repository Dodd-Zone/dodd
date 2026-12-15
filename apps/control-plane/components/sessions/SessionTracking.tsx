"use client";

// What accounts for a session, above its detail: the tasks that list it, the
// mission logs that record it, or that it was dismissed. An untracked session
// gets three ways out: link it to a task, make a task from it, or dismiss it.
// Each choice is written to disk before the reply (see /api/sessions/:id/track).

import { useEffect, useState } from "react";
import type { SessionRefRow } from "@/lib/types";
import { listOpenTasks, trackSession, type SessionTrackingReply, type Task, type TrackAction } from "@/lib/tasks-client";
import { Select } from "@/components/primitives/Select";

/** The README a session log's folder hangs off. Plain string logic (this is a
 *  client component, so @dodd/lessons/session-roots, which reads the disk, is not
 *  imported); same rule as its parseSessionPath. */
function logParent(folder: string, id: string): { readme: string; noun: string; label: string } {
  const m = /^missions\/([^/]+)\//.exec(folder);
  if (m) return { readme: `missions/${m[1]}/README.md`, noun: "mission", label: `mission ${m[1]}` };
  const i = /^meta\/initiatives\/([^/]+)\//.exec(folder);
  if (i) return { readme: `meta/initiatives/${i[1]}/README.md`, noun: "initiative", label: `initiative ${i[1]}` };
  if (folder.startsWith("meta/")) return { readme: "meta/README.md", noun: "meta index", label: "meta" };
  return { readme: `missions/${id}/README.md`, noun: "mission", label: `mission ${id}` };
}

export interface TrackingState {
  tasks: SessionRefRow[];
  missions: SessionRefRow[];
  dismissed: boolean;
}

export function SessionTracking({
  sessionId,
  label,
  job,
  tracking,
  onChange,
}: {
  sessionId: string;
  label: string;
  job?: string | null;
  tracking: TrackingState;
  onChange: (t: TrackingState) => void;
}) {
  const [mode, setMode] = useState<"idle" | "link" | "create">("idle");
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [taskId, setTaskId] = useState("");
  const [title, setTitle] = useState(label);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode("idle");
    setError(null);
    setTitle(label);
  }, [sessionId, label]);

  useEffect(() => {
    if (mode !== "link" || tasks) return;
    listOpenTasks()
      .then((r) => setTasks(r.tasks))
      .catch((e) => setError((e as Error).message));
  }, [mode, tasks]);

  async function act(body: TrackAction) {
    setBusy(true);
    setError(null);
    try {
      const r: SessionTrackingReply = await trackSession(sessionId, body);
      onChange({ tasks: r.tasks, missions: r.missions, dismissed: r.dismissed });
      setMode("idle");
      setTasks(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const linked = tracking.tasks.length > 0 || tracking.missions.length > 0;
  if (job && !linked) {
    return (
      <div className="ss-track" data-state="tracked">
        <span className="ss-track-label">Scheduled run</span> of <code>{job}</code>; System tracks it.
      </div>
    );
  }

  return (
    <div className="ss-track" data-state={linked || tracking.dismissed ? "tracked" : "untracked"}>
      {linked ? (
        <div className="ss-track-row">
          <span className="ss-track-label">Tracked by</span>
          {tracking.tasks.map((t) => (
            <a key={t.id} className="pill" href={`/tasks?task=${encodeURIComponent(t.id)}`} title={`${t.title} (${t.detail})`}>
              {t.id} {t.title}
            </a>
          ))}
          {/* The session log this session is recorded in, and its mission (or
              initiative, or the meta index for Dodd's own sessions and reviews). */}
          {tracking.missions.map((m) => {
            const folder = m.path ?? `missions/${m.id}/sessions/${m.detail}`;
            const parent = logParent(folder, m.id);
            return (
              <span key={folder} className="ss-track-mission">
                <a className="pill" href={`/library?item=${encodeURIComponent(`${folder}/summary.md`)}`} title={`Open the session log ${m.detail}`}>
                  session log {m.detail}
                </a>
                <a className="pill" href={`/library?item=${encodeURIComponent(parent.readme)}`} title={`Open the ${parent.noun}`}>
                  {parent.label}
                </a>
              </span>
            );
          })}
        </div>
      ) : tracking.dismissed ? (
        <div className="ss-track-row">
          <span className="ss-track-label">Dismissed</span>
          <span className="hint">Not tracked on purpose.</span>
          <button type="button" className="btn" disabled={busy} onClick={() => act({ action: "undismiss" })}>
            Undo
          </button>
        </div>
      ) : (
        <div className="ss-track-row">
          <span className="ss-track-label">Untracked</span>
          <span className="hint">No task or mission log records this session.</span>
        </div>
      )}

      {mode === "idle" ? (
        <div className="ss-track-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => setMode("link")}>
            {linked ? "Link another task" : "Link to a task"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setMode("create")}>
            Make a task
          </button>
          {!linked && !tracking.dismissed ? (
            <button type="button" className="btn" disabled={busy} onClick={() => act({ action: "dismiss" })}>
              Dismiss
            </button>
          ) : null}
        </div>
      ) : mode === "link" ? (
        <form
          className="ss-track-actions"
          onSubmit={(e) => {
            e.preventDefault();
            if (taskId) void act({ action: "link", taskId });
          }}
        >
          <Select
            aria-label="Task to link"
            autoFocus
            value={taskId}
            placeholder={tasks ? (tasks.length ? "Pick an open task" : "No open tasks") : "Loading tasks..."}
            disabled={!tasks?.length}
            options={(tasks ?? [])
              .filter((t) => !tracking.tasks.some((r) => r.id === t.id))
              .map((t) => ({ value: t.id, label: `${t.id} ${t.title}`, hint: t.status }))}
            onChange={setTaskId}
          />
          <button type="submit" className="btn primary" disabled={busy || !taskId}>
            Link
          </button>
          <button type="button" className="btn" onClick={() => setMode("idle")}>
            Cancel
          </button>
        </form>
      ) : (
        <form
          className="ss-track-actions"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) void act({ action: "create", title: title.trim().slice(0, 200) });
          }}
        >
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="New task title" autoFocus />
          <button type="submit" className="btn primary" disabled={busy || !title.trim()}>
            Create
          </button>
          <button type="button" className="btn" onClick={() => setMode("idle")}>
            Cancel
          </button>
        </form>
      )}
      {error ? <div className="ss-track-error">{error}</div> : null}
    </div>
  );
}
