"use client";

// One task. It opens in read mode (TaskRead: the notes rendered, links you can
// open or copy); Edit switches to the form below and Done returns to read mode
// (saving unsaved notes first). A task with an unsent notes draft opens in the
// form, so the draft is never hidden.
//
// In the form, every field change is saved at once (PATCH, on disk
// before the reply). The notes text saves on blur, Ctrl+S or the Save button;
// until then an unsent draft is kept in this browser so a reload or a crashed
// dashboard does not lose typing. Each save sends the `updated` it started
// from, so a change made meanwhile (another tab, a Claude session) comes back
// as a conflict to resolve instead of being overwritten.
//
// The notes draft remembers the saved notes it was typed over (`base`). A save
// clears only the text it sent, so typing during a slow save stays a draft. When
// the saved notes move on under a draft (a conflict), nothing saves until the
// user chooses Keep mine or Take theirs.
//
// Here the parts are put together: panel/ draws them, writes/ holds the saves, the draft and the conflict.
//
// One frame everywhere: the page frame's Inspector (components/ui/Inspector.tsx:
// beside the Tasks register above 1240px, a sheet below it, a full page with
// Back on a phone), with the controls in its footer. Today and a roadmap have
// no register, so they pass overlay (always the sheet) and keep ?task= in their
// address (lib/use-detail-param.ts), as Tasks does.

import { useCallback, useRef, useState } from "react";
import { TaskActions } from "@/components/tasks/panel/TaskActions";
import { TaskEditForm } from "@/components/tasks/panel/TaskEditForm";
import { TaskFacts } from "@/components/tasks/panel/TaskFacts";
import { TaskFrame } from "@/components/tasks/panel/TaskFrame";
import { TaskMissing } from "@/components/tasks/panel/TaskMissing";
import { TaskTitleField } from "@/components/tasks/panel/TaskTitleField";
import { useEditMode } from "@/components/tasks/panel/use-edit-mode";
import { useFinishEditing } from "@/components/tasks/panel/use-finish-editing";
import { hasNotesConflict } from "@/components/tasks/writes/task-draft";
import { useFieldEdits } from "@/components/tasks/writes/use-field-edits";
import { useTaskNotes } from "@/components/tasks/writes/use-task-notes";
import { useTaskRecord } from "@/components/tasks/writes/use-task-record";
import { useTaskSaves } from "@/components/tasks/writes/use-task-saves";
import { TaskComments } from "@/components/tasks/TaskComments";
import { TaskRead } from "@/components/tasks/TaskRead";
import { Icon } from "@/components/ui/Icon";
import { useRegister } from "@/components/register/RegisterSplit";
import type { ProjectChoice, Task, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";
import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";

export function TaskDetail({
  id,
  initial,
  projects,
  chips,
  labels,
  statuses,
  priorities,
  onClose,
  onChanged,
  overlay,
}: {
  id: string;
  initial: Task | null;
  projects: ProjectChoice[];
  /** Chips installed packages add to this task. */
  chips?: DashboardTaskChip[];
  labels: string[];
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  onClose: () => void;
  onChanged: () => void;
  /** Always true: RegisterLayout reads it from the element to know the inspector is open. */
  open: true;
  /** A sheet over the page at every width (Today, a roadmap: no register column). */
  overlay?: boolean;
}) {
  // Inside the Tasks register (R4's RegisterSplit) the task is its inspector pane; Today and a roadmap keep the v1 sheet.
  const reg = useRegister();
  const inRegister = Boolean(reg) && !overlay;
  // The register shows its first row when the address names none. Before an edit, name it, so a change that
  // reorders the list (a new due date) cannot swap the inspector to another task mid-edit (review #32-1).
  const regRef = useRef(reg);
  regRef.current = reg;
  const pin = useCallback(() => {
    const r = regRef.current;
    if (r && r.implicit && r.selectedId === id) r.select(id);
  }, [id]);
  const [newProject, setNewProject] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const notes = useTaskNotes(id, initial);
  const { body, base, dirty } = notes;
  const edit = useEditMode(dirty);
  const { editing, setEditing, titleRef, editButtonRef } = edit;
  const record = useTaskRecord(id, initial, notes, edit);
  const { task, missing, taskRef, resumable } = record;
  const saves = useTaskSaves({ id, notes, record, pin, onChanged, onClose });
  const { saving, error, setError, remove } = saves;
  const fields = useFieldEdits(saves);
  const finishEditing = useFinishEditing({ notes, edit, saves, fields });

  if (missing || !task) return <TaskMissing id={id} missing={missing} inRegister={inRegister} overlay={overlay} onClose={onClose} />;

  const notesConflict = hasNotesConflict(body, base, task.body);
  return (
    <TaskFrame
      task={task}
      statuses={statuses}
      inRegister={inRegister}
      overlay={overlay}
      onClose={onClose}
      actions={
        <TaskActions
          task={task}
          editing={editing}
          editButtonRef={editButtonRef}
          saving={saving}
          titleError={fields.titleError}
          notesConflict={notesConflict}
          dirty={dirty}
          pin={pin}
          setEditing={setEditing}
          onDone={finishEditing}
          remove={remove}
        />
      }
    >
      {editing ? <TaskTitleField id={id} task={task} taskRef={taskRef} titleRef={titleRef} fields={fields} /> : null}

      {error ? <div className="tk-error" role="alert"><Icon name="error" size={14} />{error}</div> : null}

      {!editing ? (
        <TaskRead task={task} body={body} statuses={statuses} priorities={priorities} projects={projects} chips={chips} />
      ) : (
        <TaskEditForm
          wiring={{ id, task, taskRef, fields, setError }}
          notes={notes}
          saves={saves}
          notesConflict={notesConflict}
          projects={projects}
          labels={labels}
          statuses={statuses}
          priorities={priorities}
          newProject={newProject}
          setNewProject={setNewProject}
          copied={copied}
          setCopied={setCopied}
        />
      )}

      <TaskComments taskId={task.id} />

      <TaskFacts task={task} resumable={resumable} />
    </TaskFrame>
  );
}
