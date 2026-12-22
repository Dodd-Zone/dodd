"use client";

// The Tasks page shell, on the shared page frame (components/ui/PageFrame.tsx;
// frames 0113, 0114, 0117 and 0131): the heading row with the counts under it, the
// view tabs (Today / Week / Board / List, links that keep the other query), quick
// add, the filter bar (project, label, owner, search, group by: one bar for every
// view, kept in the URL), the chosen view as the register, and for ?task= the
// task in the page frame's Inspector as the page's second column (a sheet below
// 1240px, a full page with Back on a phone). Every
// change is a request to /api/tasks that returns only once the file is
// written; the page then re-reads from disk (router.refresh), so what you see
// is what is saved.

import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import type { ProjectChoice, Task, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";
import { UNFILED_PARAM, projectKeyOfChoices } from "@dodd/tasks/selectors";
import { QuickAdd } from "@/components/tasks/QuickAdd";
import { TodayView } from "@/components/tasks/today/TodayView";
import { BoardView } from "@/components/tasks/board/BoardView";
import { TaskRegister } from "@/components/tasks/list/TaskRegister";
import { NoTasksYet } from "@/components/tasks/marks/NoTasksYet";
import { RegisterSplit } from "@/components/register/RegisterSplit";
import { Segmented } from "@/components/ui/Segmented";
import { compareTasks, isOpen } from "@dodd/tasks/derive";
import { groupTasks } from "@/lib/tasks-view";
import { TaskDetail } from "@/components/tasks/TaskDetail";
import { WeekPlan, weekPlanOf } from "@/components/tasks/WeekPlan";
import { Select } from "@/components/primitives/Select";
import { Icon } from "@/components/ui/Icon";
import { PageHeading, RegisterLayout } from "@/components/ui/PageFrame";
import { SkippedNotes } from "@/components/inbox/SkippedNotes";
import { GROUP_OPTIONS, NO_PROJECT_OPTION, TASK_SCOPES, tasksPageView, type GroupBy, type TaskMeta, type TaskScope } from "@/lib/tasks-view";
import { ProjectDot } from "@/components/tasks/Pickers";
import { useDetailParam } from "@/lib/use-detail-param";
import { RecordTitle } from "@/components/shell/RecordTitle";

export interface TasksPageData {
  view: "today" | "week" | "board" | "list";
  selected: string | null;
  tasks: Task[];
  /** Chips installed packages add, by task id. */
  taskChips: Record<string, DashboardTaskChip[]>;
  projects: ProjectChoice[];
  labels: string[];
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  /** Why content/tasks/settings.yaml was ignored, if it was. */
  settingsError: string | null;
  identityError: string | null;
  inboxCount: number;
  /** Brain-dump notes that could not be read (ids): one warning row names them. */
  inboxSkipped: string[];
  error: string | null;
  /** The workspace's date from the server (workspaceToday): every count here uses it, not the browser's clock. */
  today: string;
}

const TABS: { id: TasksPageData["view"]; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "Week" },
  { id: "board", label: "Board" },
  { id: "list", label: "List" },
];

const GROUPS = new Set<string>(GROUP_OPTIONS.map((g) => g.value));
type ListScope = "open" | "done" | "all";

/** The three scopes the filter bar offers as one joined control (frame 0152), each with its count; the menu beside it has them all. */
const QUICK_SCOPES: { scope: TaskScope; label: string; count: "open" | "overdue" | "ai" }[] = [
  { scope: "open", label: "Open", count: "open" },
  { scope: "overdue", label: "Overdue", count: "overdue" },
  { scope: "ready", label: "Ready", count: "ai" },
];

export function TasksView({ data }: { data: TasksPageData }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const today = data.today;

  // The search box is written to the address as you type (replaceState: no entry, no fetch; the filtering is in the
  // browser), so a view switch, a menu, a row opening a task or a reload all see what is typed, and the box and the
  // list never disagree. Every link below also carries the draft, in case the address is a keystroke behind. The box
  // follows the address when it changes while the box is not focused (Back, Clear filters).
  const qParam = params.get("q") ?? "";
  const [qDraft, setQDraft] = useState(qParam);
  const qInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== qInput.current) setQDraft(qParam);
  }, [qParam]);
  const draft = qDraft.trim();

  const withParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries({ q: draft, ...patch })) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      return qs ? `${pathname}?${qs}` : pathname;
    },
    [params, pathname, draft],
  );

  // ?task= opens the inspector: Back closes it, and closing does not leave an entry that reopens it.
  const detail = useDetailParam("task");
  const open = detail.open;
  const refresh = useCallback(() => router.refresh(), [router]);
  const setParam = useCallback((k: string, v: string) => router.replace(withParams({ [k]: v }), { scroll: false }), [router, withParams]);

  const filter = {
    project: params.get("project") ?? "",
    unfiled: params.get(UNFILED_PARAM) === "1",
    label: params.get("label") ?? "",
    owner: params.get("owner") ?? "",
    q: params.get("q") ?? "",
    scope: TASK_SCOPES.find((option) => option.value === params.get("scope"))?.value ?? "",
  };
  const groupParam = params.get("group") ?? "";
  // The board's columns are the statuses, so it does not group by status.
  const group: GroupBy = GROUPS.has(groupParam) && !(data.view === "board" && groupParam === "status") ? (groupParam as GroupBy) : "none";
  const meta: TaskMeta = useMemo(() => ({ statuses: data.statuses, priorities: data.priorities, projects: data.projects, chips: data.taskChips }), [data.statuses, data.priorities, data.projects, data.taskChips]);

  // Tasks still filed under an alias a project absorbed count and list under that project (projectChoices labels).
  const projectKeyOf = useMemo(() => projectKeyOfChoices(data.projects), [data.projects]);
  const page = useMemo(() => tasksPageView(data, filter, projectKeyOf), [data.tasks, data.today, filter.project, filter.unfiled, filter.label, filter.owner, filter.q, filter.scope, projectKeyOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = page.shown;
  // The scope control counts what the other filters let through, whatever scope is chosen.
  const unscoped = useMemo(() => (filter.scope ? tasksPageView(data, { ...filter, scope: "" }, projectKeyOf) : page), [page, filter.scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = Boolean(filter.project || filter.unfiled || filter.label || filter.owner || filter.q || filter.scope);
  const scopeHref = (scope: TaskScope) => withParams({ view: "list", scope, task: null });
  const overdueScope = filter.scope === "ready" || filter.scope === "overdue-ready" ? "overdue-ready" : "overdue";
  const readyScope = filter.scope === "overdue" || filter.scope === "overdue-ready" ? "overdue-ready" : "ready";

  // The overdue and ready counts open the scopes that combine with the current one; under any other scope no single scope matches them, so they are left out.
  const combinable = !filter.scope || ["open", "overdue", "ready", "overdue-ready"].includes(filter.scope);
  const counts = page;

  const selected = data.selected ? data.tasks.find((t) => t.id === data.selected) ?? null : null;
  // The weekly plan is the same plan Today summarises, over the tasks the filters let through.
  const week = useMemo(() => (data.view === "week" ? weekPlanOf(shown, today, data.projects, data.priorities) : null), [data.view, shown, today, data.projects, data.priorities]);
  const noTasks = !filtered && data.tasks.length === 0;
  const viewProps = { tasks: shown, today, onOpen: open, selected: data.selected, meta, group, noTasks };

  // The List view's own scope (open, finished, all), unless a work scope from the filter bar already decides.
  // It is ?show= in the address, so a reload or a shared link keeps the list the task was chosen from.
  const showParam = params.get("show");
  const listScope: ListScope = showParam === "done" || showParam === "all" ? showParam : "open";
  const scoped = Boolean(filter.scope);
  // Clear filters resets the List's Finished or All too, so the Filters count and the button agree.
  const clearable = filtered || (data.view === "list" && !scoped && listScope !== "open");
  const listRows = useMemo(
    () => (data.view === "list" ? shown.filter((t) => scoped || (listScope === "open" ? isOpen(t) : listScope === "done" ? !isOpen(t) : true)).sort(compareTasks) : []),
    [data.view, shown, scoped, listScope],
  );
  const listGroups = useMemo(() => (data.view === "list" && group !== "none" ? groupTasks(listRows, group, meta) : null), [data.view, group, listRows, meta]);
  // The register's row order is the order on screen: by group when grouped.
  const listIds = useMemo(() => (listGroups ? listGroups.flatMap((g) => g.tasks) : listRows).map((t) => t.id), [listGroups, listRows]);

  // On a phone the controls are one row (DESIGN.md: at most one control row before the first record):
  // the views and an "Add & filter" button; quick add, the filters and Task settings open under it.
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The Filters button counts what is inside the panel; the scope chips and the search box show their own state.
  const inPanel = [filter.project || filter.unfiled, filter.label, filter.owner, filter.scope && !QUICK_SCOPES.some((s) => s.scope === filter.scope), group !== "none", data.view === "list" && listScope !== "open"].filter(Boolean).length;
  const activeFilters = inPanel + [filter.q, filter.scope && QUICK_SCOPES.some((s) => s.scope === filter.scope)].filter(Boolean).length;

  const heading = (
    <>
    <RecordTitle />
    <PageHeading
      title="Tasks"
      sub={
        <>
          <Link className="tk-link" href={scopeHref(filter.scope || "open")}>{counts.open} open</Link>
          {filtered ? ` of ${page.allOpen}` : ""}
          {combinable && counts.overdue ? <> · <Link className="tk-link tk-late" href={scopeHref(overdueScope)}>{counts.overdue} overdue{overdueScope === "overdue" ? ", including waiting or blocked" : ""}</Link></> : null}
          {combinable && counts.ai ? <> · <Link className="tk-link" href={scopeHref(readyScope)}>{counts.ai} ready for an agent</Link></> : null}
          {data.inboxCount ? <> · <Link href="/library?view=inbox" className="tk-link">{data.inboxCount} in the brain dump</Link></> : null}
        </>
      }
    />
    </>
  );

  const settingsLink = (
    <Link href="/tasks/settings" className="tk-settings-link" title="Projects, statuses, priorities and the trash">
      <Icon name="tool" size={14} />
      <span className="tk-settings-text">Task settings</span>
    </Link>
  );

  // Two control rows above the first task (V60-48): the view switch with quick add, then the scope, the search and a
  // counted Filters button. Project, label, owner, grouping and the rest are in the panel the button opens.
  // On a phone the one "Add & filter" button opens everything under it.
  const controls: ReactNode = (
    <div className="tk-controls" data-open={filtersOpen ? "" : undefined}>
      {/* Frames 0152 and 0113: the view switch (R3's segmented control), quick add, Task settings at the end. */}
      <div className="tk-toolbar">
        <Segmented label="Task views" value={data.view} options={TABS.map((t) => ({ id: t.id, label: t.label, href: withParams({ view: t.id === "today" ? null : t.id }) }))} />
        <button type="button" className="abtn tk-filters-toggle" aria-expanded={filtersOpen} aria-controls="tk-more" onClick={() => setFiltersOpen((o) => !o)}>
          Add &amp; filter{activeFilters ? <span className="tk-filters-n" aria-label={`${activeFilters} filters on`}>{activeFilters}</span> : null}
        </button>
        <div className="tk-quick-slot">
          <QuickAdd projects={data.projects} labels={data.labels} onCreated={(t) => { refresh(); open(t.id); }} />
        </div>
        <span className="tk-toolbar-settings">{settingsLink}</span>
      </div>
      <div className="tk-more" id="tk-more">
        <div className="tk-filters" role="search" aria-label="Filter tasks">
          <Segmented
            label="Task scope"
            value={filter.scope}
            options={QUICK_SCOPES.map((s) => ({ id: s.scope, label: s.label, count: unscoped[s.count], href: withParams({ scope: filter.scope === s.scope ? null : s.scope, task: null }) }))}
          />
          <input
            type="search"
            ref={qInput}
            value={qDraft}
            onChange={(e) => {
              setQDraft(e.target.value);
              window.history.replaceState(null, "", withParams({ q: e.target.value.trim() }));
            }}
            placeholder="Search keys, titles and notes"
            aria-label="Search tasks"
          />
          <button type="button" className="abtn tk-filters-button" aria-expanded={filtersOpen} aria-controls="tk-filter-panel" onClick={() => setFiltersOpen((o) => !o)}>
            Filters{inPanel ? <span className="tk-filters-n" aria-label={`${inPanel} filters on`}>{inPanel}</span> : null}
          </button>
          {data.view === "list" ? <span className="tk-dim tk-shown">{listRows.length} shown</span> : null}
        </div>
        <div className="tk-filter-panel" id="tk-filter-panel" role="group" aria-label="More filters" hidden={!filtersOpen}>
          <Select<TaskScope> aria-label="Task scope" value={filter.scope} options={TASK_SCOPES} onChange={(v) => setParam("scope", v)} />
          <Select
            aria-label="Project"
            value={filter.unfiled ? NO_PROJECT_OPTION : filter.project}
            options={[
              { value: "", label: "All projects" },
              ...data.projects.map((p) => ({ value: p.value, text: p.name, label: <><ProjectDot color={p.color} />{p.name}</>, hint: p.group === "project" ? p.value : undefined })),
              { value: NO_PROJECT_OPTION, label: "No project" },
            ]}
            onChange={(v) => router.replace(withParams(v === NO_PROJECT_OPTION ? { project: null, [UNFILED_PARAM]: "1" } : { project: v, [UNFILED_PARAM]: null }), { scroll: false })}
          />
          <Select
            aria-label="Label"
            value={filter.label}
            options={[{ value: "", label: "All labels" }, ...data.labels.map((l) => ({ value: l, label: `#${l}` }))]}
            onChange={(v) => setParam("label", v)}
          />
          <Select
            aria-label="Owner"
            value={filter.owner}
            options={[
              { value: "", label: "Me and AI" },
              { value: "me", label: "Me" },
              { value: "ai", label: "AI-covered" },
            ]}
            onChange={(v) => setParam("owner", v)}
          />
          <Select<GroupBy>
            aria-label="Group by"
            value={group}
            options={GROUP_OPTIONS.filter((g) => !(data.view === "board" && g.value === "status"))}
            onChange={(v) => setParam("group", v === "none" ? "" : v)}
          />
          {data.view === "list" && !scoped ? (
            <Select<ListScope>
              aria-label="Which tasks"
              value={listScope}
              options={[
                { value: "open", label: "Open" },
                { value: "done", label: "Finished" },
                { value: "all", label: "All" },
              ]}
              onChange={(v) => setParam("show", v === "open" ? "" : v)}
            />
          ) : null}
          {clearable ? (
            <button type="button" className="abtn" onClick={() => { setQDraft(""); router.replace(withParams({ project: null, [UNFILED_PARAM]: null, label: null, owner: null, q: null, scope: null, show: null }), { scroll: false }); }}>
              Clear filters
            </button>
          ) : null}
          <span className="tk-more-settings">{settingsLink}</span>
        </div>
      </div>
    </div>
  );

  const notices = (
    <>
      <SkippedNotes skipped={data.inboxSkipped} />
      {data.identityError ? (
        <div className="tk-error" role="alert">
          <Icon name="warning" size={14} />
          {data.identityError}
        </div>
      ) : null}
      {data.settingsError && data.settingsError !== data.identityError ? (
        <div className="tk-error" role="alert">
          <Icon name="warning" size={14} />
          content/tasks/settings.yaml is ignored (the built-in statuses and priorities are used): {data.settingsError}
        </div>
      ) : null}
    </>
  );

  // The List view is the 0113 register in R4's split: the first row is selected beside the list on a desktop,
  // a chosen task opens as a sheet at 761-1240px and as a page with Back on a phone (?task= in the address).
  if (data.view === "list" && !data.error) {
    const byId = new Map(data.tasks.map((t) => [t.id, t]));
    return (
      <div className="tk-page tk-page--register">
        {heading}
        <RegisterSplit
          label="Tasks, list view"
          param="task"
          ids={listIds}
          backLabel="Tasks"
          keepUnlisted
          shallow
          toolbar={<>{controls}{notices}</>}
          empty={noTasks ? <NoTasksYet className="tk-reg-empty" /> : <p className="tk-empty tk-reg-empty">{clearable ? "No tasks match these filters." : "No open tasks."}</p>}
          list={(reg) => <TaskRegister rows={listRows} groups={listGroups} today={today} meta={meta} reg={reg} hideProject={group === "project"} />}
          inspector={(id, reg) => (
            <TaskDetail
              key={id}
              id={id}
              initial={byId.get(id) ?? null}
              projects={data.projects}
              chips={data.taskChips[id]}
              labels={data.labels}
              statuses={data.statuses}
              priorities={data.priorities}
              onClose={reg.close}
              onChanged={refresh}
              open
            />
          )}
        />
      </div>
    );
  }

  return (
    <div className="tk-page" data-inspector={data.selected ? "open" : undefined}>
      <div className="tk-main">
        {heading}
        {controls}
        {notices}

        {data.error ? (
          <div className="s-error">
            <span>Tasks could not be read</span>
            <code>{data.error}</code>
          </div>
        ) : (
          <RegisterLayout
            label={`Tasks, ${data.view} view`}
            list={
              week ? (
                <WeekPlan plan={week} statuses={data.statuses} selected={data.selected} onOpen={open} listHref={withParams({ view: "list", scope: "open", task: null })} />
              ) : data.view === "board" ? (
                <BoardView {...viewProps} onChanged={refresh} />
              ) : (
                <TodayView {...viewProps} />
              )
            }
          />
        )}
      </div>

      {data.selected ? (
        <TaskDetail
          key={data.selected}
          id={data.selected}
          initial={selected}
          projects={data.projects}
          chips={data.taskChips[data.selected]}
          labels={data.labels}
          statuses={data.statuses}
          priorities={data.priorities}
          onClose={detail.close}
          onChanged={refresh}
          open
        />
      ) : null}
    </div>
  );
}
