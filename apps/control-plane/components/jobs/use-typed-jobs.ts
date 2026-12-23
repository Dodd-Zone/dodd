"use client";

import { useState } from "react";
import type { ScheduleDraft } from "@/components/pulse/ScheduleEditor";
import type { ListedJob } from "@/lib/pages/jobs";

/** What was typed for a job and is not saved, and what could not be done to it. */
export interface TypedJob {
  /** The job as it was read last: the words outlive it. */
  job: ListedJob;
  note?: string;
  schedule?: ScheduleDraft;
  /** Why the last change of this job failed. The panel says so where that change was made, or the list if another job is open by then. */
  failed?: { by: "note" | "schedule" | "job"; text: string };
}
type Change = Partial<Omit<TypedJob, "job">>;
export type TypeJob = (job: ListedJob, change: Change | ((now: TypedJob | undefined) => Change)) => void;

/** Above the panel, so that it stays while another job is open, the list is read again or filtered, and the window gets another width. */
export function useTypedJobs(): [Record<string, TypedJob>, TypeJob] {
  const [all, setAll] = useState<Record<string, TypedJob>>({});
  const type: TypeJob = (job, change) => setAll(({ [job.id]: was, ...others }) => {
    const now = { ...was, ...(typeof change === "function" ? change(was) : change), job };
    return now.note === undefined && now.schedule === undefined && !now.failed ? others : { ...others, [job.id]: now };
  });
  return [all, type];
}

/** A browser's own words for "no answer" are "Failed to fetch" and the like. */
export const whyNot = (err: unknown): string => (err instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (err as Error).message);
