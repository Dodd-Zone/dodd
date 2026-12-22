"use client";

// Two control rows above the first task (V60-48): the view switch with quick add, then the scope, the search and a
// counted Filters button. Project, label, owner, grouping and the rest are in the panel the button opens.
// On a phone the one "Add & filter" button opens everything under it.

import { QuickAdd } from "@/components/tasks/QuickAdd";
import { FilterPanel } from "@/components/tasks/filters/FilterPanel";
import { FilterRow, QUICK_SCOPES } from "@/components/tasks/filters/FilterRow";
import { TaskSettingsLink } from "@/components/tasks/filters/TaskSettingsLink";
import type { TasksFilters } from "@/components/tasks/filters/use-tasks-filters";
import { Segmented } from "@/components/ui/Segmented";
import type { TasksPageData } from "@/components/tasks/TasksView";

const TABS: { id: TasksPageData["view"]; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "Week" },
  { id: "board", label: "Board" },
  { id: "list", label: "List" },
];

export function TasksControls({ data, filters, unscoped, clearable, shownCount, filtersOpen, setFiltersOpen, refresh, open }: {
  data: TasksPageData;
  filters: TasksFilters;
  unscoped: Record<"open" | "overdue" | "ai", number>;
  clearable: boolean;
  /** The List view's row count. */
  shownCount: number;
  filtersOpen: boolean;
  setFiltersOpen: (update: (open: boolean) => boolean) => void;
  refresh: () => void;
  open: (id: string) => void;
}) {
  const { filter, group, listScope, withParams } = filters;
  // The Filters button counts what is inside the panel; the scope chips and the search box show their own state.
  const inPanel = [filter.project || filter.unfiled, filter.label, filter.owner, filter.scope && !QUICK_SCOPES.some((s) => s.scope === filter.scope), group !== "none", data.view === "list" && listScope !== "open"].filter(Boolean).length;
  const activeFilters = inPanel + [filter.q, filter.scope && QUICK_SCOPES.some((s) => s.scope === filter.scope)].filter(Boolean).length;

  return (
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
        <span className="tk-toolbar-settings"><TaskSettingsLink /></span>
      </div>
      <div className="tk-more" id="tk-more">
        <FilterRow filters={filters} unscoped={unscoped} inPanel={inPanel} filtersOpen={filtersOpen} setFiltersOpen={setFiltersOpen} shownCount={data.view === "list" ? shownCount : null} />
        <FilterPanel data={data} filters={filters} filtersOpen={filtersOpen} clearable={clearable} />
      </div>
    </div>
  );
}
