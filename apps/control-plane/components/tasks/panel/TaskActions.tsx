"use client";

// The panel's controls: Edit or Done, Delete, and whether the task is saved.

import type { Ref } from "react";
import { Icon } from "@/components/ui/Icon";
import { askConfirm } from "@/components/shell/AppDialog";
import type { Task } from "@/lib/tasks-client";

export function TaskActions({ task, editing, editButtonRef, saving, titleError, notesConflict, dirty, pin, setEditing, onDone, remove }: {
  task: Task;
  editing: boolean;
  editButtonRef: Ref<HTMLButtonElement>;
  saving: boolean;
  titleError: boolean;
  notesConflict: boolean;
  dirty: boolean;
  pin: () => void;
  setEditing: (editing: boolean) => void;
  onDone: () => Promise<void>;
  remove: (taskId: string) => Promise<void>;
}) {
  const [state, stateIcon, stateText] = saving
    ? (["saving", "refresh", "Saving"] as const)
    : titleError
      ? (["invalid", "error", "Title needed"] as const)
      : notesConflict
        ? (["invalid", "warning", "Notes conflict"] as const)
        : dirty
          ? (["dirty", "warning", "Unsaved notes"] as const)
          : (["saved", "success", "Saved"] as const);
  const saveState = (
    <span className="tk-save" data-state={state}>
      <Icon name={stateIcon} size={14} />
      {stateText}
    </span>
  );
  // One press or tap of Done saves and closes (V60-80). Focus stays put on mousedown: a blur save there would
  // relabel the footer, shifting Done from under the pointer before the click. Done saves the field itself and
  // waits for any save that is out, so it is never disabled while saving.
  const editControl = editing ? (
    <button type="button" className="abtn abtn--primary" onMouseDown={(e) => e.preventDefault()} onClick={() => void onDone()} title="Back to read mode (saves unsaved notes)">
      Done
    </button>
  ) : task.broken ? null : ( // a broken file is repaired by hand; every edit here would be refused
    <button type="button" ref={editButtonRef} className="abtn" onClick={() => { pin(); setEditing(true); }} title="Edit this task">
      <Icon name="edit" size={14} /> Edit
    </button>
  );
  const deleteControl = (
    <button
      type="button"
      className="abtn"
      aria-label="Delete task"
      title="Delete (moves it to the trash)"
      onClick={async () => {
        const ok = await askConfirm(
          `${task.key ?? task.id} "${task.title}" and its comments move to the trash (content/.trash/tasks/). You can restore it from Tasks, Settings, Trash.`,
          { title: "Delete this task?", confirmLabel: "Delete" },
        );
        if (!ok) return;
        await remove(task.id);
      }}
    >
      <Icon name="trash" />
      Delete
    </button>
  );

  return (
    <>
      {editControl}
      {deleteControl}
      {saveState}
    </>
  );
}
