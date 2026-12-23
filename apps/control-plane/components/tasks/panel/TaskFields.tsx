"use client";

// The task's fields in the form. Each change is saved at once.

import type { ComponentProps, ReactNode } from "react";
import { categoryOfTask } from "@dodd/tasks/derive";
import { Select } from "@/components/primitives/Select";
import { DatePicker } from "@/components/primitives/DatePicker";
import { LabelInput, ProjectPicker } from "@/components/tasks/Pickers";
import { TaskTextField, type TextFieldWiring } from "@/components/tasks/panel/TaskTextField";
import { useWorkspaceToday } from "@/components/shell/WorkspaceClock";
import { Icon } from "@/components/ui/Icon";
import { DueBadge } from "@/components/ui/Badges";
import type { ProjectChoice, TaskPatch, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";

export function TaskFields({ wiring, projects, labels, statuses, priorities, save, onAddProject }: {
  wiring: TextFieldWiring;
  projects: ProjectChoice[];
  labels: string[];
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  save: (patch: TaskPatch) => Promise<boolean>;
  onAddProject: (name: string) => void;
}) {
  const { task } = wiring;
  const today = useWorkspaceToday();
  const field = (label: string, control: ReactNode) => (
    <label className="tk-field">
      <span>{label}</span>
      {control}
    </label>
  );
  const textField = (k: ComponentProps<typeof TaskTextField>["k"], placeholder: string, upper = false) => (
    <TaskTextField {...wiring} k={k} placeholder={placeholder} upper={upper} />
  );

  return (
    <div className="tk-fields">
      {field(
        "Status",
        <Select
          aria-label="Status"
          value={task.status}
          options={statuses.map((s) => ({ value: s.id, label: s.label, hint: s.label.toLowerCase() === s.category ? undefined : s.category }))}
          onChange={(status) => void save({ status })}
        />,
      )}
      <div className="tk-field">
        <span>Who</span>
        <div className="tk-seg" role="radiogroup" aria-label="Who does it">
          {(["me", "ai"] as const).map((o) => (
            <button key={o} type="button" role="radio" aria-checked={task.owner === o} data-on={task.owner === o ? "true" : undefined} onClick={() => task.owner !== o && void save({ owner: o })}>
              <Icon name={o === "me" ? "user" : "bot"} />
              {o === "me" ? "Me" : "AI"}
            </button>
          ))}
        </div>
      </div>
      {field(
        "Priority",
        <Select
          aria-label="Priority"
          value={task.priority ?? ""}
          options={[{ value: "", label: "None" }, ...priorities.map((p) => ({ value: p.id, label: p.label }))]}
          onChange={(v) => void save({ priority: v || null })}
        />,
      )}
      {field(
        "Due",
        <span className="tk-date">
          <DatePicker aria-label="Due" value={task.due ?? ""} onChange={(v) => void save({ due: v || null })} />
          <DueBadge due={task.due} today={today} />
        </span>,
      )}
      {field("Do it on", <DatePicker aria-label="Do it on" value={task.scheduled ?? ""} onChange={(v) => void save({ scheduled: v || null })} />)}
      {/* A div, not a <label>: a click on a label goes to its first button (a chip's x). */}
      <div className="tk-field">
        <span>Project</span>
        <ProjectPicker
          value={task.project}
          projects={projects}
          onChange={(v) => {
            if ((v ?? "") !== (task.project ?? "")) void save({ project: v });
          }}
          onAdd={(name) => onAddProject(name)}
        />
      </div>
      <div className="tk-field">
        <span>Labels</span>
        <LabelInput
          value={task.labels ?? []}
          options={labels}
          onChange={(v) => void save({ labels: v.length ? v : null })}
        />
      </div>
      {field("Estimate", textField("estimate", "e.g. 30m, 2h, half-day"))}
      {field("Jira", textField("jira", "optional, e.g. ABC-123", true))}
      {categoryOfTask(task) === "waiting" ? field("Waiting on", textField("waiting_on", "who or what")) : null}
      {(
        [
          ["repo", "Repo", "checkout path or owner/name"],
          ["branch", "Branch", "e.g. feat/my-change"],
          ["worktree", "Worktree", "absolute path"],
          ["pr", "Pull request", "https://github.com/…/pull/1"],
        ] as const
      ).map(([k, label, placeholder]) => (
        <label key={k} className="tk-field">
          <span>{label}</span>
          {textField(k, placeholder)}
        </label>
      ))}
    </div>
  );
}
