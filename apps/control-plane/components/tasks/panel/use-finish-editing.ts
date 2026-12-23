"use client";

// Done: leave the form once every save has landed.

import { useCallback, useRef } from "react";
import type { EditMode } from "@/components/tasks/panel/use-edit-mode";
import type { FieldEdits } from "@/components/tasks/writes/use-field-edits";
import type { TaskNotesState } from "@/components/tasks/writes/use-task-notes";
import type { TaskSaves } from "@/components/tasks/writes/use-task-saves";
import { sameNotes } from "@/components/tasks/writes/task-draft";

export function useFinishEditing({ notes, edit, saves, fields }: { notes: TaskNotesState; edit: EditMode; saves: TaskSaves; fields: FieldEdits }) {
  const { bodyRef, baseRef } = notes;
  const { setEditing, titleRef } = edit;
  const { saveBody, setError, queue, failures } = saves;
  const { titleBad, unsavedRef } = fields;
  /** Back to read mode once every save has landed: one tap, even when it also ends a blur save. */
  const closing = useRef(false);
  const finishEditing = useCallback(async () => {
    if (closing.current) return;
    closing.current = true;
    try {
      // Any save that fails from here on (those still out, the blur save below) keeps the form open with its error.
      const failed = failures.current;
      // Commit the field being typed in (its blur save), then wait for every save that is out.
      const typing = document.activeElement;
      if (typing instanceof HTMLElement && typing.matches("input,textarea")) typing.blur();
      await queue.current;
      if (titleBad.current) return titleRef.current?.focus();
      // A save that failed in this batch, or a field edit that did not save earlier, keeps the form open with its
      // error. Focus goes to the marked field, where leaving it again retries the save.
      if (failures.current !== failed || Object.keys(unsavedRef.current).length) {
        return document.querySelector<HTMLElement>(".tk-detail [aria-invalid='true']")?.focus();
      }
      // Notes typed while an earlier save was out go now.
      for (let i = 0; i < 3 && !sameNotes(bodyRef.current, baseRef.current); i++) {
        if (!(await saveBody())) return;
      }
      if (sameNotes(bodyRef.current, baseRef.current)) {
        setError(null); // a notice about the form (a dropped edit) does not outlive it
        setEditing(false);
      }
    } finally {
      closing.current = false;
    }
  }, [saveBody]);
  return finishEditing;
}
