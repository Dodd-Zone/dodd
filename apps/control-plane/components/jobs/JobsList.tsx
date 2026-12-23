"use client";

// System > Jobs (frame 0047, phone 0048): are the scheduled jobs healthy, and when do they run next. Grouped by where a job comes from
// and, inside that, by what it is for. A row opens the job beside the list. What a row's state is, and what ?status= finds, is one rule:
// lib/job-health.ts. Pinned by scripts/jobs-list.selftest.ts and e2e/specs/33-jobs-list.spec.mjs.

import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { InlineAlert, Row, RunDots, Status, Tag, Time, type RunState } from "@dodd/ui";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { useOpenRecord } from "@/components/page/use-open-record";
import type { Loading } from "@/components/page/use-page-view";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { purposeOf } from "@/lib/job-groups";
import { jobRunner, jobStatus, jobSummary, whyOff } from "@/lib/job-health";
import { scheduleWords, wouldRun } from "@/lib/job-schedule";
import type { JobsView, ListedJob } from "@/lib/pages/jobs";
import { pick, search, several, type ListFields } from "@/lib/pages/list-spec";
import { counted, firstNames } from "@/lib/pages/words";
import type { JobRunBrief } from "@/lib/types";
import { JobPanel } from "./JobPanel";
import { PauseQuestion, usePauseAll } from "./PauseAll";
import { useTypedJobs } from "./use-typed-jobs";

/** Whether this scheduler starts jobs now: only then can one be late. */
const starts = (view: JobsView) => view.scheduler.running && view.paused !== true;

const fieldsOf = (view: JobsView | undefined): ListFields<ListedJob> => ({
  q: search("Search jobs", (j) => [j.name, j.id, jobSummary(j.about), purposeOf(j), j.about?.display.group, j.source.label, j.state?.note]),
  status: pick("Status", { failing: "Failing", on: "On", off: "Off" }, (j) => jobStatus(j, !view || starts(view)).is),
  source: several("Source", [...new Map((view?.rows ?? []).map((j) => [j.source.id, { value: j.source.id, label: j.source.label }])).values()], (j) => j.source.id),
  runner: pick("Runner", { agent: "Agent", script: "Script" }, (j) => (j.about ? jobRunner(j.about).is : [])),
});

const groupOf = (j: ListedJob) => `${j.source.id}/${purposeOf(j)}`;

/** A run that was refused because the job was running already never started. */
const runState = (r: JobRunBrief): RunState => (r.lockBusy ? "skipped" : r.status === "success" ? (r.degraded ? "degraded" : "ok") : r.status);

/** When a job starts next. One that is off, or that another scheduler runs, has no such time here. */
function nextRun({ state: st }: ListedJob, view: JobsView, clock: RowClock): ReactNode {
  if (st?.managedBy !== "jobs" || !st.enabled) return null;
  if (!view.scheduler.running || st.scheduleError) return "not scheduled";
  if (view.paused) return "paused";
  const due = Date.parse(st.nextDueAt ?? "");
  if (Number.isNaN(due)) return "none";
  if (due > clock.now) return <Time value={due} {...clock} format="clock" exact="row" />;
  return st.late ? <Time value={due} {...clock} format="due" exact="row" /> : "due now";
}

function JobRow({ job, view, clock, link }: { job: ListedJob; view: JobsView; clock: RowClock; link: Partial<Parameters<typeof Row>[0]> }) {
  const { state: st } = job;
  const status = jobStatus(job, starts(view));
  const words = scheduleWords(st, clock.timeZone, clock.now);
  const about = jobSummary(job.about);
  const runner = job.about && jobRunner(job.about);
  return (
    <Row
      {...link} className="dodd-job" title={job.name} fault={job.invalid ? status.label : undefined}
      // The tag stands beside the title: app/styles/dodd-jobs.css.
      note={(
        <>
          {runner ? <Tag kind="runner" label={runner.label} note={runner.is === "agent" ? "spends tokens" : undefined} className={runner.is === "agent" ? "dodd-job-agent" : undefined} /> : null}
          {about ? <span data-part="summary">{about}</span> : null}
        </>
      )}
      meta={[
        <Status key="status" kind={status.kind} label={status.label} />,
        !st ? "Schedule unknown" : words && st.managedBy === "jobs" && !st.enabled ? wouldRun(words) : words,
        nextRun(job, view, clock),
        st && st.managedBy !== "jobs" ? <span key="runs" className="dodd-job-none">Runs not recorded here</span> : <RunDots key="runs" label={job.name} runs={st ? st.recent.slice(-10).map(runState) : null} />,
      ]}
    />
  );
}

const isOn = (j: ListedJob) => jobStatus(j, false).is.includes("on");
/** " 1 job that runs elsewhere goes on.": a pause does not reach it. */
function goesOn(rows: ListedJob[]): string {
  const n = rows.filter((j) => j.state && j.state.managedBy !== "jobs").length;
  return n ? ` ${counted(n, "job")} that ${n === 1 ? "runs elsewhere goes" : "run elsewhere go"} on.` : "";
}

/** What holds for all jobs at once, and which of them have a schedule that can't be used. */
function SchedulerAlerts({ view: { rows, scheduler, paused, configError } }: { view: JobsView }) {
  const on = rows.filter(isOn);
  const jobs = rows.every((j) => j.state) ? `${counted(on.length, "job")} ${on.length === 1 ? "is" : "are"} on and will not start by ${on.length === 1 ? "itself" : "themselves"}` : "no job starts by itself";
  const wrong = on.filter((j) => j.state!.scheduleError);
  return (
    <>
      {configError ? <InlineAlert tone="error" text="dodd.config.yaml can't be used, so the jobs of the packs are not in this list, no agent job starts and no switch can be changed. Correct the file." sources={[{ name: "dodd.config.yaml", reason: configError }]} /> : null}
      {!scheduler.running ? <InlineAlert tone="warning" text={`The scheduler is off: ${jobs}. ${whyOff(scheduler)} Run now still works.`} sources={scheduler.message ? [{ name: "Scheduler", reason: scheduler.message }] : undefined} /> : null}
      {scheduler.running && scheduler.state === "standby" ? <InlineAlert tone="info" text="Another Dodd process starts the jobs of this workspace. This dashboard takes over when that one stops." /> : null}
      {paused ? <InlineAlert tone="warning" text={`All jobs are paused. What falls due is skipped, not made up for. Run now still works.${goesOn(rows)}`} /> : null}
      {wrong.length ? <InlineAlert tone="warning" text={`${counted(wrong.length, "job")} ${wrong.length === 1 ? "is" : "are"} on, but the schedule can't be used: ${firstNames(wrong.map((j) => j.name))}`} sources={wrong.map((j) => ({ name: j.name, reason: j.state!.scheduleError }))} /> : null}
    </>
  );
}

/** ?run=: one run of the open job, as the Feed links to it. */
const PARTS = ["run"];

export function JobsList({ view }: { view?: Loading<JobsView> }) {
  const router = useRouter();
  const refresh = () => void refreshWhenBack(router);
  const { id, open, close, link } = useOpenRecord("job", PARTS);
  const run = useSearchParams().get("run");
  const pause = usePauseAll(view, refresh);
  const [typed, type] = useTypedJobs();
  return (
    <ListPage<JobsView>
      view={view}
      noun={["job", "jobs"]}
      none="No jobs yet. A module brings them, in its jobs folder"
      fields={fieldsOf}
      layout={{ cells: [120, 184, 128, 172], wide: true }}
      skeleton={{ rows: 12, note: true, group: true }}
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
          <PauseQuestion {...pause} rows={read.rows} on={read.rows.filter(isOn).length} elsewhere={goesOn(read.rows)} />
          {Object.values(typed).filter((t) => t.failed && t.job.id !== id).map((t) => <InlineAlert key={t.job.id} tone="error" text={`${t.job.name}: ${t.failed!.text}`} />)}
          <SchedulerAlerts view={read} />
        </>
      )}
      panel={id ? (read) => <JobPanel key={id} id={id} run={run} job={read.rows.find((j) => j.id === id)} view={read} typed={typed[id]} onType={type} onClose={close} onChanged={refresh} /> : undefined}
    />
  );
}
