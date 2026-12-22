"use client";

// The board. Cards open the detail panel; the board also changes status by drag (or the status menu in
// the detail panel, for keyboard use). Each move is a PATCH with ifUpdated, so a concurrent edit from a
// Claude session is reported instead of overwritten. A lane per group of the filter bar: dragging a card
// to another lane moves it to that project, priority or owner too. Statuses, their order and their
// meaning (category) come from the task settings.

import { Fragment, useEffect, useRef, useState, type DragEvent } from "react";
import type { Task, TaskPatch } from "@/lib/tasks-client";
import { ApiError, patchTask } from "@/lib/tasks-client";
import { compareTasks, isOpen, isReadyForAgent } from "@dodd/tasks/derive";
import { Icon } from "@/components/ui/Icon";
import { ProjectDot } from "@/components/tasks/Pickers";
import { CardFoot } from "@/components/tasks/board/BoardCard";
import { NoTasksYet } from "@/components/tasks/marks/NoTasksYet";
import { PriorityChip, TaskRef } from "@/components/tasks/marks/TaskMarks";
import type { ViewProps } from "@/components/tasks/view-props";
import { groupTasks, type GroupBy, type TaskGroup } from "@/lib/tasks-view";

const DRAG = "application/x-dodd-task";
const DONE_SHOWN_DAYS = 14;

/** The patch that puts a task in a lane of the board's grouping. */
function lanePatch(group: GroupBy, laneId: string): TaskPatch {
  if (group === "project") return { project: laneId || null };
  if (group === "priority") return { priority: laneId || null };
  if (group === "owner") return laneId === "me" || laneId === "ai" ? { owner: laneId } : {};
  return {};
}

export function BoardView({ tasks, today, onOpen, onChanged, selected, meta, group, noTasks }: ViewProps & { onChanged: () => void }) {
  const [drop, setDrop] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<Record<string, { status: string; lane?: string }>>({});
  // Columns past either edge of the scrolling grid: an edge fade and a line of text say so (V60-76).
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setMore((m) => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      return m.left === left && m.right === right ? m : { left, right };
    });
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro.disconnect(); };
  }, [tasks.length]);

  const columns = meta.statuses.filter((s) => s.board !== false);
  const cutoff = new Date(Date.now() - DONE_SHOWN_DAYS * 86_400_000).toISOString();
  const statusOf = (t: Task) => moving[t.id]?.status ?? t.status;
  const lanes = group === "none" ? [{ id: "", label: "", tasks }] : groupTasks(tasks, group, meta);
  // A card being dragged to another lane shows there until the save returns.
  const laneOf = (t: Task, lane: TaskGroup) => (moving[t.id]?.lane !== undefined ? moving[t.id].lane === lane.id : lane.tasks.includes(t));

  async function move(id: string, status: string, laneId: string | null) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    const patch: TaskPatch = {};
    if (t.status !== status) patch.status = status;
    const lane = laneId !== null && group !== "none" ? lanes.find((l) => l.id === laneId) : undefined;
    if (lane && !lane.tasks.includes(t)) Object.assign(patch, lanePatch(group, lane.id));
    if (!Object.keys(patch).length) return;
    setMoving((m) => ({ ...m, [id]: { status, lane: lane && !lane.tasks.includes(t) ? lane.id : undefined } }));
    setError(null);
    try {
      await patchTask(id, patch, t.updated);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? `${t.key ?? id} was changed somewhere else; the board now shows the saved version.` : (e as Error).message);
    } finally {
      setMoving((m) => {
        const { [id]: _drop, ...rest } = m;
        return rest;
      });
      onChanged();
    }
  }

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
                      <div
                        key={t.id}
                        className="tk-card"
                        data-ai={t.owner === "ai" ? "true" : undefined}
                        draggable
                        data-selected={selected === t.id ? "true" : undefined}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(DRAG, t.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                      >
                        <div className="tk-card-top">
                          <TaskRef t={t} />
                          <span className="sr-only">{t.owner === "ai" ? (isReadyForAgent(t) ? "an agent can take it" : "AI-covered") : "yours"}</span>
                          <span className="tk-card-prio"><PriorityChip t={t} meta={meta} /></span>
                        </div>
                        <button type="button" className="tk-card-open" onClick={() => onOpen(t.id)}>
                          <span className="tk-card-title">{t.title}</span>
                        </button>
                        <CardFoot t={t} today={today} meta={meta} hideProject={group === "project"} />
                      </div>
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
