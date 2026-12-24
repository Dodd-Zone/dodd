"use client";

// One scheduled job: its header and its sections, for the panel beside the list (frame 0047, phone 0049). What its state is called is the same
// rule as in its row. Pinned by scripts/job-record.selftest.ts and e2e/specs/33-jobs-list.spec.mjs.

import { useContext, useRef, useState, type ReactNode } from "react";
import { Button, CopyButton, Disclosure, Field, InlineAlert, InlineConfirm, PanelSection, refuseSecondPress, Switch, Textarea, Time } from "@dodd/ui";
import { DraftBar, SavedNow } from "@/components/page/DraftBar";
import { LinkedRecords } from "@/components/page/LinkedRecords";
import { RecordContext, useChange } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { useDraft } from "@/components/page/use-draft";
import { askConfirm } from "@/components/shell/AppDialog";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { setJobEnabled, setJobNote, StagingConfirmNeeded, triggerJobRun } from "@/lib/api-client";
import { purposeOf } from "@/lib/job-groups";
import { jobRunner, jobStatus, jobSummary, runsLine, tokenWords } from "@/lib/job-health";
import type { JobRecord, ListedJob } from "@/lib/pages/jobs";
import type { RecordView } from "@/lib/pages/record-view";
import { named } from "@/lib/pages/words";
import { formatCost } from "@/lib/pulse-format";
import type { JobState, TriggerResponse } from "@/lib/types";
import { followJob } from "./follow-job";
import { RunnerTag } from "./job-words";
import { JobRuns, showRun } from "./JobRuns";
import { JobSchedule } from "./JobSchedule";
import { troubles } from "./troubles";

type Props = { job: RecordView<JobRecord>; level: 2 | 3 };

function useClock({ asOf }: { asOf: string }) {
  return { now: Date.parse(asOf), timeZone: useWorkspaceZone() ?? "UTC" };
}

/** Why it can't be switched or run from what stands here now. */
function useStale(job: JobRecord): string | undefined {
  const record = useContext(RecordContext);
  return record?.current === false || job.before || !job.state ? "Its state can't be read now." : undefined;
}

function WhatItDoes({ job, ...at }: Props) {
  const about = jobSummary(job.about);
  const all = job.about?.description?.trim();
  return about ? (
    <PanelSection title="What it does" {...at}>
      <p className="dodd-job-about">{about}</p>
      {all && all.replace(/\s+/g, " ") !== about ? <Disclosure label="More about this job"><p className="dodd-job-more">{all}</p></Disclosure> : null}
    </PanelSection>
  ) : null;
}

function NeedsAttention({ job, ...at }: Props) {
  const found = troubles(job, useClock(job));
  return found.length ? (
    <PanelSection title="Needs attention" {...at}>
      {found.map(({ more, ...alert }) => <InlineAlert key={alert.text} {...alert} sources={more && [more]} />)}
    </PanelSection>
  ) : null;
}

/** A run lasts as long as the request for it, so without an answer it may be going, or already done. */
const NO_ANSWER = "No answer came, so the job may be running. Look at its runs before you start it again.";
const start = (...job: Parameters<typeof triggerJobRun>) => triggerJobRun(...job).catch((err: unknown) => { throw err instanceof TypeError ? new Error(NO_ANSWER) : err; });

/** An agent job asks before it spends tokens: D29. */
const costs = ({ lastTokens }: JobRecord) => `Each run spends tokens${lastTokens ? ` (last run: ${tokenWords(lastTokens)})` : ""}.`;

/** What came of Run now, for whoever doesn't see its row and its log appear. */
const cameOf = ({ status, degraded }: NonNullable<TriggerResponse["result"]>) => (status === "failed" ? "The run failed." : degraded ? "The run has ended. Check what it made." : "The run has ended well.");

function RunNow({ job, agent, stale }: { job: RecordView<JobRecord>; agent: boolean; stale?: string }) {
  const { change, busy, error } = useChange();
  const [said, say] = useState<{ text: string; run: number | null }>();
  // Until the page has changed, a second press is part of the first.
  const sent = useRef(false);
  const run = async () => {
    if (sent.current) return;
    sent.current = true;
    const at = () => { const q = new URL(window.location.href).searchParams; return q.get(JOB.param) === job.id ? q.get("run") ?? "" : null; };
    const before = at();
    let ended: typeof said;
    say(undefined);
    try {
      await change(async () => {
        let done;
        try {
          done = await start(job.id);
        } catch (err) {
          if (!(err instanceof StagingConfirmNeeded)) throw err;
          if (!(await askConfirm(`${err.message}\n\nRun ${job.name} anyway?`, { title: "Run a job from staging?", confirmLabel: "Run it" }))) return;
          done = await start(job.id, { confirmStaging: true });
        }
        if (!done.ran) throw new Error("Another run is going, so nothing was started. Try again when it has ended.");
        // Its run is what somebody waits for, unless they have gone on to another one meanwhile.
        if (done.run !== null && at() === before) showRun(done.run, { quietly: true });
        ended = done.result ? { text: cameOf(done.result), run: done.run } : undefined;
      }, `Run now of “${job.name}”`);
      say(ended);
    } finally {
      sent.current = false;
    }
  };
  const button = (press?: () => void) => <Button busy={busy} busyLabel="Running…" disabledReason={stale} onClick={press && ((e) => { refuseSecondPress(e.nativeEvent); press(); })}>Run now</Button>;
  const latest = job.runs?.find((r) => !r.lockBusy && r.outcome !== "skipped" && r.outcome !== "missed");
  return (
    <>
      {agent && !stale ? (
        <InlineConfirm tone="cost" layout="stacked" question={`Run ${named(job.name)} now? ${costs(job)}`} confirmLabel="Run" busy={busy} busyLabel="Running…" trigger={button()} onConfirm={() => void run()} />
      ) : button(() => void run())}
      {/* It is about that run: not beside a later one that ran. */}
      <p role="status" className="dodd-none dodd-job-said">{said && !(said.run !== null && (latest?.id ?? 0) > said.run) ? said.text : null}</p>
      {error && !busy ? <InlineAlert tone="error" text={error === NO_ANSWER ? error : `The job was not run. ${error}`} /> : null}
    </>
  );
}

function SwitchAndRun({ job, ...at }: Props) {
  const { state: st, invalid, restart } = job;
  const clock = useClock(job);
  const stale = useStale(job);
  const { change, busy, error } = useChange();
  const [asking, setAsking] = useState(false);
  const says = (why: string) => <PanelSection title="Runs by itself" {...at}><p className="dodd-none">{why}</p></PanelSection>;
  if (st && st.managedBy !== "jobs") return says(`${st.managedBy === "cowork" ? "Claude Cowork" : "Another scheduler"} runs this job. Switch it and run it there.`);
  if (invalid) return says("It can't be switched or run here while its definition can't be used.");
  if (!st && restart === "added") return says("It can be switched and run once Dodd has been started again.");

  const on = st?.enabled ?? false;
  const agent = job.about !== null && jobRunner(job.about).is === "agent";
  const set = (to: boolean) => void change(() => setJobEnabled(job.id, to), `“${job.name}” was not switched ${to ? "on" : "off"}`);
  return (
    <PanelSection title="Runs by itself" {...at} className="dodd-job-switch">
      <div className="dodd-job-line">
        {st ? <Switch
          label="Runs by itself" checked={on} disabledReason={stale} busy={busy} error={error ? `Could not switch it. ${error}` : undefined}
          onChange={() => { if (!on && agent) setAsking(true); else set(!on); }}
        /> : <span className="dodd-none">Whether it is on is not known now.</span>}
        {on && job.onSince ? <span className="dodd-none">On since <Time value={job.onSince} {...clock} format="date" /></span> : null}
      </div>
      <InlineConfirm tone="cost" layout="stacked" open={asking && !on} onOpenChange={setAsking} question={`Turn on ${named(job.name)}? ${costs(job)}`} confirmLabel="Turn on" onConfirm={() => set(true)} />
      {on && !job.scheduler.running ? <p className="dodd-none">The scheduler is off, so it does not start by itself now.</p> : on && job.paused ? <p className="dodd-none">All jobs are paused, so it does not start by itself now.</p> : null}
      <RunNow job={job} agent={agent} stale={stale} />
    </PanelSection>
  );
}

function Note({ job: { id, state: st }, ...at }: Props) {
  // It stays in this browser until it is saved: also after another job, a reload and a job that is away for a while.
  const { values, set, theirs, bar, save } = useDraft({ note: st?.note ?? "" }, { note: "note" }, ({ note = "" }, from) => setJobNote(id, note.trim() || null, from.note).then((kept) => ({ note: kept.note ?? "" })), { keep: `job-note:${id}` });
  if (!st || st.managedBy !== "jobs") return null;
  return (
    <PanelSection title="Note" {...at}>
      <Field label={st.enabled ? "Anything to remember about this job" : "Why it is off"} help="Kept with the settings of this workspace.">
        <Textarea
          rows={2} maxLength={300} value={values.note} placeholder={st.enabled ? undefined : "Costs too much for what it finds"} onChange={(e) => set("note", e.target.value)}
          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); } }}
        />
      </Field>
      <SavedNow show={theirs.includes("note")} label="The note as it is saved now" text={st.note ?? ""} />
      <DraftBar bar={bar} />
    </PanelSection>
  );
}

function agentFacts(id: string, { harness, model, reasoningEffort, promptFile }: NonNullable<JobState["agent"]>): [string, ReactNode][] {
  return [
    ["Agent", harness], ["Model", model], ["Effort", reasoningEffort ?? "default"], ["Prompt file", <CopyButton key="prompt" value={promptFile} label="Copy path of the prompt file" words="Copy path" />],
    ["To change these", <>jobs.{id}.agent in dodd.config.yaml, then start Dodd again</>],
  ];
}

function Details({ job, level }: Props) {
  const { id, source, state: st, lastTokens } = job;
  const clock = useClock(job);
  const month = st?.last30d;
  const agent = job.about !== null && jobRunner(job.about).is === "agent";
  const cost = month && agent ? `${formatCost(month.costUsd)}${month.costUnknown ? ` (+${month.costUnknown} unknown)` : ""}` : undefined;
  const here = st?.managedBy === "jobs";
  const facts: [string, ReactNode][] = [
    ["Name for the command line", <code key="id">{id}</code>], ["Kind", `${source.label} · ${purposeOf(job)}`],
    ...(here ? ([["Last success", st.lastSuccessAt ? <Time key="ok" value={st.lastSuccessAt} {...clock} format="ago" /> : "never"], ["Last 30 days", runsLine(month, cost)]] as [string, ReactNode][]) : []),
    ...(agent && lastTokens ? [["Tokens of the last run", tokenWords(lastTokens)]] as [string, ReactNode][] : []),
    ...(st?.agent ? agentFacts(id, st.agent) : []),
  ];
  return (
    <section className="dodd-panel-section">
      <Disclosure label="Details" level={level}>
        <dl className="dodd-linked">{facts.map(([what, value]) => <div key={what}><dt>{what}</dt><dd>{value}</dd></div>)}</dl>
      </Disclosure>
    </section>
  );
}

const headerOf = (job: ListedJob) => ({ title: job.name, status: jobStatus(job, job.starts), facts: [job.source.label, job.about ? <RunnerTag key="runner" about={job.about} /> : null] });

export const JOB: RecordKind<JobRecord, ListedJob> = {
  noun: "job",
  param: "job",
  /** ?run=: one run of the open job, as the Feed links to it. */
  parts: ["run"],
  from: "/api/jobs/record",
  all: { href: "/system", label: "All jobs" },
  words: {
    missing: (id) => `There is no job ${id} in this workspace. It may have been renamed, or its pack removed.`,
    gone: "This job is no longer in the workspace. What you see is from before.",
  },
  follow: followJob,
  of: (row) => row.id,
  known: headerOf,
  header: headerOf,
  sections: (job, at) => (
    <>
      <NeedsAttention job={job} {...at} />
      <WhatItDoes job={job} {...at} />
      <SwitchAndRun job={job} {...at} />
      <JobSchedule job={job} {...at} />
      <Note job={job} {...at} />
      <JobRuns job={job} {...at} />
      <Details job={job} {...at} />
      <LinkedRecords
        {...at}
        links={[
          { what: "Library", label: "Reports from this job", href: `/library?type=report&job=${encodeURIComponent(job.id)}` },
          { what: "Activity", label: "In the feed", href: `/activity?type=job&q=${encodeURIComponent(job.id)}` },
        ]}
      />
    </>
  ),
};
