"use client";

// The weekly plan on Tasks (?view=week; frame 0113, owner decision 31): the week
// as columns, Overdue first, then each day that has something on it (Today always),
// in a grid of at most seven columns. What is not on a day (dated beyond the window,
// waiting or blocked, no date) is its own labelled section under the grid, each count
// linked from the summary line (V60-50). Built
// by buildWorkPlan (lib/data/today-plan.ts) from the tasks the filter bar lets
// through, so a project or label filter narrows the week too. A task sits on its
// deadline when that is close, else on its planned day (marked). Every task is
// a button that opens it in the inspector; nothing is capped, the page scrolls.
// Today keeps a one-line summary of this (components/today/TodayView.tsx).

import { useMemo } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { buildWorkPlan, type PlanTask, type WorkPlan } from "@/lib/data/today-plan";
import type { ProjectChoice, Task, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";

/** The plan Today summarises, over these tasks, with no limit on the open list (the plan's default keeps Today's list short; "No dates" is built from it). */
export function weekPlanOf(tasks: Task[], today: string, projects: ProjectChoice[], priorities: TaskPriorityDef[]): WorkPlan {
  return buildWorkPlan(tasks, today, projects, { priorities, openLimit: Number.MAX_SAFE_INTEGER });
}

/** Undated tasks shown under "No dates" before the link to the list. */
const NO_DATE_CAP = 12;

function TaskButton({ t, planned, selected, onOpen, statusLabel }: { t: PlanTask; planned: boolean; selected: boolean; onOpen: (id: string) => void; statusLabel?: string }) {
  const facts = [statusLabel, t.waitingOn ? `waiting on ${t.waitingOn}` : null, t.priority, t.daysLate ? `${t.daysLate} ${t.daysLate === 1 ? "day" : "days"} late` : null, t.owner === "ai" ? "AI" : null, planned ? "planned day" : null].filter(Boolean);
  return (
    <button type="button" className="wk-task" style={{ ["--c" as string]: t.project?.color ?? undefined }} aria-current={selected ? "true" : undefined} title={`${t.ref} ${t.title}`} onClick={() => onOpen(t.id)}>
      <span className="wk-task-ref">{t.ref}</span>
      <span className="wk-task-title">{t.title}</span>
      {facts.length ? <span className="wk-task-facts">{facts.join(" · ")}</span> : null}
    </button>
  );
}

function Column({ id, level = 2, label, kind, tasks, planned = [], note, selected, onOpen, statusLabels }: { id?: string; /** Day columns are h2; the columns under "Not on a day" (itself h2) are h3. */ level?: 2 | 3; label: string; kind: "overdue" | "today" | "day" | "later" | "none" | "stuck"; tasks: PlanTask[]; planned?: string[]; note?: string; selected: string | null; onOpen: (id: string) => void; /** Shown on each task, by status id (the waiting and blocked column). */ statusLabels?: Record<string, string> }) {
  const Heading = level === 3 ? "h3" : "h2";
  return (
    <section id={id} className="wk-col" data-kind={kind} aria-label={`${label}, ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`}>
      <Heading className="wk-col-h">
        <span>{label}</span>
        <span className="s-count" data-tone={kind === "overdue" && tasks.length ? "danger" : undefined}>{tasks.length}</span>
      </Heading>
      {note ? <p className="wk-col-note">{note}</p> : null}
      {tasks.map((t) => (
        <TaskButton key={t.id} t={t} planned={planned.includes(t.id)} selected={selected === t.id} onOpen={onOpen} statusLabel={statusLabels?.[t.status] ?? (statusLabels ? t.status : undefined)} />
      ))}
      {tasks.length ? null : <p className="wk-col-empty">{kind === "overdue" ? "Nothing late" : "Nothing planned"}</p>}
    </section>
  );
}

export function WeekPlan({ plan, statuses, selected, onOpen, listHref }: { plan: WorkPlan; /** For the label of a waiting or blocked task's status. */ statuses: TaskStatusDef[]; selected: string | null; onOpen: (id: string) => void; /** The list of every open task, for the tasks past the cap. */ listHref: string }) {
  const h = plan.horizon;
  // Every open task is in exactly one column: waiting and blocked ones (dated or not) in their own, which leaves the
  // plan's days (it is not work you can do on a day), the rest with no date under No dates.
  const noDates = useMemo(() => {
    const seen = new Set<string>();
    return [...plan.doing, ...plan.open, ...plan.agent].filter((t) => !t.due && !t.scheduled && !seen.has(t.id) && !!seen.add(t.id));
  }, [plan]);
  const statusLabels = useMemo(() => Object.fromEntries(statuses.map((s) => [s.id, s.label])), [statuses]);
  const placed = h.days.reduce((n, d) => n + d.tasks.length, 0);
  // The counts of what is not on a day, each a link to its column below.
  const apart = [
    { id: "wk-later", n: h.later.length, text: "dated after the week" },
    { id: "wk-stuck", n: plan.stuck.length, text: "waiting or blocked" },
    { id: "wk-none", n: noDates.length, text: "with no dates" },
  ].filter((x) => x.n);
  return (
    <div className="wk" data-testid="week-plan">
      {/* Two lines on purpose, one each: the line count must not depend on the pane's width, or opening a task (a narrower pane) moves the plan under it. */}
      <p className="wk-sum">
        <Icon name="today" size={14} />
        <span>Weekly plan to {h.windowEnd.slice(5)}: {placed} {placed === 1 ? "task" : "tasks"} on a day, by deadline then by planned day</span>
      </p>
      {apart.length ? (
        <p className="wk-sum wk-sum--apart">
          <span>Not on a day: {apart.map((x, i) => <span key={x.id}>{i ? ", " : ""}<a className="tk-link" href={`#${x.id}`}>{x.n} {x.text}</a></span>)}</span>
        </p>
      ) : null}
      <div className="wk-grid">
        {h.overdue.length ? <Column label="Overdue" kind="overdue" tasks={h.overdue} selected={selected} onOpen={onOpen} /> : null}
        {h.days.map((d) => (
          <Column key={d.date} label={d.label} kind={d.today ? "today" : "day"} tasks={d.tasks} planned={d.planned} selected={selected} onOpen={onOpen} />
        ))}
      </div>
      <section className="wk-apart" aria-label="Not on a day">
        <h2 className="wk-apart-h">Not on a day</h2>
        <div className="wk-grid wk-grid--apart">
          {h.later.length ? <Column id="wk-later" level={3} label="Later" kind="later" tasks={h.later} note={`Dated after ${h.windowEnd.slice(5)}`} selected={selected} onOpen={onOpen} /> : null}
          {plan.stuck.length ? <Column id="wk-stuck" level={3} label="Waiting or blocked" kind="stuck" tasks={plan.stuck} note="Not work for a day until it clears" statusLabels={statusLabels} selected={selected} onOpen={onOpen} /> : null}
          <section id="wk-none" className="wk-col" data-kind="none" aria-label={`No dates, ${noDates.length} tasks`}>
            <h3 className="wk-col-h">
              <span>No dates</span>
              <span className="s-count">{noDates.length}</span>
            </h3>
            <p className="wk-col-note">Open, with no deadline and no planned day</p>
            {noDates.slice(0, NO_DATE_CAP).map((t) => (
              <TaskButton key={t.id} t={t} planned={false} selected={selected === t.id} onOpen={onOpen} />
            ))}
            {noDates.length > NO_DATE_CAP ? (
              <Link className="tk-link" href={listHref}>
                {noDates.length - NO_DATE_CAP} more in the list
              </Link>
            ) : null}
            {noDates.length ? null : <p className="wk-col-empty">Everything open has a date</p>}
          </section>
        </div>
      </section>
    </div>
  );
}
