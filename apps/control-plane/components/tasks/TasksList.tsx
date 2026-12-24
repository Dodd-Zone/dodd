"use client";

// The Tasks list (frame 0035, phone 0036): which tasks exist, and where each one stands. A row opens the task beside the list.
// ?view=board draws the found tasks as a board instead. What can be filtered is lib/pages/task-fields.ts.
// TaskRows is the same list for one project, on the project's own page: no Project filter and no groups by project.
// Pinned by scripts/tasks-list.selftest.ts and e2e/specs/30-tasks-list.spec.mjs.

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, InlineAlert, Menu, ROW_LAYOUTS, TaskRow, type GroupHeaderProps } from "@dodd/ui";
import { categoryOfTask, isOpen, type TaskCategory } from "@dodd/tasks/derive";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { ListPage } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import { useOpenedEarly } from "@/components/page/use-opened-early";
import type { Loading } from "@/components/page/use-page-view";
import { ViewTabs } from "@/components/page/ViewTabs";
import { filterHref, NONE, one, pushFilters, readFilters, writeFilters } from "@/lib/filter-params";
import { matching, specOf } from "@/lib/pages/list-spec";
import { DUE_GROUPS, groupOf, groupsByDate, priorityWords, stateOf, TASK_GROUPS, taskFields, UNREADABLE, type TaskGroup, type TasksView } from "@/lib/pages/task-fields";
import { counted, firstNames, inWords, isRefused } from "@/lib/pages/words";
import type { Task } from "@/lib/tasks-client";
import { dateInZone } from "@/lib/zone-time";
import { TaskBoard } from "./board/TaskBoard";
import { CreateTask } from "./create/CreateTask";
import { TASK } from "./task/TaskPanel";

const SHAPE = { view: one(["list", "board"], "list"), group: one([...TASK_GROUPS, NONE]) };

/** The titles of all groups stand under each other, also beside a long key: 12px of the mono font are 7.2px wide. */
const columnsFor = (rows: readonly Task[]) => ({ ...ROW_LAYOUTS.task, key: Math.min(160, Math.max(96, ...rows.map((t) => Math.ceil((t.key ?? t.id).length * 7.2)))) });

const fileOf = (t: Task) => `content/${t.path}`;

/**
 * A group's header: its name, how many of its tasks are found, and how far all of it is. What was dropped was never done, so it is not in the
 * progress.
 */
function headOf(view: TasksView, by: TaskGroup, id: string, tasks: Task[], found: Task[]): Omit<GroupHeaderProps, "children"> {
  if (id === UNREADABLE) return { label: "Can't be read", level: 2, count: found.length };
  if (by === "due") return { label: DUE_GROUPS[id] ?? id, level: 2, count: found.length };
  const names = { project: "No project", status: id, priority: "No priority", owner: id === "ai" ? "Agent" : "Me" };
  const known = by === "project" ? view.projects.find((p) => p.value === id && p.group === "project")?.value : by === "status" ? view.statuses.find((s) => s.id === id)?.label : by === "priority" ? view.priorities.filter((p) => p.id === id).map(priorityWords)[0] : undefined;
  const label = known ?? (id === NONE || by === "owner" ? names[by] : id);
  if (by === "status") return { label, level: 2, count: found.length };
  const kept = tasks.filter((t) => t.status !== "dropped").map(categoryOfTask);
  const is = (category: TaskCategory) => kept.filter((c) => c === category).length;
  return {
    label, mono: by === "project" && Boolean(known), level: 2, count: found.length,
    progress: { total: kept.length, done: is("closed"), running: is("active"), waiting: is("waiting"), blocked: is("blocked") },
  };
}

/** A file that can't be read answers to no filter, so where one is set it is not among the rows, and it is named here. */
function Unreadable({ view, board, query }: { view: TasksView; board: boolean; query: URLSearchParams }) {
  const { q: _q, sort: _sort, ...filters } = taskFields(view, board);
  const broken = view.rows.filter((t) => t.broken);
  // Whether it answers to them or not, it has no column on the board.
  if (!broken.length || !board && matching(filters, readFilters(specOf(filters), query), broken).length) return null;
  const sources = broken.map((t) => ({ name: fileOf(t), reason: `${inWords(t.broken!)}. Its project, owner and status are not known. ${isRefused(t.broken) ? "Check the file" : "Repair the file by hand"}.` }));
  return <InlineAlert tone="partial" text={`${counted(broken.length, "task file")} can't be read: ${firstNames(sources.map((s) => s.name))}`} sources={sources} />;
}

export const TasksList = ({ view }: { view?: Loading<TasksView> }) => <TaskRows view={view} task={useRecordPanel(TASK)} />;

/** `task`: what opens beside the list. `project`: its key, where the list is that of one project. `above`: a line between the toolbar and the rows. */
export function TaskRows({ view, task, project, above }: { view?: Loading<TasksView>; task: ReturnType<typeof useRecordPanel<object, Task>>; project?: string; above?: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const query = useSearchParams();
  const [adding, setAdding] = useOpenedEarly<true>("create-task", !view);
  // An address that asks for the dialog, such as the command of the palette, opens it once.
  const asked = query.has("create");
  useEffect(() => {
    if (!asked) return;
    setAdding(true);
    const at = new URL(window.location.href);
    at.searchParams.delete("create");
    window.history.replaceState(null, "", at);
  }, [asked, setAdding]);

  const shape = readFilters(SHAPE, query);
  const board = shape.view === "board";
  // Sorted by due date the groups are the dates: by project, what is overdue in the second one would stand below all that the first has.
  const byDate = readFilters(specOf(taskFields(undefined, board)), query).sort === "due";
  const ways = [...TASK_GROUPS, NONE].filter((g) => !project || g !== "project"), usual = project ? NONE : byDate ? "due" : "project";
  // The columns of the board are its groups.
  const group = (board || !ways.includes(shape.group) ? (board ? NONE : usual) : shape.group) as TaskGroup | typeof NONE;
  const refresh = () => void refreshWhenBack(router);

  // Back returns to the view before.
  const show = (view: string) => pushFilters(SHAPE, { view, group: "" });
  const viewAt = (view: string) => filterHref(SHAPE, `${path}?${query}`, { view, group: "" });
  const views = <ViewTabs views={[{ id: "list", label: "List", icon: "list", href: viewAt("list") }, { id: "board", label: "Board", icon: "layout-kanban", href: viewAt("board") }]} current={shape.view} onSelect={show} />;
  /** The projects as in the settings, then labels that are no project there. Chosen together with the order by due date they stand by their first task: what is overdue is not below a project without a date. */
  const projectsOf = (read: TasksView) => {
    const fields = taskFields(read, board);
    const values = readFilters(specOf(fields), query);
    const found = matching(fields, values, read.rows).filter((t) => !t.broken);
    const of = groupOf(read, "project");
    const known = read.projects.map((p) => p.value);
    const order = [...new Set([...known, ...found.map(of).filter((id) => id !== NONE), NONE])];
    return values.sort === "due" ? groupsByDate(order, found, of) : order;
  };
  const choices = board ? [] : ways.filter((g) => g !== group);

  return (
    <ListPage<TasksView>
      view={view}
      noun={["task", "tasks"]}
      layout={(_, found) => columnsFor(found)}
      fields={(read) => taskFields(read, board)}
      fixed={project ? { project } : undefined}
      events={project ? "/api/projects/events" : "/api/roadmaps/events"}
      ready={() => above}
      groups={(read) => (group === NONE ? undefined : {
        of: groupOf(read, group),
        order: [UNREADABLE, ...(group === "project" ? projectsOf(read) : group === "owner" ? ["me", "ai"] : group === "due" ? Object.keys(DUE_GROUPS) : (group === "status" ? read.statuses : read.priorities).map((x) => x.id)), NONE],
        head: (id, tasks, found) => headOf(read, group, id, tasks, found),
        keep: `tasks:${group}`,
      })}
      skeleton={{ rows: 12, group: !board && group !== NONE }}
      start={<Button icon="plus" onClick={() => setAdding(true)}>Create task</Button>}
      record={task.record}
      row={(t, clock, read) => (
        <TaskRow
          key={t.id} {...clock} className={t.due === dateInZone(clock.now, clock.timeZone) ? "dodd-row-dated dodd-row-today" : "dodd-row-dated"} {...task.link(t.id)} recordKey={t.key ?? t.id}
          title={t.broken ? fileOf(t) : t.title} fault={t.broken ? "File can't be read" : undefined}
          owner={t.owner} due={isOpen(t) ? t.due : null} priority={t.priority?.toUpperCase()} status={stateOf(t, read.statuses, dateInZone(clock.now, clock.timeZone))}
        />
      )}
      draw={board ? (tasks, read, clock) => <TaskBoard tasks={tasks} view={read} clock={clock} link={task.link} reread={refresh} /> : undefined}
      toolbar={{
        view: board ? views : <span data-part="wide">{views}</span>,
        action: <Button variant="primary" icon="plus" aria-haspopup="dialog" onClick={() => setAdding(true)}>Create task</Button>,
        more: (
          <span data-part="middle">
            <Menu
              items={[
                { id: "view", icon: board ? "list" : "layout-kanban", label: board ? "Show as a list" : "Show as a board" },
                ...choices.map((g) => ({ id: g, icon: "folders" as const, label: g === NONE ? "No groups" : `Group by ${g === "due" ? "due date" : g}` })),
                { id: "settings", icon: "settings", label: "Task settings" },
              ]}
              onSelect={(id) => {
                if (id === "settings") router.push("/tasks/settings");
                else if (id === "view") show(board ? "list" : "board");
                // By project is kept as chosen: another order, by due date, has other groups of its own.
                else writeFilters(SHAPE, { group: id === usual && id !== "project" ? "" : id });
              }}
            />
          </span>
        ),
      }}
      notes={(read) => (
        <>
          <Unreadable view={read} board={board} query={query} />
          {read.problems.map(({ text, ...source }) => <InlineAlert key={text} tone="partial" text={text} sources={[source]} />)}
          <CreateTask open={Boolean(adding)} view={read} project={project ?? query.get("project")} onClose={() => setAdding(null)} onCreated={(t) => { setAdding(null); refresh(); task.go(t.id); }} />
        </>
      )}
      panel={task.panel}
    />
  );
}
