"use client";

// The text fields' edits that did not save: an empty title, and a save that failed, shown beside its field.

import { useRef, useState } from "react";
import type { TaskSaves } from "@/components/tasks/writes/use-task-saves";
import type { TaskPatch } from "@/lib/tasks-client";

export function useFieldEdits({ save, lastFailure }: TaskSaves) {
  // An empty title is refused where it was typed; Done waits until it is fixed or put back.
  const [titleError, setTitleError] = useState(false);
  const titleBad = useRef(false);
  const [titleResets, setTitleResets] = useState(0);
  const flagTitle = (bad: boolean) => {
    titleBad.current = bad;
    setTitleError(bad);
  };
  // Text fields whose edit did not save, with why: shown beside each until it saves or is put back.
  const [unsaved, setUnsaved] = useState<Record<string, string>>({});
  const unsavedRef = useRef(unsaved);
  const markUnsaved = (k: string, why: string | null) => {
    const next = { ...unsavedRef.current };
    if (why === null) delete next[k];
    else next[k] = why;
    unsavedRef.current = next;
    setUnsaved(next);
  };

  /** Save a text field's edit; a failure stays marked beside the field (Done waits for it) until it saves or is put back. */
  const commitField = (k: string, label: string, patch: TaskPatch): Promise<boolean> =>
    save(patch, label).then((ok) => {
      markUnsaved(k, ok ? null : lastFailure.current);
      return ok;
    });

  return { titleError, titleBad, titleResets, setTitleResets, flagTitle, unsaved, unsavedRef, markUnsaved, commitField };
}

export type FieldEdits = ReturnType<typeof useFieldEdits>;
