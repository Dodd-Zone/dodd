"use client";

// The last runs of a job, and under them one run with its whole log: the one in the address (?run=), however old, else the newest. A press on
// a run is a step of its own, so Back leads from it to the job.

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CopyButton, InlineAlert, Log, PanelSection, refuseSecondPress, Row, RowList, Status, timeWords } from "@dodd/ui";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { jobRunner, runStatus } from "@/lib/job-health";
import type { JobRun } from "@/lib/jobs-data-types";
import type { JobRecord } from "@/lib/pages/jobs";
import type { RecordView } from "@/lib/pages/record-view";
import { formatCost, formatDuration } from "@/lib/pulse-format";
import { useRunLog, WHOLE_LOG, type RunLog } from "./use-run-log";

type Clock = { now: number; timeZone: string };
const COLUMNS = { lead: 112, cells: [{ width: 56, end: true as const }, { width: 64, end: true as const }] };
const STARTED_BY: Record<JobRun["trigger"], string> = { cron: "by its schedule", manual: "by hand", catchup: "to make up for a missed time" };
/** It never started, so it has no log, and that is no fault. */
const neverRan = (r: JobRun) => r.lockBusy || r.outcome === "refused" || r.outcome === "missed" || r.outcome === "skipped";
/** With a subscription a run costs no money, and "$0" in every row would only be noise. */
const costOf = (r: JobRun) => (r.costUsd ? formatCost(r.costUsd) : null);
const when = (iso: string, clock: Clock) => timeWords({ value: iso, ...clock, format: "clock" });

/** Puts a run into the address, or another one in the place of the one there, so that one step back is the job again. */
export function showRun(id: number | string, { quietly = false } = {}) {
  const to = new URL(window.location.href);
  const held = to.searchParams.has("run");
  to.searchParams.set("run", String(id));
  window.history[held || quietly ? "replaceState" : "pushState"](null, "", `${to.pathname}${to.search}`);
}

export function JobRuns({ job, ...at }: { job: RecordView<JobRecord>; level: 2 | 3 }) {
  const path = usePathname();
  const query = useSearchParams();
  const asked = query.get("run");
  const clock = { now: Date.parse(job.asOf), timeZone: useWorkspaceZone() ?? "UTC" };
  const { runs } = job;
  // The newest one as of the opening. A later run is a new row, and does not take the log away from under who reads it.
  const [first, setFirst] = useState<number | null>(null);
  if (first === null && runs?.length) setFirst(runs[0]!.id);
  const shown = asked ?? (first === null ? null : String(first));

  const list = useRef<HTMLDivElement>(null);
  const block = useRef<HTMLDivElement>(null);
  // A run that a link names is what somebody came for. It may stand far down, and nobody has moved yet.
  const linked = useRef(asked !== null);
  useEffect(() => {
    if (linked.current) block.current?.scrollIntoView({ block: "start" });
  }, []);
  // A pressed run gets the focus, and Back gives it to its row again: by then what had it is gone, and the focus is on the page.
  const pressed = useRef(false);
  const last = useRef(asked);
  useEffect(() => {
    const was = last.current;
    last.current = asked;
    if (pressed.current) block.current?.querySelector<HTMLElement>("[data-part='run']")?.focus();
    else if (was !== null && asked === null && (document.activeElement === document.body || block.current?.contains(document.activeElement))) list.current?.querySelector<HTMLElement>(`[data-run="${CSS.escape(was)}"]`)?.focus();
    pressed.current = false;
  }, [asked]);

  const elsewhere = job.state !== null && job.state.managedBy !== "jobs";
  const agent = job.about !== null && jobRunner(job.about).is === "agent";
  const hrefOf = (id: number) => {
    const q = new URLSearchParams(query);
    q.set("run", String(id));
    return `${path}?${q}`;
  };
  return (
    <PanelSection title="Runs" {...at} className="dodd-job-runs">
      <div ref={list} tabIndex={-1} className="dodd-focus">
        {runs?.length ? (
          <RowList label={`The last runs of ${job.name}, newest first`} layout={COLUMNS}>
            {runs.map((r) => (
              <Row
                key={r.id} lead={<Status {...runStatus(r)} />} title={when(r.startedAt, clock)?.text ?? "Time unknown"} href={hrefOf(r.id)} selected={String(r.id) === shown}
                linkProps={{
                  "data-run": r.id,
                  onClick: (e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab or window
                    e.preventDefault();
                    refuseSecondPress(e.nativeEvent);
                    if (String(r.id) === asked) return void block.current?.querySelector<HTMLElement>("[data-part='run']")?.focus();
                    pressed.current = true;
                    showRun(r.id);
                  },
                }}
                meta={[agent && !neverRan(r) ? costOf(r) : null, r.durationMs === null || neverRan(r) ? null : formatDuration(r.durationMs)]}
              />
            ))}
          </RowList>
        ) : <p className="dodd-none">{runs === null ? "The runs can't be read." : elsewhere ? "Its runs are not recorded here." : "No runs recorded yet."}</p>}
      </div>
      <div ref={block}>
        {shown === null ? null : <OneRun key={shown} job={job} id={shown} known={runs?.find((r) => String(r.id) === shown)} clock={clock} level={at.level === 2 ? 3 : 4} agent={agent} />}
      </div>
    </PanelSection>
  );
}

function OneRun({ job, id, known, clock, level, agent }: { job: RecordView<JobRecord>; id: string; known?: JobRun; clock: Clock; level: 3 | 4; agent: boolean }) {
  const [going, setGoing] = useState(false);
  // One that is still going is read again: when its row says that it has ended, or with the job, where it has no row any more.
  const { log, reading, read } = useRunLog(job.id, id, known ? String(known.outcome === "running") : going ? job.asOf : "");
  const run = known ?? log?.run;
  const still = run?.outcome === "running";
  if (still !== going && (known || log)) setGoing(still);
  const heading = useRef<HTMLHeadingElement>(null);
  const Heading = `h${level}` as const;
  const time = run && when(run.startedAt, clock);
  const facts = run && [
    `Started ${STARTED_BY[run.trigger]}`, run.durationMs === null || neverRan(run) ? null : formatDuration(run.durationMs),
    run.exitCode === null || neverRan(run) ? null : `exit code ${run.exitCode}`, agent && !neverRan(run) ? costOf(run) : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className="dodd-job-run" aria-busy={(!run && !log) || undefined}>
      <Heading ref={heading} tabIndex={-1} data-part="run" className="dodd-focus">{time ? `Run of ${time.text}` : `Run ${id}`}</Heading>
      {facts ? <p className="dodd-none">{neverRan(run!) ? (run!.trigger === "manual" ? "It was started by hand, and did not run." : "It was due then, and did not start.") : `${facts}.`}</p> : null}
      {/* Another element when nothing is left to try, so that the focus goes from Retry to the heading and not to the page. */}
      {log?.failed ? (
        <InlineAlert
          key={String(log.missing)} tone="error" text={log.missing ? log.failed : `${run ? "The log" : "The run"} can't be read. ${log.failed}`} focusAfter={heading}
          retrying={reading} onRetry={log.missing ? undefined : () => void read()}
        />
      ) : null}
      {run || log?.failed ? null : <p className="dodd-none">Reading the run…</p>}
      {run?.error ? <p className="dodd-job-error" data-tone={run.outcome === "completed" ? "warning" : neverRan(run) ? "quiet" : "error"}>{run.error}</p> : null}
      {run && !neverRan(run) ? <WhatItWrote job={job} run={run} log={log} reading={reading} read={read} exact={time?.exact ?? id} /> : null}
    </div>
  );
}

const NO_LOG = { gone: "The file of this log is not there any more.", unreadable: "The file of this log can't be read.", ok: null };

function WhatItWrote({ job, run, log, reading, read, exact }: { job: RecordView<JobRecord>; run: JobRun; log: RunLog | null; reading: boolean; read: () => Promise<void>; exact: string }) {
  if (run.outcome === "running") return <p className="dodd-none">The log comes when the run has ended.</p>;
  if (log?.failed && log.text === undefined) return null; // the alert above says it, and has Retry
  const { text, state = "ok", path } = log ?? {};
  return (
    <Log
      className="dodd-job-log" label={`Log of ${job.name}, ${exact}`} text={reading && text === null ? undefined : text} whole={log?.whole ?? false} status={runStatus(run)}
      note={path ? <>This log is longer than {Math.round(WHOLE_LOG / 1024 / 1024)} MB, so only its end is shown. <CopyButton value={path} label="Copy path of the whole log" words="Copy path" /></> : undefined}
      reason={text === null ? (path ? NO_LOG[state] : "This run kept no log.") : undefined} onRetry={state === "unreadable" ? () => void read() : undefined}
    />
  );
}
