"use client";

// The Tasks page's Today view: the open tasks in buckets, per group when the filter bar groups them.

import { useMemo } from "react";
import type { Task } from "@/lib/tasks-client";
import { categoryOfTask, compareFocus, focusStep, isDueToday, isOpen, isOverdue, isReadyForAgent, isScheduledNow } from "@dodd/tasks/derive";
import { NoTasksYet } from "@/components/tasks/marks/NoTasksYet";
import { Group, GroupSection } from "@/components/tasks/today/TodayRows";
import type { ViewProps } from "@/components/tasks/view-props";
import { groupTasks } from "@/lib/tasks-view";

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
