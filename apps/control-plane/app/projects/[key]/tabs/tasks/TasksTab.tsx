"use client";

// The project's tasks, as the address filters them (`due`, `status`, `closed`), until the whole Tasks list can stand here. A row opens the task there.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { EmptyState, RowList, TaskRow, TextLink } from "@dodd/ui";
import { isOpen } from "@dodd/tasks/derive";
import { useProjectPage } from "@/components/projects/project-context";
import { readFilters } from "@/lib/filter-params";
import { isSet, matching, specOf, wordsOf } from "@/lib/pages/list-spec";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import { stateOf, taskFields, type TasksView } from "@/lib/pages/task-fields";
import { counted } from "@/lib/pages/words";
import { dateInZone } from "@/lib/zone-time";

const MOST = 50;

export function TasksTab({ project, view }: { project: TabProject; view: PageView<TasksView> }) {
  const { clock } = useProjectPage();
  const query = useSearchParams();
  const { project: _fixed, ...fields } = taskFields(view);
  const values = readFilters(specOf(fields), query);
  const found = matching(fields, values, view.rows), shown = found.slice(0, MOST);
  // The one that a link names stands there also when the filters, or the length of the list, leave it out.
  const named = view.rows.find((t) => t.id === query.get("task") && !shown.includes(t));
  const set = Object.entries(fields).filter(([name, f]) => f.kind !== "sort" && isSet(f, values[name]!)).map(([name, f]) => `${f.label}: ${wordsOf(f.options, values[name]!)}`);
  const there = new URLSearchParams(query);
  there.delete("tab");
  there.set("project", project.key);
  const hrefOf = (task?: string) => {
    const to = new URLSearchParams(there);
    if (task) to.set("task", task);
    return `/tasks?${to}`;
  };
  const row = (t: TasksView["rows"][number]) => (
    <TaskRow
      key={t.id} {...clock} as={Link} href={hrefOf(t.id)} recordKey={t.key ?? t.id} title={t.title} selected={t.id === query.get("task")}
      owner={t.owner} due={isOpen(t) ? t.due : null} priority={t.priority?.toUpperCase()} status={stateOf(t, view.statuses, dateInZone(clock.now, clock.timeZone))}
    />
  );
  return (
    <>
      {named ? <RowList label="The task you opened" layout="task">{row(named)}</RowList> : null}
      <p className="dodd-page-links">
        <span>{counted(found.length, "task")}{set.length ? ` · ${set.join(" · ")}` : ""}{found.length > MOST ? ` · the first ${MOST} are here` : ""}</span>
        <TextLink as={Link} href={hrefOf()} label="Open in Tasks" />
      </p>
      {found.length ? (
        <RowList label="Tasks" layout="task">
          {shown.map(row)}
        </RowList>
      ) : <EmptyState text="No tasks match these filters" />}
    </>
  );
}
