"use client";

// The List view: the tasks as a register inside R4's RegisterSplit.

import { Fragment } from "react";
import type { Task } from "@/lib/tasks-client";
import { dueLabel } from "@/lib/tasks-client";
import { categoryOfTask, checklistOf, isOpen } from "@dodd/tasks/derive";
import { ProjectDot } from "@/components/tasks/Pickers";
import { TaskChips } from "@/components/tasks/TaskChips";
import { StatusTag } from "@/components/tasks/marks/TaskMarks";
import { projectOf, type TaskGroup, type TaskMeta } from "@/lib/tasks-view";
import { RegisterRowLink, type RegisterApi } from "@/components/register/RegisterSplit";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A date as the calendar has it ("13 Dec"), for past and finished dates. */
function calendar(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[(m || 1) - 1]}`;
}

/** The plan and due line of a register row: "Plan Tue" over "Due Fri", or "2 days late". Lateness is for
 *  open tasks only; a finished task, and a date already past, shows its calendar date (review #32-2). */
function PlanDue({ t, today }: { t: Task; today: string }) {
  const open = isOpen(t);
  const late = open && !!t.due && t.due < today;
  const label = (iso: string) => (!open || iso < today ? calendar(iso) : dueLabel(iso, today));
  return (
    <>
      <span className="tk-reg-plan" data-none={t.scheduled ? undefined : ""}>{t.scheduled ? `Plan ${label(t.scheduled)}` : "Unscheduled"}</span>
      {t.due ? <span className="tk-reg-due" data-late={late ? "" : undefined}>{late ? dueLabel(t.due, today) : `Due ${label(t.due)}`}</span> : null}
    </>
  );
}

/**
 * The List view as a register (frame 0113): Task (key, project and title), Status, Pri / Who, Plan / Due,
 * Steps, with column headers and 1px rules, inside R4's RegisterSplit (rows carry reg.rowProps). On a
 * phone a row stacks: key and project with the status tag, the title, then the facts in one mono line.
 */
export function TaskRegister({ rows, groups, today, meta, reg, hideProject }: { rows: Task[]; groups: TaskGroup[] | null; today: string; meta: TaskMeta; reg: RegisterApi; hideProject?: boolean }) {
  const split = reg.mode === "split" && reg.selectedId !== null;
  const row = (t: Task) => {
    const cl = checklistOf(t.body);
    const p = hideProject ? null : projectOf(meta.projects, t.project);
    const prio = t.priority ? meta.priorities.find((x) => x.id === t.priority) : undefined;
    const who = t.owner === "ai" ? "AI" : "Me";
    return (
      <tr key={t.id} className="rg-row tk-row" data-status={t.status} data-cat={categoryOfTask(t)} {...reg.rowProps(t.id)}>
        <td data-primary="">
          <div className="tk-reg-main">
            <span className="tk-reg-key">
              <RegisterRowLink id={t.id} className="tk-row-id">{t.key ?? t.id}</RegisterRowLink>
              {p ? <span className="tk-reg-project"><ProjectDot color={p.color} />{p.name}</span> : null}
              <TaskChips chips={meta.chips?.[t.id]} />
            </span>
            <span className="tk-row-title">{t.title}</span>
            {/* On a phone every fact is here; beside the inspector, when the Plan / Due column does not fit, only the dates. */}
            <span className="tk-reg-facts">
              {t.priority ? <span className="tk-reg-fact-more" data-tone={prio?.tone && prio.tone !== "none" ? prio.tone : undefined}><span className="sr-only">Priority </span>{t.priority.toUpperCase()}</span> : null}
              <span className="tk-reg-fact-more"><span className="sr-only">Owner </span>{who}</span>
              <PlanDue t={t} today={today} />
              {cl.total ? <span className="tk-reg-fact-more"><span className="sr-only">Steps </span>{cl.done}/{cl.total}</span> : null}
            </span>
          </div>
        </td>
        <td className="tk-reg-status"><StatusTag t={t} meta={meta} /></td>
        <td className="rg-mono tk-reg-col"><span data-tone={prio?.tone && prio.tone !== "none" ? prio.tone : undefined}>{t.priority ? t.priority.toUpperCase() : "–"}</span> · {who}</td>
        <td className="rg-mono tk-reg-col tk-reg-plandue"><PlanDue t={t} today={today} /></td>
        <td className="rg-mono rg-end tk-reg-col">{cl.total ? `${cl.done}/${cl.total}` : "–"}</td>
      </tr>
    );
  };
  const cols = 5;
  return (
    <table className="rg-table tk-reg" data-split={split ? "" : undefined}>
      <caption className="sr-only">Tasks</caption>
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col" style={{ width: 112 }}>Status</th>
          <th scope="col" className="rg-mono" style={{ width: 96 }}>Pri / Who</th>
          <th scope="col" className="rg-mono tk-reg-plandue" style={{ width: 150 }}>Plan / Due</th>
          <th scope="col" className="rg-mono rg-end" style={{ width: 64 }}>Steps</th>
        </tr>
      </thead>
      <tbody>
        {groups
          ? groups.map((g) => (
              <Fragment key={g.id || "-"}>
                <tr className="rg-group">
                  <th colSpan={cols} scope="colgroup">
                    {g.color ? <ProjectDot color={g.color} /> : null}
                    {g.label}{g.hint ? ` · ${g.hint}` : ""} · {g.tasks.length}
                  </th>
                </tr>
                {g.tasks.map(row)}
              </Fragment>
            ))
          : rows.map(row)}
      </tbody>
    </table>
  );
}
