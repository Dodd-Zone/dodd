"use client";

// The properties under the title: status, owner, priority, due and project. On the owner's task each is a control that saves at once.

import { useRef, useState } from "react";
import { DatePicker, InlineAlert, PropertiesLine, PropertyChip, timeWords, useSavedWords, type PropertyChipProps } from "@dodd/ui";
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

function Due({ task, today, words }: { task: Task; today: string; words: (day: string) => string }) {
  const { now, choose, busy, next, problem } = useProperty(task, "due");
  const field = useRef<HTMLInputElement>(null);
  const shown = next ?? now;
  /** The date that stood in the field when somebody began to type over it, for as long as the text is no date of the task. Leaving asks first then. */
  const [over, setOver] = useState<string | null>(null);
  const [typed, setTyped] = useState(0);
  useLeaveGuard(over !== null ? "due date" : null, "task", typed);
  const settle = () => { if (field.current?.validity.valid !== false) setOver(null); };
  const other = over !== null && over !== shown;
  const said = useSavedWords(busy ? "saving" : problem ? "failed" : "idle", next === undefined ? null : `Due: ${words(next)}`, task.id);
  return (
    <span className="dodd-task-due" onInput={() => { setOver((was) => was ?? shown); setTyped((n) => n + 1); }} onBlur={() => setTimeout(settle)} onKeyUp={(e) => { if (e.key === "Enter" || e.key === "Escape") settle(); }}>
      <DatePicker ref={field} label="Due" value={over ?? shown} today={today} overdue={!busy && !other && isOpen(task) && now !== "" && now < today} aria-busy={busy || undefined} onValueChange={(to) => { setOver(null); choose(to, now, ...(next === undefined ? [] : [next])); }} />
      {problem ? <InlineAlert tone={problem.moved ? "warning" : "error"} text={problem.moved ? "Changed elsewhere: this is the date now" : problem.text} onRetry={problem.moved ? undefined : problem.retry} focusAfter={field} /> : other ? <InlineAlert tone="warning" text={`Changed elsewhere: the date is now ${words(shown)}. Yours takes its place.`} /> : null}
      <span className="sr-only" role="status">{said}</span>
    </span>
  );
}

export function TaskProperties({ record: { task, statuses, priorities, projects, project, today, asOf }, fixed }: { record: Record; fixed: boolean }) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const { dirty, moved } = useTaskDraft(task);
  const words = (day: string) => (day ? timeWords({ value: day, format: "date", now: asOf, timeZone })?.text ?? day : "none");
  const priority = task.priority?.toUpperCase();
  if (fixed) {
    const status = { value: statuses.find((s) => s.id === task.status)?.label ?? task.status, kind: MARK[categoryOfTask(task)] };
    return (
      <PropertiesLine label={`Properties of ${task.key ?? task.id}`}>
        {task.broken ? null : <PropertyChip label="Status" {...status} />}
        {task.broken ? null : <PropertyChip label="Owner" value={task.owner === "ai" ? "Agent" : "Me"} />}
        {priority ? <PropertyChip label="Priority" value={priority} mono /> : null}
        {task.due ? <PropertyChip label="Due" value={`Due ${words(task.due)}`} /> : null}
        {task.project ? <PropertyChip label="Project" value={project ?? task.project} mono={project !== null} /> : null}
      </PropertiesLine>
    );
  }
  return (
    <PropertiesLine label={`Properties of ${task.key ?? task.id}`}>
      <Property task={task} name="status" label="Status" options={statuses.map((s) => ({ value: s.id, label: s.label, status: s.id === "dropped" ? "skipped" : MARK[s.category] }))} />
      <Property
        task={task} name="owner" label="Owner"
        options={[{ value: "me", label: "Me" }, { value: "ai", label: "Agent", ...(dirty ? { disabled: true, hint: moved.length ? "Choose a text first" : "Save your changes first" } : {}), confirm: { question: "Give this task to an agent? Only agents can change it then.", confirmLabel: "Give it to an agent" } }]}
      />
      <Property task={task} name="priority" label="Priority" text={priority} options={[...priorities.map((p) => ({ value: p.id, label: priorityWords(p) })), { value: "", label: "No priority" }]} />
      <Due task={task} today={today} words={words} />
      <Property task={task} name="project" label="Project" options={[...projects.map((p) => ({ value: p.value, label: p.value })), { value: "", label: "No project" }]} />
    </PropertiesLine>
  );
}
