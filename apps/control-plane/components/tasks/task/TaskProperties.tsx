"use client";

// The properties under the title: status, owner, priority, due and project. On the owner's task each is a control that saves at once.

import { useEffect, useRef, useState } from "react";
import { DatePicker, InlineAlert, PropertiesLine, PropertyChip, timeWords, type PropertyChipProps } from "@dodd/ui";
import { categoryOfTask, isOpen } from "@dodd/tasks/derive";
import { useChange } from "@/components/page/record-context";
import { useLeaveGuard } from "@/components/shell/leave-guard";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { RecordView } from "@/lib/pages/record-view";
import type { TaskRecord } from "@/lib/pages/task";
import { MARK, priorityWords } from "@/lib/pages/task-fields";
import type { Task } from "@/lib/tasks-client";
import { setProperty } from "./change-task";
import { useTaskDraft } from "./use-task-draft";

type Name = "status" | "owner" | "priority" | "due" | "project";
type Record = RecordView<TaskRecord>;

/** One property on its way: what was chosen, and what became of it. `from`: what may stand there when its turn comes. */
function useProperty(task: Task, name: Name) {
  const { change, busy, error } = useChange();
  const [chosen, setChosen] = useState({ to: "", from: "" });
  const now = task[name] ?? "";
  const choose = (to: string, ...from: string[]) => {
    setChosen({ to, from: now });
    void change(() => setProperty(task, name, (to || null) as Task[Name], ...from.map((one) => (one || undefined) as Task[Name])), `The ${name} of “${task.title}” was not changed`);
  };
  // Once the value is there after all, what went wrong is over.
  const failed = !busy && error !== null && now !== chosen.to;
  return {
    now, choose, busy, next: busy ? chosen.to : undefined,
    problem: failed ? { moved: now !== chosen.from, text: `Could not save: ${error}`, retry: () => choose(chosen.to, now) } : null,
  };
}

function Property({ task, name, ...chip }: { task: Task; name: Name } & Omit<PropertyChipProps, "value" | "onChoose" | "state" | "next" | "message" | "onRetry" | "record">) {
  const { now, choose, busy, next, problem } = useProperty(task, name);
  return (
    <PropertyChip
      {...chip} record={task.id} value={now} onChoose={choose} next={next} state={busy ? "saving" : problem ? (problem.moved ? "changed" : "failed") : "idle"}
      message={problem && !problem.moved ? problem.text : undefined} onRetry={problem?.retry}
    />
  );
}

function Due({ task, today }: { task: Task; today: string }) {
  const { now, choose, busy, next, problem } = useProperty(task, "due");
  const field = useRef<HTMLInputElement>(null);
  /** A text that is no date stands in the field. It is not the task's, so leaving asks first. */
  const [unread, setUnread] = useState(false);
  useLeaveGuard(unread ? "due date" : null, "task");
  useEffect(() => setUnread(false), [now]);
  return (
    <span className="dodd-task-due" onInput={() => setUnread(true)} onBlur={() => setTimeout(() => setUnread(field.current?.validity.valid === false))}>
      <DatePicker ref={field} label="Due" value={next ?? now} today={today} overdue={!busy && isOpen(task) && now !== "" && now < today} aria-busy={busy || undefined} onValueChange={(to) => { setUnread(false); choose(to, now, ...(next === undefined ? [] : [next])); }} />
      {problem ? <InlineAlert tone={problem.moved ? "warning" : "error"} text={problem.moved ? "Changed elsewhere: this is the date now" : problem.text} onRetry={problem.moved ? undefined : problem.retry} focusAfter={field} /> : null}
    </span>
  );
}

export function TaskProperties({ record: { task, statuses, priorities, projects, project, today, asOf }, fixed }: { record: Record; fixed: boolean }) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const { dirty } = useTaskDraft(task);
  const priority = task.priority?.toUpperCase();
  if (fixed) {
    const status = { value: statuses.find((s) => s.id === task.status)?.label ?? task.status, kind: MARK[categoryOfTask(task)] };
    return (
      <PropertiesLine label={`Properties of ${task.key ?? task.id}`}>
        {task.broken ? null : <PropertyChip label="Status" {...status} />}
        {task.broken ? null : <PropertyChip label="Owner" value={task.owner === "ai" ? "Agent" : "Me"} />}
        {priority ? <PropertyChip label="Priority" value={priority} mono /> : null}
        {task.due ? <PropertyChip label="Due" value={`Due ${timeWords({ value: task.due, format: "date", now: asOf, timeZone })?.text ?? task.due}`} /> : null}
        {task.project ? <PropertyChip label="Project" value={project ?? task.project} mono={project !== null} /> : null}
      </PropertiesLine>
    );
  }
  return (
    <PropertiesLine label={`Properties of ${task.key ?? task.id}`}>
      <Property task={task} name="status" label="Status" options={statuses.map((s) => ({ value: s.id, label: s.label, status: s.id === "dropped" ? "skipped" : MARK[s.category] }))} />
      <Property
        task={task} name="owner" label="Owner"
        options={[{ value: "me", label: "Me" }, { value: "ai", label: "Agent", ...(dirty ? { disabled: true, hint: "Save your changes first" } : {}), confirm: { question: "Give this task to an agent? Only agents can change it then.", confirmLabel: "Give it to an agent" } }]}
      />
      <Property task={task} name="priority" label="Priority" text={priority} options={[...priorities.map((p) => ({ value: p.id, label: priorityWords(p) })), { value: "", label: "No priority" }]} />
      <Due task={task} today={today} />
      <Property task={task} name="project" label="Project" options={[...projects.map((p) => ({ value: p.value, label: p.value })), { value: "", label: "No project" }]} />
    </PropertiesLine>
  );
}
