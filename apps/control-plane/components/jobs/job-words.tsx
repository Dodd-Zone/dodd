"use client";

// What a job's row and its panel both say, so that they say the same.

import type { ReactNode } from "react";
import { Tag, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import { jobRunner } from "@/lib/job-health";
import type { ListedJob, Scheduling } from "@/lib/pages/jobs";

/** When a job starts next. One that is off, or that another scheduler runs, has no such time here. */
export function nextRun({ state: st, held }: Pick<ListedJob, "state" | "held">, { scheduler, paused }: Scheduling, clock: RowClock, exact: true | "row"): ReactNode {
  if (st?.managedBy !== "jobs" || !st.enabled) return null;
  if (!scheduler.running || st.scheduleError || held) return "not scheduled";
  if (paused) return "paused";
  const due = Date.parse(st.nextDueAt ?? "");
  if (Number.isNaN(due)) return "none";
  if (due > clock.now) return <Time value={due} {...clock} format="clock" exact={exact} />;
  return st.late ? <Time value={due} {...clock} format="due" exact={exact} /> : "due now";
}

/** "Agent · claude" with "spends tokens", or "Script · node". */
export function RunnerTag({ about }: Pick<ListedJob, "about">) {
  if (!about) return null;
  const { is, label } = jobRunner(about);
  return <Tag kind="runner" label={label} note={is === "agent" ? "spends tokens" : undefined} className={is === "agent" ? "dodd-job-agent" : undefined} />;
}
