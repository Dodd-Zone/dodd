"use client";

// The title in the form. An empty one is refused where it was typed.

import type { RefObject } from "react";
import { BlurInput } from "@/components/tasks/panel/BlurInput";
import { UnsavedNote } from "@/components/tasks/panel/TaskTextField";
import type { FieldEdits } from "@/components/tasks/writes/use-field-edits";
import { Icon } from "@/components/ui/Icon";
import type { Task } from "@/lib/tasks-client";

export function TaskTitleField({ id, task, taskRef, titleRef, fields }: {
  id: string;
  task: Task;
  taskRef: RefObject<Task | null>;
  titleRef: RefObject<HTMLInputElement | null>;
  fields: FieldEdits;
}) {
  const { titleError, titleBad, titleResets, setTitleResets, flagTitle, unsaved, markUnsaved, commitField } = fields;
  return (
    <>
      <BlurInput
        inputRef={titleRef}
        className="tk-title-input"
        value={task.title}
        title={task.title}
        key={`title:${titleResets}`}
        aria-label="Title"
        normalize={(raw) => raw.trim()}
        aria-invalid={titleError || unsaved.title ? true : undefined}
        aria-describedby={titleError ? `tk-title-error-${id}` : unsaved.title ? `tk-unsaved-title-${id}` : undefined}
        onCommit={(raw) => {
          const v = raw.trim();
          flagTitle(!v);
          if (!v) return;
          if (v !== taskRef.current?.title) return commitField("title", "Title", { title: v });
          markUnsaved("title", null);
          return Promise.resolve(true);
        }}
        onRevert={() => {
          flagTitle(false);
          markUnsaved("title", null);
        }}
        onGone={() => markUnsaved("title", null)}
        onDraft={(v) => titleBad.current && v.trim() && flagTitle(false)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      <UnsavedNote k="title" id={id} unsaved={unsaved} />
      {titleError ? (
        <div className="tk-error" id={`tk-title-error-${id}`}>
          <Icon name="error" size={14} />
          <span role="alert">A task needs a title. Type one, or put back “{task.title}”.</span>
          <button
            type="button"
            className="abtn"
            onClick={() => {
              flagTitle(false);
              markUnsaved("title", null);
              setTitleResets((n) => n + 1);
              requestAnimationFrame(() => titleRef.current?.focus());
            }}
          >
            Put back
          </button>
        </div>
      ) : null}
    </>
  );
}
