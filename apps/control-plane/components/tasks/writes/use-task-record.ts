"use client";

// The task as the panel holds it: the list's copy first, then the file on disk, and every saved version
// after that. Its recorded sessions come with it.

import { useCallback, useEffect, useRef, useState } from "react";
import type { TaskNotesState } from "@/components/tasks/writes/use-task-notes";
import { sameNotes } from "@/components/tasks/writes/task-draft";
import type { EditMode } from "@/components/tasks/panel/use-edit-mode";
import { ApiError, getTask, getTaskSessions, type Task, type TaskSessionInfo } from "@/lib/tasks-client";

export function useTaskRecord(id: string, initial: Task | null, notes: TaskNotesState, edit: EditMode) {
  const { bodyRef, baseRef, baseKnown, setNotes } = notes;
  const { setEditing, openedForDraft } = edit;
  const [task, setTask] = useState<Task | null>(initial);
  const [missing, setMissing] = useState(false);
  const taskRef = useRef(task);
  taskRef.current = task;

  /**
   * Show a saved version of the task. Notes without a draft follow it. `sent` marks the reply to our own
   * notes save: those notes are the new base, and text typed since stays a draft. `rebase` (the first read
   * from disk) takes an older stored draft, saved without its base, as typed over the file's notes.
   * Otherwise a draft keeps its base, and saved notes that moved on under it are a conflict to resolve.
   * The file has line breaks around the notes that nobody typed: when only those differ, the text box keeps its text.
   */
  const adopt = useCallback(
    (next: Task, opts: { sent?: string; rebase?: boolean } = {}) => {
      taskRef.current = next;
      setTask(next);
      const typed = bodyRef.current;
      const shown = sameNotes(typed, next.body) ? typed : next.body;
      if (opts.sent !== undefined) setNotes(typed === opts.sent ? shown : typed, next.body);
      // No draft: follow the saved notes. On the first read, also drop a stored draft that holds nothing new
      // (a plain-text draft from before the base was stored, equal to the notes it was typed over).
      else if (sameNotes(typed, baseRef.current)) setNotes(shown, next.body, Boolean(opts.rebase));
      // The draft is already what is saved (its save landed but the reply was lost, or another tab saved the same).
      else if (sameNotes(typed, next.body)) {
        setNotes(shown, next.body);
        // A leftover draft opened the form; nothing is left to edit, so show the task as usual (unless typing began).
        const inForm = document.activeElement instanceof HTMLElement && document.activeElement.closest(".tk-detail");
        if (opts.rebase && openedForDraft.current && !inForm) setEditing(false);
      } else if (opts.rebase && !baseKnown.current) setNotes(typed, next.body);
      openedForDraft.current = false;
    },
    [setNotes],
  );

  // The agent and folder of each recorded session, for its copy-only resume command (E1). Unknown until the server has looked.
  const [resumable, setResumable] = useState<Record<string, TaskSessionInfo>>({});
  const sessionKey = (task?.sessions ?? []).join(",");
  useEffect(() => {
    if (!sessionKey) return;
    let cancelled = false;
    getTaskSessions(id)
      .then((r) => !cancelled && setResumable(r.sessions))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id, sessionKey]);

  // Always start from the file on disk, not only the list's copy.
  useEffect(() => {
    let cancelled = false;
    getTask(id)
      .then((t) => {
        if (!cancelled) adopt(t, { rebase: true });
      })
      .catch((e) => {
        // 404: no such file; 400: not even a valid task id (a stale or mistyped link).
        if (!cancelled && e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, adopt]);

  return { task, missing, taskRef, adopt, resumable };
}
