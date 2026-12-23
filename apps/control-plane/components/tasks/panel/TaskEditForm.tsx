"use client";

// The panel's form under the title: fields, references, the agent note, checklist and notes.

import { ProjectModal } from "@/components/tasks/ProjectModal";
import { TaskAiNote } from "@/components/tasks/panel/TaskAiNote";
import { TaskChecklist } from "@/components/tasks/panel/TaskChecklist";
import { TaskFields } from "@/components/tasks/panel/TaskFields";
import { TaskNotes } from "@/components/tasks/panel/TaskNotes";
import { TaskRefs } from "@/components/tasks/panel/TaskRefs";
import type { TextFieldWiring } from "@/components/tasks/panel/TaskTextField";
import type { TaskNotesState } from "@/components/tasks/writes/use-task-notes";
import type { TaskSaves } from "@/components/tasks/writes/use-task-saves";
import type { ProjectChoice, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";

export function TaskEditForm({ wiring, notes, saves, notesConflict, projects, labels, statuses, priorities, newProject, setNewProject, copied, setCopied }: {
  wiring: TextFieldWiring;
  notes: TaskNotesState;
  saves: TaskSaves;
  notesConflict: boolean;
  projects: ProjectChoice[];
  labels: string[];
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  newProject: string | null;
  setNewProject: (name: string | null) => void;
  copied: boolean;
  setCopied: (copied: boolean) => void;
}) {
  const { task } = wiring;
  const { body, setNotes } = notes;
  const { save, saveBody } = saves;
  return (
    <>
      <TaskFields wiring={wiring} projects={projects} labels={labels} statuses={statuses} priorities={priorities} save={save} onAddProject={setNewProject} />

      <TaskRefs task={task} projects={projects} save={save} />

      <TaskAiNote task={task} body={body} copied={copied} setCopied={setCopied} />

      <TaskChecklist body={body} setNotes={setNotes} saveBody={saveBody} />

      <TaskNotes task={task} notes={notes} saves={saves} notesConflict={notesConflict} />

      {newProject !== null ? (
        <ProjectModal
          initialName={newProject}
          takenKeys={projects.filter((p) => p.group === "project").map((p) => p.value)}
          onClose={() => setNewProject(null)}
          onCreated={(p) => {
            setNewProject(null);
            void save({ project: p.key });
          }}
        />
      ) : null}
    </>
  );
}
