"use client";

// Every write the panel makes to the task's own file: saves one after another, each from the `updated`
// the one before returned, the two ways out of a notes conflict, and the delete.

import { useCallback, useRef, useState } from "react";
import type { TaskNotesState } from "@/components/tasks/writes/use-task-notes";
import type { useTaskRecord } from "@/components/tasks/writes/use-task-record";
import { sameNotes, writeDraft } from "@/components/tasks/writes/task-draft";
import { ApiError, deleteTask, patchTask, type TaskPatch } from "@/lib/tasks-client";

export function useTaskSaves({ id, notes, record, pin, onChanged, onClose }: {
  id: string;
  notes: TaskNotesState;
  record: ReturnType<typeof useTaskRecord>;
  /** Name the task in the address before an edit, so the panel cannot swap to another one. */
  pin: () => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { bodyRef, baseRef, notesRef, setNotes } = notes;
  const { taskRef, adopt } = record;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Saves run one after another, each from the `updated` the previous one
  // returned: two quick changes (two labels) never race into a conflict.
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const inflight = useRef(0);
  const failures = useRef(0); // saves that failed, so Done can tell whether one in its batch did
  const lastFailure = useRef(""); // why the last save failed, for a text field to show beside itself
  const saveNow = useCallback(
    async (patch: TaskPatch, field?: string): Promise<boolean> => {
      const cur = taskRef.current;
      if (!cur) return false;
      if (!field) setError(null);
      // Notes that already are the saved notes go nowhere (the same notes queued twice, the second after the first landed).
      if (patch.body !== undefined && sameNotes(patch.body, cur.body)) {
        adopt(cur, { sent: patch.body });
        return true;
      }
      // Notes go out only over the saved notes they were typed on: after a conflict the user chooses first.
      if (patch.body !== undefined && !sameNotes(baseRef.current, cur.body)) return false;
      try {
        const next = await patchTask(id, patch, cur.updated);
        adopt(next, patch.body !== undefined ? { sent: patch.body } : {});
        onChanged();
        return true;
      } catch (e) {
        // A conflict whose saved notes already are the notes sent (a lost reply, or the same text saved elsewhere) is a save.
        if (e instanceof ApiError && e.status === 409 && e.current && patch.body !== undefined && sameNotes(e.current.body, patch.body)) {
          adopt(e.current, { sent: patch.body });
          onChanged();
          return true;
        }
        failures.current += 1;
        let message: string;
        if (e instanceof ApiError && e.status === 409 && e.current) {
          adopt(e.current);
          // A text field keeps the edit and saves it over the other change when you leave it again (last writer wins);
          // notes keep the draft; everything else shows the saved version.
          message = field
            ? `Saved elsewhere meanwhile (another tab or a Claude session). Your edit to ${field} is not saved yet: leave the field again to save it over that change, or press Escape for the saved value.`
            : patch.body !== undefined
              ? "This task was changed somewhere else meanwhile (another tab or a Claude session). Your notes are kept here and are not saved yet."
              : "This task was changed somewhere else meanwhile (another tab or a Claude session). It now shows the saved version; make your change again.";
        } else if (e instanceof ApiError && e.issues.length) {
          message = e.issues.map((i) => `${i.field}: ${i.message}`).join("; ");
        } else {
          message = (e as Error).message;
        }
        lastFailure.current = message;
        if (!field) setError(message);
        return false;
      }
    },
    [id, onChanged, adopt],
  );

  /** Queue a save. `field`: a text field's label, which shows its own failure beside itself. */
  const save = useCallback(
    (patch: TaskPatch, field?: string): Promise<boolean> => {
      pin();
      inflight.current += 1;
      setSaving(true);
      const run = queue.current.then(() => saveNow(patch, field)).finally(() => {
        inflight.current -= 1;
        setSaving(inflight.current > 0);
      });
      queue.current = run;
      return run;
    },
    [saveNow, pin],
  );

  /** Save the notes as typed now (or `text`). False when they did not save (an error or a conflict shows). */
  const saveBody = useCallback(
    (text: string = bodyRef.current): Promise<boolean> => (sameNotes(text, baseRef.current) ? Promise.resolve(true) : save({ body: text })),
    [save],
  );

  /** A conflict: keep the draft over the newer saved notes (and save it), or drop it for them. Focus stays in the notes. */
  const keepMine = () => {
    const cur = taskRef.current;
    if (!cur) return;
    setNotes(bodyRef.current, cur.body);
    notesRef.current?.focus();
    void saveBody();
  };
  const takeTheirs = () => {
    const cur = taskRef.current;
    if (cur) setNotes(cur.body, cur.body);
    setError(null);
    notesRef.current?.focus();
  };

  /** To the trash, with the notes draft this browser kept. */
  const remove = async (taskId: string) => {
    try {
      await deleteTask(taskId);
      writeDraft(id, null);
      onChanged();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return { saving, error, setError, save, saveBody, keepMine, takeTheirs, remove, queue, failures, lastFailure };
}

export type TaskSaves = ReturnType<typeof useTaskSaves>;
