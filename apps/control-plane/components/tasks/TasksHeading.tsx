"use client";

// The heading row: the title and the counts under it, each a link to the list it counts.

import Link from "next/link";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import type { TasksFilters } from "@/components/tasks/filters/use-tasks-filters";
import type { useFilteredTasks } from "@/components/tasks/filters/use-filtered-tasks";
import type { TaskScope } from "@/lib/tasks-view";
import type { TasksPageData } from "@/components/tasks/TasksView";

export function TasksHeading({ data, filters, page, filtered }: { data: TasksPageData; filters: TasksFilters; page: ReturnType<typeof useFilteredTasks>["page"]; filtered: boolean }) {
  const { filter, withParams } = filters;
  const scopeHref = (scope: TaskScope) => withParams({ view: "list", scope, task: null });
  const overdueScope = filter.scope === "ready" || filter.scope === "overdue-ready" ? "overdue-ready" : "overdue";
  const readyScope = filter.scope === "overdue" || filter.scope === "overdue-ready" ? "overdue-ready" : "ready";

  // The overdue and ready counts open the scopes that combine with the current one; under any other scope no single scope matches them, so they are left out.
  const combinable = !filter.scope || ["open", "overdue", "ready", "overdue-ready"].includes(filter.scope);
  const counts = page;

  return (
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
}
