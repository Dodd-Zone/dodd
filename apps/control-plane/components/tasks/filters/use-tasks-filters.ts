"use client";

// The filter bar's state, all of it in the address: the filters, the grouping, the List's own scope and
// the search box's draft.

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { UNFILED_PARAM } from "@dodd/tasks/selectors";
import { GROUP_OPTIONS, TASK_SCOPES, type GroupBy } from "@/lib/tasks-view";
import type { TasksPageData } from "@/components/tasks/TasksView";

const GROUPS = new Set<string>(GROUP_OPTIONS.map((g) => g.value));
export type ListScope = "open" | "done" | "all";

export function useTasksFilters(view: TasksPageData["view"]) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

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
  const group: GroupBy = GROUPS.has(groupParam) && !(view === "board" && groupParam === "status") ? (groupParam as GroupBy) : "none";

  // The List view's own scope (open, finished, all), unless a work scope from the filter bar already decides.
  // It is ?show= in the address, so a reload or a shared link keeps the list the task was chosen from.
  const showParam = params.get("show");
  const listScope: ListScope = showParam === "done" || showParam === "all" ? showParam : "open";

  return { qDraft, setQDraft, qInput, withParams, setParam, filter, group, listScope };
}

export type TasksFilters = ReturnType<typeof useTasksFilters>;
