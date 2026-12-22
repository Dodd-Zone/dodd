"use client";

import { useState } from "react";
import { JobDetail } from "@/components/pulse/JobDetail";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { useSplitMode } from "@/components/register/RegisterSplit";
import type { JobsView, ListedJob } from "@/lib/pages/jobs";

/** The open job beside the list: today's panel. `job`: what the list has under this name now. It is not taken away from under an unsaved note. */
export function JobPanel({ id, job, view, onClose, onChanged }: { id: string; job?: ListedJob; view: JobsView; onClose: () => void; onChanged: () => void }) {
  const [last, setLast] = useState(job);
  const [typed, setTyped] = useState(false);
  if (job && job !== last) setLast(job);
  const panel = { mode: useSplitMode(), onClose, backLabel: "Jobs" };
  const shown = job ?? (typed ? last : undefined);
  if (shown) return <JobDetail job={shown} gone={!job} panel={panel} onTyped={setTyped} onChanged={onChanged} schedulerOff={!view.scheduler.running} paused={view.paused === true} />;
  return (
    <RegisterInspector recordKey={id} title="Job not found" {...panel}>
      <p className="pulse-dim jd-pad" role="status">
        There is no job {id} in this workspace. It may have been renamed, or its pack removed.
      </p>
    </RegisterInspector>
  );
}
