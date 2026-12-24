"use client";

// The board of /tasks?view=board: the found tasks as cards, a column for each status (lib/pages/task-board.ts). A task of the owner goes to
// another status by a drop or with the keys; only agents move theirs. Pinned by e2e/specs/42-tasks-board.spec.mjs.

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { MouseEvent } from "react";
import { Board, OwnerMark, Status, Tag, TextLink, Time, type BoardCard } from "@dodd/ui";
import { categoryOfTask, isOpen } from "@dodd/tasks/derive";
import type { RowClock } from "@/components/page/ListPage";
import type { useRecordPanel } from "@/components/page/RecordPanel";
import { boardOf, CLOSED_SHOWN_DAYS } from "@/lib/pages/task-board";
import type { TasksView } from "@/lib/pages/task-fields";
import type { Task } from "@/lib/tasks-client";
import { useTaskMoves } from "./use-task-moves";

function Foot({ task, now, timeZone }: { task: Task } & RowClock) {
  return (
    <>
      <OwnerMark owner={task.owner} />
      {isOpen(task) && task.due ? <Time value={task.due} now={now} timeZone={timeZone} format="due" exact="row" /> : null}
      {task.priority ? <Tag kind="priority" label={task.priority.toUpperCase()} /> : null}
      {categoryOfTask(task) === "waiting" && task.waiting_on ? <span data-part="waits">Waiting on {task.waiting_on}</span> : null}
    </>
  );
}

export function TaskBoard({ tasks, view, clock, link, reread }: { tasks: Task[]; view: TasksView; clock: RowClock; link: ReturnType<typeof useRecordPanel>["link"]; reread: () => void }) {
  const path = usePathname();
  const query = useSearchParams();
  const { latest, placed, wrong, move, seen } = useTaskMoves(reread);
  const { columns, cards, left } = boardOf(view, tasks.map(latest), placed);

  const card = ({ task, column }: (typeof cards)[number]): BoardCard => {
    const { linkProps, ...at } = link(task.id);
    const failed = wrong(task);
    return {
      id: task.id, column, recordKey: task.key ?? task.id, title: task.title, ...at,
      linkProps: { ...linkProps, onClick: (e: MouseEvent) => { seen(task.id); linkProps.onClick(e); } },
      fixed: task.owner === "ai" ? "Read-only" : undefined,
      foot: <Foot task={task} {...clock} />,
      state: failed ? <Status kind={failed === "changed" ? "attention" : "failed"} label={failed === "changed" ? "Changed elsewhere" : "Not moved"} /> : undefined,
    };
  };
  // A column that is empty because of the filters doesn't say that there are no tasks.
  const filtered = [...query.keys()].some((name) => !["view", "group", "sort", "tab", "task", "mission"].includes(name));
  const inList = (statuses: string[]) => {
    const q = new URLSearchParams(query);
    for (const name of ["view", "task", "mission", "group"]) q.delete(name);
    q.set("status", statuses.join(","));
    return `${path}?${q}`;
  };

  return (
    <>
      <Board
        label="Tasks by status"
        columns={columns.map(({ id, label, closed }) => ({ id, label, ...(closed ? { note: `last ${CLOSED_SHOWN_DAYS} days` } : {}), empty: filtered ? "None found" : closed ? "Nothing finished lately" : "No tasks" }))}
        cards={cards.map(card)}
        onMove={(id, to) => { const task = tasks.find((t) => t.id === id); if (task) void move(task, to); }}
        as={Link}
      />
      {left.length ? (
        <p className="dodd-board-left">Not on the board: {left.map(({ text, statuses, more }, i) => <span key={text}>{i ? ", " : ""}{more ? `${text} (see ` : ""}<TextLink as={Link} href={inList(statuses)} label={more ?? text} />{more ? ")" : ""}</span>)}</p>
      ) : null}
    </>
  );
}
