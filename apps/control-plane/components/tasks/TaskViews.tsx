"use client";

// The three task views. Rows and cards open the detail panel; the board also
// changes status by drag (or the status menu in the detail panel, for keyboard
// use). Each move is a PATCH with ifUpdated, so a concurrent edit from a
// Claude session is reported instead of overwritten.
//
// Every view takes the filter bar's grouping: Today and List show a section
// per group, the board a lane per group (dragging a card to another lane moves
// it to that project, priority or owner too). Statuses, their order and their
// meaning (category) come from the task settings.

import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { Task, TaskPatch } from "@/lib/tasks-client";
import { ApiError, patchTask } from "@/lib/tasks-client";
import { categoryOfTask, checklistOf, compareFocus, compareTasks, focusStep, isDueToday, isOpen, isOverdue, isReadyForAgent, isScheduledNow } from "@dodd/tasks/derive";
import { Icon } from "@/components/ui/Icon";
import { DueBadge, PriorityBadge } from "@/components/ui/Badges";
import { ProjectDot } from "@/components/tasks/Pickers";
import { TaskChips } from "@/components/tasks/TaskChips";
import { groupTasks, projectOf, type GroupBy, type TaskGroup, type TaskMeta } from "@/lib/tasks-view";
import { StatusTag as KitTag, type TagTone } from "@/components/ui/StatusTag";
import { RegisterRowLink, type RegisterApi } from "@/components/register/RegisterSplit";
import { dueLabel } from "@/lib/tasks-client";

type Open = (id: string) => void;

interface ViewProps {
  tasks: Task[];
  today: string;
  onOpen: Open;
  selected: string | null;
  meta: TaskMeta;
  group: GroupBy;
  /** The workspace has no tasks at all and no filter is set: the empty state says so instead of blaming the filters. */
  noTasks?: boolean;
}

/** The empty state of a workspace with no tasks (design review N8): one sentence and the one way to add one. The add field
 *  is above the list on a desktop and behind "Add & filter" on a phone (tasks.css): say only the one that is true. */
export function NoTasksYet({ className = "" }: { className?: string }) {
  return (
    <p className={`tk-empty ${className}`}>
      No tasks yet.{" "}
      <span className="tk-wide-only">Add one in the field above.</span>
      <span className="tk-narrow-only">Add one with Add &amp; filter.</span>
    </p>
  );
}

// ---------- shared row ----------

/** The key a person reads: CSA-12 when the task is in a project, else T-0042. */
function TaskRef({ t }: { t: Task }) {
  return <span className="tk-row-id" title={t.key ? `${t.key} (file ${t.id})` : t.id}>{t.key ?? t.id}</span>;
}

export function StatusDot({ t }: { t: Task }) {
  return <span className="tk-status-dot" data-status={t.status} data-cat={categoryOfTask(t)} aria-label={t.status} />;
}

function ProjectChip({ t, meta }: { t: Task; meta: TaskMeta }) {
  const p = projectOf(meta.projects, t.project);
  if (!p) return null;
  return (
    <span className="tk-chip" title={p.registered ? `${p.name} (${t.project})` : `${p.name}: not a project in the task settings`}>
      <ProjectDot color={p.color} />
      <span className="tk-chip-text">{p.name}</span>
    </span>
  );
}

function PriorityChip({ t, meta }: { t: Task; meta: TaskMeta }) {
  if (!t.priority) return null;
  const i = meta.priorities.findIndex((p) => p.id === t.priority);
  const def = meta.priorities[i];
  return <PriorityBadge id={t.priority} rank={i >= 0 ? i : t.priority_rank} tone={def?.tone} label={def?.label} />;
}

const TONE: Record<string, TagTone> = { open: "todo", active: "doing", waiting: "waiting", blocked: "blocked", closed: "done" };

/** A task's status as the kit's tag (R3 StatusTag): glyph and word in its category's tone. */
export function StatusTag({ t, meta }: { t: Task; meta: TaskMeta }) {
  const label = meta.statuses.find((s) => s.id === t.status)?.label ?? t.status;
  const cat = categoryOfTask(t);
  return <KitTag tone={t.status === "dropped" ? "off" : TONE[cat] ?? "todo"}>{label}</KitTag>;
}

/** A register row's facts line (frame 0153): project · priority · who · due, then labels and pack chips. It wraps; it never widens the row. */
function Meta({ t, today, meta, hideProject }: { t: Task; today: string; meta: TaskMeta; hideProject?: boolean }) {
  const p = hideProject ? null : projectOf(meta.projects, t.project);
  const prio = t.priority ? meta.priorities.find((x) => x.id === t.priority) : undefined;
  return (
    <span className="tk-meta">
      {p ? <span className="tk-meta-item" title={p.registered ? `${p.name} (${t.project})` : `${p.name}: not a project in the task settings`}><ProjectDot color={p.color} /><span className="tk-chip-text">{p.name}</span></span> : null}
      {t.priority ? <span className="tk-meta-item" data-tone={prio?.tone && prio.tone !== "none" ? prio.tone : undefined} title={prio?.label ?? `Priority ${t.priority}`}>{t.priority.toUpperCase()}</span> : null}
      <span className="tk-meta-item" data-tone={t.owner === "ai" ? "accent" : undefined} title={t.owner === "ai" ? (isReadyForAgent(t) ? "AI-covered: an agent can take it" : "AI-covered") : "Yours"}>{t.owner === "ai" ? (isReadyForAgent(t) ? "AI · ready" : "AI") : "Me"}</span>
      {categoryOfTask(t) === "waiting" && t.waiting_on ? <span className="tk-meta-item">waiting on {t.waiting_on}</span> : null}
      <DueBadge due={isOpen(t) ? t.due : undefined} today={today} scheduled={isOpen(t) ? t.scheduled : undefined} compact />
      {(t.labels ?? []).slice(0, 3).map((l) => (
        <span key={l} className="tk-chip tk-label">#{l}</span>
      ))}
      <TaskChips chips={meta.chips?.[t.id]} />
    </span>
  );
}

/** A board card's last line (frame 0152): who, checklist progress, due; the project only when the lanes are not projects. */
function CardFoot({ t, today, meta, hideProject }: { t: Task; today: string; meta: TaskMeta; hideProject?: boolean }) {
  const cl = checklistOf(t.body);
  return (
    <div className="tk-card-foot">
      {hideProject ? null : <ProjectChip t={t} meta={meta} />}
      <span className="tk-meta-item" data-tone={t.owner === "ai" ? "accent" : undefined}>{t.owner === "ai" ? "AI" : "Me"}</span>
      {cl.total ? <span className="tk-meta-item" title={`Checklist ${cl.done} of ${cl.total}`}>{cl.done}/{cl.total}</span> : null}
      {categoryOfTask(t) === "waiting" && t.waiting_on ? <span className="tk-meta-item">on {t.waiting_on}</span> : null}
      {(t.labels ?? []).slice(0, 2).map((l) => (
        <span key={l} className="tk-chip tk-label">#{l}</span>
      ))}
      <span className="tk-spacer" />
      <DueBadge due={isOpen(t) ? t.due : undefined} today={today} compact />
    </div>
  );
}

/** A register row (frames 0153, 0117): key and status tag, checklist progress on the right; the title; the facts line.
 *  The same three lines at every width, so nothing runs past the list (B24). */
function Row({ t, today, onOpen, selected, meta, hideProject }: { t: Task; today: string; onOpen: Open; selected: boolean; meta: TaskMeta; hideProject?: boolean }) {
  const cl = checklistOf(t.body);
  return (
    <button type="button" className="tk-row" data-selected={selected ? "true" : undefined} data-status={t.status} data-cat={categoryOfTask(t)} aria-current={selected ? "true" : undefined} onClick={() => onOpen(t.id)}>
      <span className="tk-row-head">
        <TaskRef t={t} />
        <StatusTag t={t} meta={meta} />
      </span>
      {cl.total ? <span className="tk-row-steps" title={`Checklist ${cl.done} of ${cl.total}`}>{cl.done}/{cl.total}</span> : null}
      <span className="tk-row-title">{t.title}</span>
      <Meta t={t} today={today} meta={meta} hideProject={hideProject} />
    </button>
  );
}

function Group({ title, tone, tasks, today, onOpen, selected, meta, hideProject, empty, collapsed = false }: {
  title: string;
  tone?: "danger" | "warn" | "accent";
  tasks: Task[];
  today: string;
  onOpen: Open;
  selected: string | null;
  meta: TaskMeta;
  hideProject?: boolean;
  empty?: string;
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(!collapsed);
  if (!tasks.length && !empty) return null;
  return (
    <section className="tk-group" data-tone={tone}>
      <button type="button" className="tk-group-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{title}</span>
        <span className="tk-count">{tasks.length}</span>
      </button>
      {open ? (
        tasks.length ? (
          <div className="tk-rows">
            {tasks.map((t) => (
              <Row key={t.id} t={t} today={today} onOpen={onOpen} selected={selected === t.id} meta={meta} hideProject={hideProject} />
            ))}
          </div>
        ) : (
          <p className="tk-empty">{empty}</p>
        )
      ) : null}
    </section>
  );
}

/** A group's heading (a project, a status, a priority, an owner) above its tasks. */
function GroupSection({ g, children, count }: { g: TaskGroup; children: React.ReactNode; count: number }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="tk-gsec" style={g.color ? ({ "--tk-lane": g.color } as React.CSSProperties) : undefined}>
      <button type="button" className="tk-gsec-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="chevron" size={14} />
        {g.color ? <ProjectDot color={g.color} /> : null}
        <span className="tk-gsec-title">{g.label}</span>
        {g.hint ? <span className="tk-dim">{g.hint}</span> : null}
        <span className="tk-count">{count}</span>
      </button>
      {open ? <div className="tk-gsec-body">{children}</div> : null}
    </section>
  );
}

// ---------- Today ----------

function TodayBuckets({ tasks, today, onOpen, selected, meta, hideProject }: Omit<ViewProps, "group"> & { hideProject?: boolean }) {
  const g = useMemo(() => {
    // The same order as the Today page (compareFocus): the deadline first, the plan second.
    const open = tasks.filter(isOpen).sort((a, b) => compareFocus(a, b, today));
    const taken = new Set<string>();
    const take = (pred: (t: Task) => boolean) => {
      const out = open.filter((t) => !taken.has(t.id) && pred(t));
      out.forEach((t) => taken.add(t.id));
      return out;
    };
    const cat = categoryOfTask;
    const blocked = take((t) => cat(t) === "blocked");
    const waiting = take((t) => cat(t) === "waiting");
    const overdue = take((t) => isOverdue(t, today));
    const doing = take((t) => cat(t) === "active");
    const soon = take((t) => focusStep(t, today) === 1);
    const scheduled = take((t) => isScheduledNow(t, today));
    const ai = take((t) => isReadyForAgent(t));
    // Next up: what to pick when the above is clear. Not scheduled for later.
    const next = take((t) => cat(t) === "open" && (!t.scheduled || t.scheduled <= today)).slice(0, 10);
    return { overdue, soon, doing, scheduled, blocked, ai, waiting, next };
  }, [tasks, today]);
  const props = { today, onOpen, selected, meta, hideProject };
  return (
    <>
      <Group title="Overdue" tone="warn" tasks={g.overdue} {...props} />
      <Group title="Doing" tasks={g.doing} {...props} />
      <Group title="Due this week" tone="warn" tasks={g.soon} {...props} />
      <Group title="Planned for today" tasks={g.scheduled} {...props} />
      <Group title="Blocked" tone="danger" tasks={g.blocked} {...props} />
      <Group title="Ready for an agent" tasks={g.ai} {...props} />
      <Group title="Up next" tasks={g.next} {...props} />
      <Group title="Waiting on others" tasks={g.waiting} {...props} collapsed />
    </>
  );
}

export function TodayView({ tasks, today, onOpen, selected, meta, group, noTasks }: ViewProps) {
  const open = useMemo(() => tasks.filter(isOpen), [tasks]);
  if (noTasks) return <NoTasksYet className="tk-empty-big" />;
  if (!open.length) {
    // The add field is above the list on a desktop and behind "Add & filter" on a phone (tasks.css): say only the one that is true.
    return (
      <p className="tk-empty tk-empty-big">
        No open tasks here.{" "}
        <span className="tk-wide-only">Add one above, change the filters, or capture a thought in the brain dump and triage it later.</span>
        <span className="tk-narrow-only">Use Add &amp; filter to add one or change the filters, or capture a thought in the brain dump and triage it later.</span>
      </p>
    );
  }
  const clear = !open.some((t) => isOverdue(t, today) || isDueToday(t, today) || categoryOfTask(t) === "active" || isScheduledNow(t, today));
  const props = { today, onOpen, selected, meta };
  return (
    <div className="tk-today">
      {clear ? <p className="tk-clear">Nothing is due today and nothing is in progress.</p> : null}
      {group === "none" ? (
        <TodayBuckets tasks={open} {...props} />
      ) : (
        groupTasks(open, group, meta).map((g) => (
          <GroupSection key={g.id || "-"} g={g} count={g.tasks.length}>
            <TodayBuckets tasks={g.tasks} {...props} hideProject={group === "project"} />
          </GroupSection>
        ))
      )}
    </div>
  );
}

// ---------- Board ----------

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

// ---------- Register (List view, frame 0113) ----------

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
