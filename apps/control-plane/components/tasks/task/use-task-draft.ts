"use client";

import { useEffect, useMemo } from "react";
import { useDraft } from "@/components/page/use-draft";
import { DETAILS, formOf, notesOf, patchOf, type TaskForm } from "@/lib/pages/task-text";
import type { Task } from "@/lib/tasks-client";
import { readDraft, writeDraft } from "@/components/tasks/writes/task-draft";
import { ChangedElsewhere, changeTask } from "./change-task";

/**
 * What was typed into the form of a task and not saved. It stays in this browser until it is, so every place that draws the task asks for it
 * here: the form, the panel of a task that can't be changed any more, and the choice that hands the task to an agent.
 */
export function useTaskDraft(task: Task, onSaved?: () => void) {
  const stored = useMemo(() => formOf(task), [task]);
  const draft = useDraft<TaskForm>(stored, { notes: "text of the notes", ...DETAILS }, async (changed, from) => {
    const saved = await changeTask(task, (now) => {
      const there = formOf(now);
      if ((Object.keys(from) as (keyof TaskForm)[]).some((name) => there[name] !== from[name])) throw new ChangedElsewhere();
      return patchOf(changed);
    });
    onSaved?.();
    return formOf(saved);
  }, { keep: `task:${task.id}` });
  // Notes that the panel before this one has kept. Where something is typed here too, they wait until that is saved.
  const { dirty, set } = draft;
  useEffect(() => {
    const old = dirty ? null : readDraft(task.id);
    if (!old) return;
    set("notes", notesOf(old.text), old.base === null ? undefined : notesOf(old.base));
    writeDraft(task.id, null);
  });
  return { ...draft, stored, changed: (Object.keys(stored) as (keyof TaskForm)[]).filter((name) => draft.values[name] !== stored[name]) };
}
