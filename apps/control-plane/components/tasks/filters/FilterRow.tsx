"use client";

// The filter bar's visible row: the three quick scopes, the search box and the Filters button.

import { Segmented } from "@/components/ui/Segmented";
import type { TasksFilters } from "@/components/tasks/filters/use-tasks-filters";
import type { TaskScope } from "@/lib/tasks-view";

/** The three scopes the filter bar offers as one joined control (frame 0152), each with its count; the menu beside it has them all. */
export const QUICK_SCOPES: { scope: TaskScope; label: string; count: "open" | "overdue" | "ai" }[] = [
  { scope: "open", label: "Open", count: "open" },
  { scope: "overdue", label: "Overdue", count: "overdue" },
  { scope: "ready", label: "Ready", count: "ai" },
];

export function FilterRow({ filters, unscoped, inPanel, filtersOpen, setFiltersOpen, shownCount }: {
  filters: TasksFilters;
  unscoped: Record<"open" | "overdue" | "ai", number>;
  inPanel: number;
  filtersOpen: boolean;
  setFiltersOpen: (update: (open: boolean) => boolean) => void;
  /** The List view's row count; null in the other views. */
  shownCount: number | null;
}) {
  const { filter, qInput, qDraft, setQDraft, withParams } = filters;
  return (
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
      {shownCount !== null ? <span className="tk-dim tk-shown">{shownCount} shown</span> : null}
    </div>
  );
}
