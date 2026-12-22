"use client";

// System > Jobs (frame 0047, phone 0048): are the scheduled jobs healthy, and when do they run next. Grouped by where a job comes from
// and, inside that, by what it is for. A row opens the job beside the list. What a row's state is, and what ?status= finds, is one rule:
// lib/job-health.ts. Pinned by scripts/jobs-list.selftest.ts and e2e/specs/33-jobs-list.spec.mjs.

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { InlineAlert, Row, RunDots, Status, Tag, Time, type RunState } from "@dodd/ui";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { useOpenRecord } from "@/components/page/use-open-record";
import type { Loading } from "@/components/page/use-page-view";
import { purposeOf } from "@/lib/job-groups";
import { jobRunner, jobStatus, jobSummary } from "@/lib/job-health";
import { scheduleWords, wouldRun } from "@/lib/job-schedule";
import type { JobsView, ListedJob } from "@/lib/pages/jobs";
import { pick, search, several, type ListFields } from "@/lib/pages/list-spec";
import { counted } from "@/lib/pages/words";
import type { JobRunBrief } from "@/lib/types";
import { JobPanel } from "./JobPanel";
import { PauseQuestion, usePauseAll } from "./PauseAll";

/** Whether this scheduler starts jobs now: only then can one be late. */
const starts = (view: JobsView) => view.scheduler.running && view.paused !== true;

const fieldsOf = (view: JobsView | undefined): ListFields<ListedJob> => ({
  q: search("Search jobs", (j) => [j.name, j.id, jobSummary(j.state), purposeOf(j), j.state?.display.group, j.source.label, j.state?.note]),
  status: pick("Status", { failing: "Failing", on: "On", off: "Off" }, (j) => jobStatus(j, !view || starts(view)).is),
  source: several("Source", [...new Map((view?.rows ?? []).map((j) => [j.source.id, { value: j.source.id, label: j.source.label }])).values()], (j) => j.source.id),
  runner: pick("Runner", { agent: "Agent", script: "Script" }, (j) => (j.state ? jobRunner(j.state).is : [])),
});

const groupOf = (j: ListedJob) => `${j.source.id}/${purposeOf(j)}`;

/** A run that was refused because the job was running already never started. */
const runState = (r: JobRunBrief): RunState => (r.lockBusy ? "skipped" : r.status === "success" ? (r.degraded ? "degraded" : "ok") : r.status);

/** When a job starts next. One that is off, or that another scheduler runs, has no such time here. */
function nextRun({ state: st }: ListedJob, view: JobsView, clock: RowClock): ReactNode {
  if (st?.managedBy !== "jobs" || !st.enabled) return null;
  if (!view.scheduler.running) return "not scheduled";
  if (view.paused) return "paused";
  const due = Date.parse(st.nextDueAt ?? "");
  if (Number.isNaN(due)) return "none";
  if (due > clock.now) return <Time value={due} {...clock} format="clock" exact={false} />;
  return st.late ? <Time value={due} {...clock} format="due" exact={false} /> : "due now";
}

function JobRow({ job, view, clock, link }: { job: ListedJob; view: JobsView; clock: RowClock; link: Partial<Parameters<typeof Row>[0]> }) {
  const { state: st } = job;
  const status = jobStatus(job, starts(view));
  const words = scheduleWords(st, clock.timeZone, clock.now);
  const runner = st && jobRunner(st);
  return (
    <Row
      {...link} className="dodd-job" title={job.name} fault={job.invalid ? status.label : undefined}
      // The tag stands beside the title: app/styles/dodd-jobs.css.
      note={(
        <>
          {runner ? <Tag kind="runner" label={runner.label} note={runner.is === "agent" ? "spends tokens" : undefined} className={runner.is === "agent" ? "dodd-job-agent" : undefined} /> : null}
          {jobSummary(st) ? <span data-part="summary">{jobSummary(st)}</span> : null}
        </>
      )}
      meta={[
        <Status key="status" kind={status.kind} label={status.label} />,
        !st ? "Schedule unknown" : words && st.managedBy === "jobs" && !st.enabled ? wouldRun(words) : words,
        nextRun(job, view, clock),
        <RunDots key="runs" label={job.name} runs={st ? st.recent.slice(-10).map(runState) : null} />,
      ]}
    />
  );
}

/** What holds for all jobs at once. */
function SchedulerAlerts({ view: { rows, scheduler, paused, configError } }: { view: JobsView }) {
  const on = rows.filter((j) => jobStatus(j, false).is.includes("on")).length;
  const jobs = rows.every((j) => j.state) ? `${counted(on, "job")} ${on === 1 ? "is" : "are"} on and will not start by ${on === 1 ? "itself" : "themselves"}` : "no job starts by itself";
  const why = scheduler.message && scheduler.reason !== "DODD_SCHEDULER=0" ? `The scheduler says: ${scheduler.message.replace(/\.$/, "")}.` : "This dashboard was started with DODD_SCHEDULER=0: restart it without that.";
  return (
    <>
      {configError ? <InlineAlert tone="error" text="dodd.config.yaml can't be used, so no agent job starts and no switch can be changed. Correct the file." sources={[{ name: "dodd.config.yaml", reason: configError }]} /> : null}
      {!scheduler.running ? <InlineAlert tone="warning" text={`The scheduler is off: ${jobs}. ${why} Run now still works.`} /> : null}
      {scheduler.running && scheduler.reason === "dispatched-elsewhere" ? <InlineAlert tone="info" text="Another process of Dodd starts the jobs, so a restart of this dashboard does not stop one that runs." /> : null}
      {scheduler.running && scheduler.state === "standby" ? <InlineAlert tone="info" text="Another dashboard starts the jobs of this workspace. This one takes over when that one stops." /> : null}
      {paused ? <InlineAlert tone="warning" text="All jobs are paused. What falls due is skipped, not made up for. Run now still works." /> : null}
    </>
  );
}

export function JobsList({ view }: { view?: Loading<JobsView> }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const { id, open, close, link } = useOpenRecord("job");
  const pause = usePauseAll(view, refresh);
  return (
    <ListPage<JobsView>
      view={view}
      noun={["job", "jobs"]}
      none="No jobs yet. A module brings them, in its jobs folder"
      fields={fieldsOf}
      layout={{ cells: [120, 184, 128, 172], wide: true }}
      skeleton={{ rows: 12, note: true }}
      groups={{
        of: groupOf,
        head: (_, [first], found) => ({ label: purposeOf(first!), count: found.length, nested: true, level: 3 }),
        keep: "jobs:purposes",
        within: { of: (j) => j.source.id, head: (_, [first], found) => ({ label: first!.source.label, count: found.length, mono: true, level: 2 }), keep: "jobs:sources" },
      }}
      record={{ id, of: (j) => j.id, open }}
      row={(j, clock, read) => <JobRow key={j.id} job={j} view={read} clock={clock} link={link(j.id)} />}
      toolbar={{ action: pause.button }}
      notes={(read) => (
        <>
          <PauseQuestion {...pause} jobs={read.rows.filter((j) => jobStatus(j, false).is.includes("on")).length} />
          <SchedulerAlerts view={read} />
        </>
      )}
      panel={id ? (read) => <JobPanel key={id} id={id} job={read.rows.find((j) => j.id === id)} view={read} onClose={close} onChanged={refresh} /> : undefined}
    />
  );
}
