"use client";

// The board. Cards open the detail panel; the board also changes status by drag (or the status menu in
// the detail panel, for keyboard use). Each move is a PATCH with ifUpdated (writes/use-board-move.ts). A lane per group of the filter bar: dragging a card
// to another lane moves it to that project, priority or owner too. Statuses, their order and their
// meaning (category) come from the task settings.

import { Fragment, useState, type DragEvent } from "react";
import type { Task } from "@/lib/tasks-client";
import { compareTasks, isOpen } from "@dodd/tasks/derive";
import { Icon } from "@/components/ui/Icon";
import { ProjectDot } from "@/components/tasks/Pickers";
import { BoardCard, DRAG } from "@/components/tasks/board/BoardCard";
import { useScrollEdges } from "@/components/tasks/board/use-scroll-edges";
import { useBoardMove } from "@/components/tasks/writes/use-board-move";
import { NoTasksYet } from "@/components/tasks/marks/NoTasksYet";
import type { ViewProps } from "@/components/tasks/view-props";
import { groupTasks, type TaskGroup } from "@/lib/tasks-view";

const DONE_SHOWN_DAYS = 14;

export function BoardView({ tasks, today, onOpen, onChanged, selected, meta, group, noTasks }: ViewProps & { onChanged: () => void }) {
  const [drop, setDrop] = useState<string | null>(null);
  // Columns past either edge of the scrolling grid: an edge fade and a line of text say so (V60-76).
  const { scroller, more } = useScrollEdges(tasks.length);

  const columns = meta.statuses.filter((s) => s.board !== false);
  const cutoff = new Date(Date.now() - DONE_SHOWN_DAYS * 86_400_000).toISOString();
  const statusOf = (t: Task) => moving[t.id]?.status ?? t.status;
  const lanes = group === "none" ? [{ id: "", label: "", tasks }] : groupTasks(tasks, group, meta);
  const { move, moving, error } = useBoardMove({ tasks, group, lanes, onChanged });
  // A card being dragged to another lane shows there until the save returns.
  const laneOf = (t: Task, lane: TaskGroup) => (moving[t.id]?.lane !== undefined ? moving[t.id].lane === lane.id : lane.tasks.includes(t));

  const allTasks = tasks;
  const shownIn = (t: Task, col: (typeof columns)[number]) => statusOf(t) === col.id && (col.category !== "closed" || (t.done_at ?? t.updated) >= cutoff);
  const template = { gridTemplateColumns: `repeat(${columns.length}, minmax(200px, 1fr))` };
  // Frame 0152: one grid. The status columns head it once, each lane (a project, a priority, an owner) is a band across them.
  return (
    <div className="tk-board-wrap">
      {error ? <div className="tk-error" role="alert"><Icon name="error" size={14} />{error}</div> : null}
      {/* The columns stay (they are where a new task lands), under the one sentence an empty workspace needs. */}
      {noTasks ? <NoTasksYet className="tk-empty-big" /> : null}
      <div className="tk-board-scroll" data-more-left={more.left ? "" : undefined} data-more-right={more.right ? "" : undefined}>
      <div ref={scroller} className="tk-board" role="list" aria-label="Tasks by status" style={template}>
        {columns.map((col) => (
          <div key={col.id} className="tk-col-head" role="presentation" data-status={col.id} data-cat={col.category}>
            <span>{col.label}</span>
            {col.category === "closed" ? <span className="tk-count">last {DONE_SHOWN_DAYS} days</span> : null}
            <span className="tk-count">{allTasks.filter((t) => shownIn(t, col)).length}</span>
          </div>
        ))}
        {lanes.map((lane) => {
          const laneTasks = allTasks.filter((t) => laneOf(t, lane));
          return (
            <Fragment key={lane.id || "-"}>
              {group !== "none" ? (
                <div className="tk-lane-head" role="presentation" style={lane.color ? ({ "--tk-lane": lane.color } as React.CSSProperties) : undefined}>
                  {lane.color ? <ProjectDot color={lane.color} /> : null}
                  <span className="tk-lane-title">{lane.label}</span>
                  {lane.hint ? <span className="tk-count">· {lane.hint}</span> : null}
                  <span className="tk-count">· {laneTasks.filter(isOpen).length} open</span>
                </div>
              ) : null}
              {columns.map((col) => {
                const dropId = `${lane.id}|${col.id}`;
                const cards = laneTasks.filter((t) => shownIn(t, col)).sort(compareTasks);
                return (
                  <div
                    key={col.id}
                    role="listitem"
                    className="tk-col"
                    data-status={col.id}
                    data-cat={col.category}
                    data-drop={drop === dropId ? "true" : undefined}
                    aria-label={`${lane.label ? `${lane.label}, ` : ""}${col.label}, ${cards.length}`}
                    onDragOver={(e: DragEvent) => {
                      e.preventDefault();
                      setDrop(dropId);
                    }}
                    onDragLeave={() => setDrop((d) => (d === dropId ? null : d))}
                    onDrop={(e: DragEvent) => {
                      e.preventDefault();
                      setDrop(null);
                      const id = e.dataTransfer.getData(DRAG);
                      if (id) void move(id, col.id, lane.id);
                    }}
                  >
                    {drop === dropId ? <div className="tk-drop" aria-hidden="true">Drop to set {col.label}</div> : null}
                    {cards.map((t) => (
                      <BoardCard key={t.id} t={t} today={today} meta={meta} selected={selected} onOpen={onOpen} hideProject={group === "project"} />
                    ))}
                    {!cards.length && group === "none" && drop !== dropId ? <p className="tk-empty">{col.category === "closed" ? `Nothing finished in the last ${DONE_SHOWN_DAYS} days.` : "Drop a task here."}</p> : null}
                  </div>
                );
              })}
            </Fragment>
          );
        })}
      </div>
      </div>
      {group !== "none" && !lanes.length && !noTasks ? <p className="tk-empty">No tasks match these filters.</p> : null}
      <p className="tk-dim tk-board-hint">Drag a card to change its status{group !== "none" ? `; to another lane to change its ${group}` : ""}. The status menu in a task does the same from the keyboard.{more.left || more.right ? " Scroll sideways for the other columns." : ""}</p>
    </div>
  );
}
