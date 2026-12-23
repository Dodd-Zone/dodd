"use client";

// The files and folders the task is about.

import { PathList } from "@/components/tasks/PathList";
import type { ProjectChoice, Task, TaskPatch } from "@/lib/tasks-client";

export function TaskRefs({ task, projects, save }: { task: Task; projects: ProjectChoice[]; save: (patch: TaskPatch) => Promise<boolean> }) {
  return (
    <div className="tk-refs">
      <div className="tk-field-label">
        References <span className="tk-dim">(files and folders on this machine the task is about; paths only)</span>
      </div>
      <PathList
        paths={task.refs ?? []}
        onChange={(refs) => void save({ refs: refs.length ? refs : null })}
        addLabel="Add files or folders"
        pickerTitle={`References for ${task.key ?? task.id}`}
        start={projects.find((p) => p.value === task.project)?.dir}
      />
    </div>
  );
}
