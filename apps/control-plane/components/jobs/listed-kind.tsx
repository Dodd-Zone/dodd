"use client";

// What ?job= opens beside the list: a job of Dodd (job-kind.tsx), or a schedule that another tool keeps (OutsidePanel.tsx).

import type { RecordKind } from "@/components/page/RecordPanel";
import { goneSchedule, isOutside, noSchedule, toolOf, type OutsideRow } from "@/lib/outside-rows";
import type { JobRecord, JobsView } from "@/lib/pages/jobs";
import type { RecordView } from "@/lib/pages/record-view";
import { followJob } from "./follow-job";
import { JOB } from "./job-kind";
import { outsideHeader, OutsidePanel } from "./OutsidePanel";

const { missing, gone } = JOB.words!;

export const LISTED: RecordKind<JobRecord | OutsideRow, JobsView["rows"][number]> = {
  ...JOB,
  words: {
    missing: (id) => {
      const tool = toolOf(id);
      return tool ? noSchedule(id, tool) : typeof missing === "string" ? missing : missing(id);
    },
    gone: (id) => {
      const tool = toolOf(id);
      return tool ? goneSchedule(tool) : typeof gone === "function" ? gone(id) : gone!;
    },
  },
  // One panel shows one of them: its later readings are of the same kind, or say that it is gone.
  follow: (was, now) => (isOutside(was) ? now : followJob(was as RecordView<JobRecord>, now as RecordView<JobRecord>)),
  of: (row) => row.id,
  known: (row) => (isOutside(row) ? outsideHeader(row) : JOB.known!(row)),
  header: (job) => (isOutside(job) ? outsideHeader(job) : JOB.header(job as RecordView<JobRecord>)),
  rename: undefined,
  sections: (job, at) => (isOutside(job) ? <OutsidePanel job={job as RecordView<OutsideRow>} {...at} /> : JOB.sections(job as RecordView<JobRecord>, at)),
};
