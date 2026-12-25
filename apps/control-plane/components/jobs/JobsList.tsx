"use client";

// System > Jobs (frame 0047, phone 0048): are the scheduled jobs healthy, and when do they run next. Grouped by where a job comes from
// and, inside that, by what it is for; the schedules that other tools keep come last (OutsideGroup.tsx). A row opens the job beside the list. What a row's state is, and what ?status= finds, is one rule:
// lib/job-health.ts. Pinned by scripts/jobs-list.selftest.ts and e2e/specs/33-jobs-list.spec.mjs.

import { useRouter } from "next/navigation";
import { InlineAlert, Row, RowFact, RunDots, Status, type RunState } from "@dodd/ui";
import { ListPage, type ListGroups, type RowClock } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { purposeOf } from "@/lib/job-groups";
import { jobRunner, jobStatus, jobSummary, RESTART_NEEDED, whyOff } from "@/lib/job-health";
import { scheduleWords, wouldRun } from "@/lib/job-schedule";
import { groupCount, groupLabel, groupOfTool, isOutside, mayBeMore, mayHoldMore, outsideAnswers, outsideSearch, OUTSIDE_TOOLS, TOOL_NAMES } from "@/lib/outside-rows";
import type { JobsView, ListedJob } from "@/lib/pages/jobs";
import { pick, search, several, type ListFields } from "@/lib/pages/list-spec";
import { counted, firstNames } from "@/lib/pages/words";
import type { JobRunBrief } from "@/lib/types";
import { nextRun, RunnerTag } from "./job-words";
import { LISTED } from "./listed-kind";
import { OutsideJobRow, UnreadToolAlert } from "./OutsideGroup";
import { PauseQuestion, usePauseAll } from "./PauseAll";

/** A job of Dodd, or a schedule that another tool keeps (OutsideGroup.tsx). */
type Listed = JobsView["rows"][number];
const ownJobs = (rows: readonly Listed[]) => rows.filter((j): j is ListedJob => !isOutside(j));

/** The sources of Dodd's jobs, then the other tools, also those that have nothing here or can't be read: a link may ask for one. */
const sourcesOf = (rows: readonly Listed[]) => {
  const own = new Map(ownJobs(rows).map(({ source: { id, label } }) => [id, { value: id, label }]));
  return [...own.values(), ...OUTSIDE_TOOLS.filter((tool) => !own.has(tool)).map((tool) => ({ value: tool, label: TOOL_NAMES[tool] }))];
};

const fieldsOf = (view: JobsView | undefined): ListFields<Listed> => ({
  q: search("Search jobs", (j) => (isOutside(j) ? outsideSearch(j) : [j.name, j.id, jobSummary(j.about), purposeOf(j), j.about?.display.group, j.source.label, j.state?.note])),
  status: pick("Status", { failing: "Failing", on: "On", off: "Off" }, (j) => (isOutside(j) ? outsideAnswers(j).status : jobStatus(j, j.starts).is)),
  source: several("Source", sourcesOf(view?.rows ?? []), (j) => (isOutside(j) ? outsideAnswers(j).source : j.source.id)),
  runner: pick("Runner", { agent: "Agent", script: "Script" }, (j) => (isOutside(j) ? outsideAnswers(j).runner : j.about ? jobRunner(j.about).is : [])),
});

const sourceGroup = (j: Listed) => (isOutside(j) ? groupOfTool(j.tool) : j.source.id);
const groupOf = (j: Listed) => (isOutside(j) ? groupOfTool(j.tool) : `${j.source.id}/${purposeOf(j)}`);

/** By source, and Dodd's own inside that by purpose. The other tools come last, each with its rows right under its name. */
const groupsOf = (view: JobsView): ListGroups<Listed> => {
  const unread = (group: string) => view.unread.find(({ tool }) => groupOfTool(tool) === group);
  return {
    of: groupOf,
    head: (_, [first], found) => (isOutside(first!) ? null : { label: purposeOf(first!), count: found.length, nested: true, level: 3 }),
    keep: "jobs:purposes",
    within: {
      of: sourceGroup,
      head: (id, [first], found) => {
        const tool = OUTSIDE_TOOLS.find((t) => groupOfTool(t) === id);
        return tool ? { label: groupLabel(tool), ...groupCount(found.length, mayBeMore(unread(id))), level: 2 } : { label: (first as ListedJob).source.label, count: found.length, mono: true, level: 2 };
      },
      keep: "jobs:sources",
      last: OUTSIDE_TOOLS.map(groupOfTool),
      stands: (id, values) => { const one = unread(id); return Boolean(one && mayBeMore(one) && mayHoldMore(one.tool, fieldsOf(view), values)); },
      top: (id, alert) => { const one = unread(id); return one ? <UnreadToolAlert unread={one} {...alert} /> : null; },
    },
  };
};

/** A run that was refused because the job was running already never started. */
const runState = (r: JobRunBrief): RunState => (r.lockBusy ? "skipped" : r.status === "success" ? (r.degraded ? "degraded" : "ok") : r.status);

function JobRow({ job, view, clock, link }: { job: ListedJob; view: JobsView; clock: RowClock; link: Partial<Parameters<typeof Row>[0]> }) {
  const { state: st } = job;
  const status = jobStatus(job, job.starts);
  const words = scheduleWords(st, clock.timeZone, clock.now);
  const about = jobSummary(job.about);
  return (
    <Row
      {...link} className="dodd-job" title={job.name} fault={job.invalid ? status.label : undefined}
      tags={(
        <>
          {job.about ? <RunnerTag about={job.about} /> : null}
          {/* A new job has nothing else to say, so its state is that. */}
          {job.restart === "changed" ? <RowFact tone="warning" text={RESTART_NEEDED} /> : null}
        </>
      )}
      note={about}
      meta={[
        <Status key="status" kind={status.kind} label={status.label} />,
        !st ? (job.restart ? null : "Schedule unknown") : words && st.managedBy === "jobs" && !st.enabled ? wouldRun(words) : words,
        nextRun(job, view, clock, "row"),
        st && st.managedBy !== "jobs" ? <span key="runs" className="dodd-job-none">Runs not recorded here</span> : <RunDots key="runs" label={job.name} runs={st ? st.recent.slice(-10).map(runState) : job.restart ? [] : null} />,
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
function SchedulerAlerts({ rows, view: { scheduler, paused, configError } }: { rows: ListedJob[]; view: JobsView }) {
  const on = rows.filter(isOn);
  const jobs = rows.every((j) => j.state || j.restart) ? `${counted(on.length, "job")} ${on.length === 1 ? "is" : "are"} on and will not start by ${on.length === 1 ? "itself" : "themselves"}` : "no job starts by itself";
  const wrong = on.filter((j) => j.state!.scheduleError);
  // As the open job has it: without its settings or its state no job can be run by hand either.
  const byHand = !configError && rows.some((j) => j.state) ? " Run now still works." : "";
  return (
    <>
      {configError ? <InlineAlert tone="error" text="dodd.config.yaml can't be used, so the jobs of the packs are not in this list, no agent job starts, the other jobs go by their defaults, no switch can be changed, and the jobs can't be paused or run by hand. Correct the file." sources={[{ name: "dodd.config.yaml", reason: configError }]} /> : null}
      {!scheduler.running ? <InlineAlert tone="warning" text={`The scheduler is off: ${jobs}. ${whyOff(scheduler)}${byHand}`} sources={scheduler.message ? [{ name: "Scheduler", reason: scheduler.message }] : undefined} /> : null}
      {scheduler.running && scheduler.state === "standby" ? <InlineAlert tone="info" text="Another Dodd process starts the jobs of this workspace. This dashboard takes over when that one stops." /> : null}
      {paused ? <InlineAlert tone="warning" text={`All jobs are paused. What falls due is skipped, not made up for.${byHand}${goesOn(rows)}`} /> : null}
      {wrong.length ? <InlineAlert tone="warning" text={`${counted(wrong.length, "job")} ${wrong.length === 1 ? "is" : "are"} on, but the schedule can't be used: ${firstNames(wrong.map((j) => j.name))}`} sources={wrong.map((j) => ({ name: j.name, reason: j.state!.scheduleError }))} /> : null}
    </>
  );
}

export function JobsList({ view }: { view?: Loading<JobsView> }) {
  const router = useRouter();
  const refresh = () => void refreshWhenBack(router);
  const job = useRecordPanel(LISTED);
  const pause = usePauseAll(view, refresh);
  return (
    <ListPage<JobsView>
      view={view}
      noun={["job", "jobs"]}
      none="No jobs yet. A module brings them, in its jobs folder"
      fields={fieldsOf}
      layout={{ cells: [120, 248, 128, 172], wide: true }}
      skeleton={{ rows: 12, note: true, group: true }}
      groups={groupsOf}
      record={job.record}
      row={(j, clock, read) => (isOutside(j) ? <OutsideJobRow key={j.id} job={j} clock={clock} link={job.link(j.id)} /> : <JobRow key={j.id} job={j} view={read} clock={clock} link={job.link(j.id)} />)}
      toolbar={(_, __, read) => ({ action: pause.button, atLeast: Boolean(read?.unread.some(mayBeMore)) })}
      notes={(read) => {
        const own = ownJobs(read.rows);
        return (
          <>
            <PauseQuestion {...pause} rows={own} on={own.filter(isOn).length} elsewhere={goesOn(own)} />
            <SchedulerAlerts rows={own} view={read} />
          </>
        );
      }}
      panel={job.panel}
    />
  );
}
