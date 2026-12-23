"use client";

// A text field of the task, saved on blur; keyed by its name so another field's save never resets it.

import type { RefObject } from "react";
import { BlurInput } from "@/components/tasks/panel/BlurInput";
import type { FieldEdits } from "@/components/tasks/writes/use-field-edits";
import type { Task } from "@/lib/tasks-client";

const TEXT_LABEL = { estimate: "Estimate", jira: "Jira", waiting_on: "Waiting on", repo: "Repo", branch: "Branch", worktree: "Worktree", pr: "Pull request" } as const;

/** Why a field's edit did not save, beside the field. */
export function UnsavedNote({ k, id, unsaved }: { k: string; id: string; unsaved: Record<string, string> }) {
  return unsaved[k] ? (
    <span className="tk-field-error" id={`tk-unsaved-${k}-${id}`} role="alert">
      Not saved. {unsaved[k]}
    </span>
  ) : null;
}

export interface TextFieldWiring {
  id: string;
  task: Task;
  taskRef: RefObject<Task | null>;
  fields: FieldEdits;
  setError: (error: string) => void;
}

export function TaskTextField({ k, placeholder, upper = false, id, task, taskRef, fields, setError }: TextFieldWiring & { k: keyof typeof TEXT_LABEL; placeholder: string; upper?: boolean }) {
  const { unsaved, unsavedRef, markUnsaved, commitField } = fields;
  const norm = (raw: string) => (upper ? raw.trim().toUpperCase() : raw.trim());
  return (
    <>
      <BlurInput
        key={k}
        value={task[k] ?? ""}
        normalize={norm}
        placeholder={placeholder}
        aria-invalid={unsaved[k] ? true : undefined}
        aria-describedby={unsaved[k] ? `tk-unsaved-${k}-${id}` : undefined}
        onCommit={(raw) => {
          const v = norm(raw);
          if (v !== (taskRef.current?.[k] ?? "")) return commitField(k, TEXT_LABEL[k], { [k]: v || null });
          markUnsaved(k, null);
          return Promise.resolve(true);
        }}
        onRevert={() => markUnsaved(k, null)}
        onGone={() => {
          // A status that hides the field (Waiting on) drops an edit that did not save: say so.
          if (unsavedRef.current[k]) setError(`Your ${TEXT_LABEL[k]} edit did not save and was dropped: the field is hidden for this status.`);
          markUnsaved(k, null);
        }}
      />
      <UnsavedNote k={k} id={id} unsaved={unsaved} />
    </>
  );
}
