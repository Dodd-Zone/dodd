"use client";

// The panel the Filters button opens: scope, project, label, owner, grouping, the List's own scope, Clear.

import { useRouter } from "next/navigation";
import { UNFILED_PARAM } from "@dodd/tasks/selectors";
import { Select } from "@/components/primitives/Select";
import { ProjectDot } from "@/components/tasks/Pickers";
import { TaskSettingsLink } from "@/components/tasks/filters/TaskSettingsLink";
import type { ListScope, TasksFilters } from "@/components/tasks/filters/use-tasks-filters";
import { GROUP_OPTIONS, NO_PROJECT_OPTION, TASK_SCOPES, type GroupBy, type TaskScope } from "@/lib/tasks-view";
import type { TasksPageData } from "@/components/tasks/TasksView";

export function FilterPanel({ data, filters, filtersOpen, clearable }: { data: TasksPageData; filters: TasksFilters; filtersOpen: boolean; clearable: boolean }) {
  const router = useRouter();
  const { filter, group, listScope, setParam, setQDraft, withParams } = filters;
  const scoped = Boolean(filter.scope);
  return (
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
      <span className="tk-more-settings"><TaskSettingsLink /></span>
    </div>
  );
}
