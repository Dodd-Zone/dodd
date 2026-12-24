"use client";

// One schedule that another tool keeps, in the panel beside the list. It only shows: what it runs, when, the next run and where it is edited.
// Pinned by scripts/jobs-outside.selftest.ts and e2e/specs/33-jobs-outside.spec.mjs.

import { PanelSection, Tag } from "@dodd/ui";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { outsideWhen, TOOL_NAMES, type OutsideRow } from "@/lib/outside-rows";
import type { RecordView } from "@/lib/pages/record-view";
import { OutsideNext, outsideStatus } from "./OutsideGroup";

export const outsideHeader = (job: OutsideRow) => ({ title: job.name, status: outsideStatus(job), facts: [<Tag key="tool" kind="runner" label={TOOL_NAMES[job.tool]} />] });

export function OutsidePanel({ job, ...at }: { job: RecordView<OutsideRow>; level: 2 | 3 }) {
  const clock = { now: Date.parse(job.asOf), timeZone: useWorkspaceZone() ?? "UTC" };
  return (
    <>
      <PanelSection title="What it runs" {...at}>
        {job.firstLine ? <p className="dodd-job-about">{job.firstLine}</p> : null}
        <p className="dodd-none">{job.firstLine ? "The first line of its prompt." : "Its prompt is empty or can't be read."}</p>
      </PanelSection>
      <PanelSection title="Schedule" {...at}>
        <p className="dodd-job-line">{outsideWhen(job, clock)}</p>
        {job.on ? <p className="dodd-none">Next run: <OutsideNext job={job} clock={clock} exact /></p> : null}
      </PanelSection>
      <PanelSection title="Where to change it" {...at}>
        <p className="dodd-job-line">{job.editIn}</p>
        <p className="dodd-none">{TOOL_NAMES[job.tool]} keeps this schedule and runs it. Dodd only shows it.</p>
      </PanelSection>
    </>
  );
}
