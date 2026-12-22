"use client";

// The notes in the form: the text, the choice when the saved notes moved on under it, and Save or Discard.

import type { TaskNotesState } from "@/components/tasks/writes/use-task-notes";
import type { TaskSaves } from "@/components/tasks/writes/use-task-saves";
import { Icon } from "@/components/ui/Icon";
import type { Task } from "@/lib/tasks-client";

export function TaskNotes({ task, notes, saves, notesConflict }: { task: Task; notes: TaskNotesState; saves: TaskSaves; notesConflict: boolean }) {
  const { body, dirty, notesRef, setNotes } = notes;
  const { saving, saveBody, keepMine, takeTheirs } = saves;
  return (
    <div className="tk-notes">
      <div className="tk-field-label">
        Notes <span className="tk-dim">(markdown: <code>## Brief</code> for agents, <code>- [ ]</code> for a checklist)</span>
      </div>
      <textarea
        ref={notesRef}
        value={body}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={() => !notesConflict && void saveBody()}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            if (!notesConflict) void saveBody();
          }
        }}
        rows={14}
        aria-label="Notes"
      />
      {notesConflict ? (
        <div className="tk-error tk-conflict">
          <Icon name="warning" size={14} />
          <span className="tk-conflict-text">
            <span role="alert">These notes were changed somewhere else while you were editing them. Your text is kept above; choose which version to keep.</span>
            <details>
              <summary>Show the saved notes</summary>
              <pre>{task.body || "(empty)"}</pre>
            </details>
          </span>
          <span className="tk-conflict-actions">
            <button type="button" className="abtn abtn--primary" onClick={keepMine}>Keep mine</button>
            <button type="button" className="abtn" onClick={takeTheirs}>Take theirs</button>
          </span>
        </div>
      ) : null}
      <div className="tk-notes-bar">
        <button type="button" className="abtn abtn--primary" disabled={!dirty || saving || notesConflict} onClick={() => void saveBody()}>
          Save notes
        </button>
        {dirty && !notesConflict ? (
          <button
            type="button"
            className="abtn"
            onClick={() => setNotes(task.body, task.body)}
          >
            Discard changes
          </button>
        ) : null}
      </div>
    </div>
  );
}
