"use client";

import { useState } from "react";
import { JobDetail } from "@/components/pulse/JobDetail";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { useSplitMode } from "@/components/register/RegisterSplit";
import type { JobsView, ListedJob } from "@/lib/pages/jobs";
import type { TypedJob, TypeJob } from "./use-typed-jobs";

interface JobPanelProps {
  id: string;
  /** The run that the address names. */
  run: string | null;
  /** What the list has under this name now. */
  job?: ListedJob;
  view: JobsView;
  typed?: TypedJob;
  onType: TypeJob;
  onClose: () => void;
  onChanged: () => void;
}

/** The open job beside the list: today's panel. What was read last stays while the state can't be read, and while something typed is not saved. */
export function JobPanel({ id, run, job, view, typed, onType, onClose, onChanged }: JobPanelProps) {
  const [last, setLast] = useState(job?.state ? job : typed?.job);
  if (job?.state && job !== last) setLast(job);
  const panel = { mode: useSplitMode(), onClose, backLabel: "Jobs" };
  const written = typed?.note !== undefined || typed?.schedule !== undefined;
  const unread = job && !job.state && last ? { ...last, invalid: job.invalid } : undefined;
  const shown = unread ?? job ?? (written ? last : undefined);
  const away = unread ? "unread" : job ? undefined : "gone";
  if (shown) return <JobDetail job={shown} run={run} away={away} panel={panel} typed={typed} onType={onType} onChanged={onChanged} schedulerOff={!view.scheduler.running} paused={view.paused === true} />;
  return (
    <RegisterInspector recordKey={id} title="Job not found" {...panel}>
      <p className="pulse-dim jd-pad" role="status">
        There is no job {id} in this workspace. It may have been renamed, or its pack removed.
      </p>
    </RegisterInspector>
  );
}
