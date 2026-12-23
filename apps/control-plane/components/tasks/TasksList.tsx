"use client";

// The Tasks list (frame 0035, phone 0036): which tasks exist, and where each one stands. A row opens the task beside the list.
// ?view=board draws the found tasks as today's board instead. What can be filtered is lib/pages/task-fields.ts.
// Pinned by scripts/tasks-list.selftest.ts and e2e/specs/30-tasks-list.spec.mjs.

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, InlineAlert, Menu, TaskRow, type GroupHeaderProps, type StatusName } from "@dodd/ui";
import { categoryOfTask, isOpen, type TaskCategory } from "@dodd/tasks/derive";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import type { Loading } from "@/components/page/use-page-view";
import { ViewTabs } from "@/components/page/ViewTabs";
import { filterHref, NONE, one, readFilters, writeFilters } from "@/lib/filter-params";
import { isSet, matching, specOf } from "@/lib/pages/list-spec";
import { groupOf, TASK_GROUPS, taskFields, UNREADABLE, type TaskGroup, type TasksView } from "@/lib/pages/task-fields";
import { counted, firstNames } from "@/lib/pages/words";
import type { Task } from "@/lib/tasks-client";
import { useDetailParam } from "@/lib/use-detail-param";
import { dateInZone } from "@/lib/zone-time";
import { BoardView } from "./board/BoardView";
import { QuickAdd } from "./QuickAdd";
import { TaskDetail } from "./TaskDetail";

const SHAPE = { view: one(["list", "board"], "list"), group: one([...TASK_GROUPS, NONE]) };

const fileOf = (t: Task) => `content/${t.path}`;

const KIND: Record<TaskCategory, StatusName> = { open: "todo", active: "running", waiting: "waiting", blocked: "blocked", closed: "done" };

/** What the row says about the state of a task. One that is not started is late once its day has passed; one that waits keeps saying so. */
function statusOf(t: Task, view: TasksView, { now, timeZone }: RowClock): { kind: StatusName; label: string } {
  const is = categoryOfTask(t);
  if (is === "open" && t.due && t.due < dateInZone(now, timeZone)) return { kind: "late", label: "Late" };
  return { kind: t.status === "dropped" ? "skipped" : KIND[is], label: view.statuses.find((s) => s.id === t.status)?.label ?? t.status };
}

/**
 * A group's header: its name, how many of all its tasks are open, and how far it is. What was dropped was never done, so it is not in the
 * progress. `found`: the rows it shows, where the owner chose a status. They are its count then, as they need not be open.
 */
function headOf(view: TasksView, by: TaskGroup, id: string, tasks: Task[], found?: Task[]): Omit<GroupHeaderProps, "children"> {
  if (id === UNREADABLE) return { label: "Can't be read", level: 2, count: (found ?? tasks).length };
  const names = { project: "No project", status: id, priority: "No priority", owner: id === "ai" ? "Agent" : "Me" };
  const known = by === "project" ? view.projects.find((p) => p.value === id && p.group === "project")?.value : by === "status" ? view.statuses.find((s) => s.id === id)?.label : by === "priority" ? view.priorities.find((p) => p.id === id)?.label : undefined;
  const label = known ?? (id === NONE || by === "owner" ? names[by] : id);
  if (by === "status") return { label, level: 2, count: (found ?? tasks).length };
  const kept = tasks.filter((t) => t.status !== "dropped").map(categoryOfTask);
  const is = (category: TaskCategory) => kept.filter((c) => c === category).length;
  return {
    label, mono: by === "project" && Boolean(known), level: 2, count: (found ?? tasks.filter(isOpen)).length,
    progress: { total: kept.length, done: is("closed"), running: is("active"), waiting: is("waiting"), blocked: is("blocked") },
  };
}

/** A file that can't be read answers to no filter, so where one is set it is not among the rows, and it is named here. */
function Unreadable({ view, board, query }: { view: TasksView; board: boolean; query: URLSearchParams }) {
  const { q: _q, sort: _sort, ...filters } = taskFields(view, board);
  const broken = view.rows.filter((t) => t.broken);
  if (!broken.length || matching(filters, readFilters(specOf(filters), query), broken).length) return null;
  const sources = broken.map((t) => ({ name: fileOf(t), reason: `${t.broken}. Its project, owner and status are not known. Repair the file by hand.` }));
  return <InlineAlert tone="partial" text={`${counted(broken.length, "task file")} can't be read: ${firstNames(sources.map((s) => s.name))}`} sources={sources} />;
}

export function TasksList({ view }: { view?: Loading<TasksView> }) {
  const router = useRouter();
  const path = usePathname();
  const query = useSearchParams();
  const task = useDetailParam("task", { shallow: true });
  const [adding, setAdding] = useState(false);
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => { if (adding) line.current?.querySelector("input")?.focus(); }, [adding]);

  const shape = readFilters(SHAPE, query);
  const board = shape.view === "board";
  const usual = board ? NONE : "project";
  // Every status is a column of the board already, so lanes by status would say it twice.
  const group = ((!(board && shape.group === "status") && shape.group) || usual) as TaskGroup | typeof NONE;
  const refresh = () => router.refresh();
  const hrefOf = (id: string) => {
    const q = new URLSearchParams(query);
    q.set("task", id);
    return `${path}?${q.toString().replace(/%2C/g, ",")}`;
  };
  const press = (id: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab or window
    e.preventDefault();
    task.open(id);
  };

  const show = (view: string) => writeFilters(SHAPE, { view, group: "" });
  const viewAt = (view: string) => filterHref(SHAPE, `${path}?${query}`, { view, group: "" });
  const views = <ViewTabs views={[{ id: "list", label: "List", icon: "list", href: viewAt("list") }, { id: "board", label: "Board", icon: "layout-kanban", href: viewAt("board") }]} current={shape.view} onSelect={show} />;
  /** The status filter is not where it begins, so what a group shows need not be its open tasks. */
  const byStatus = (read: TasksView) => {
    const { status } = taskFields(read, board);
    return isSet(status!, readFilters(specOf({ status: status! }), query).status!);
  };
  /** By due date the projects stand by their first task, too: what is overdue is not below a project without a date. The other groups have an order of their own. */
  const byDate = (read: TasksView) => {
    const { sort } = taskFields(read, board);
    return group === "project" && readFilters(specOf({ sort: sort! }), query).sort === "due";
  };
  const choices = [...TASK_GROUPS, NONE].filter((g) => g !== group && !(board && g === "status"));

  return (
    <ListPage<TasksView>
      view={view}
      noun={["task", "tasks"]}
      layout="task"
      fields={(read) => taskFields(read, board)}
      events="/api/roadmaps/events"
      groups={(read) => (group === NONE ? undefined : {
        of: groupOf(read, group),
        order: byDate(read) ? [UNREADABLE] : [UNREADABLE, ...(group === "owner" ? ["me", "ai"] : group === "project" ? read.projects.map((p) => p.value) : (group === "status" ? read.statuses : read.priorities).map((x) => x.id)), NONE],
        head: (id, tasks, found) => headOf(read, group, id, tasks, byStatus(read) ? found : undefined),
        keep: `tasks:${group}`,
      })}
      skeleton={{ rows: 12, group: !board && group !== NONE }}
      start={<Button icon="plus" onClick={() => setAdding(true)}>Create task</Button>}
      record={{ id: task.value, of: (t) => t.id, open: task.open }}
      row={(t, clock, read) => (
        <TaskRow
          key={t.id} {...clock} className={t.due === dateInZone(clock.now, clock.timeZone) ? "dodd-row-dated dodd-row-today" : "dodd-row-dated"} href={hrefOf(t.id)} linkProps={{ onClick: press(t.id) }} selected={t.id === task.value} recordKey={t.key ?? t.id}
          title={t.broken ? fileOf(t) : t.title} fault={t.broken ? "File can't be read" : undefined}
          owner={t.owner} due={isOpen(t) ? t.due : null} priority={t.priority?.toUpperCase()} status={statusOf(t, read, clock)}
        />
      )}
      draw={board ? (tasks, { today, ...read }) => <BoardView tasks={tasks} today={today} meta={read} group={group} selected={task.value} onOpen={task.open} onChanged={refresh} /> : undefined}
      toolbar={{
        view: board ? views : <span data-part="wide">{views}</span>,
        action: <Button variant="primary" icon="plus" aria-expanded={adding} onClick={() => setAdding(!adding)}>Create task</Button>,
        more: (
          <span data-part="middle">
            <Menu
              items={[
                { id: "view", icon: board ? "list" : "layout-kanban", label: board ? "Show as a list" : "Show as a board" },
                ...choices.map((g) => ({ id: g, icon: "folders" as const, label: g === NONE ? "No groups" : `Group by ${g}` })),
                { id: "settings", icon: "settings", label: "Task settings" },
              ]}
              onSelect={(id) => {
                if (id === "settings") router.push("/tasks/settings");
                else if (id === "view") show(board ? "list" : "board");
                else writeFilters(SHAPE, { group: id === usual ? "" : id });
              }}
            />
          </span>
        ),
      }}
      notes={(read) => (
        <>
          <Unreadable view={read} board={board} query={query} />
          {read.problems.map(({ text, ...source }) => <InlineAlert key={text} tone="partial" text={text} sources={[source]} />)}
          {adding ? (
            <div ref={line} data-part="create">
              <QuickAdd projects={read.projects} labels={read.labels} onCreated={(t) => { refresh(); task.open(t.id); }} />
            </div>
          ) : null}
        </>
      )}
      panel={task.value ? (read) => (
        <TaskDetail
          key={task.value} open id={task.value!} initial={read.rows.find((t) => t.id === task.value) ?? null} chips={read.chips[task.value!]}
          projects={read.projects} labels={read.labels} statuses={read.statuses} priorities={read.priorities} onClose={task.close} onChanged={refresh}
        />
      ) : undefined}
    />
  );
}
