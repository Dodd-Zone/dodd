"use client";

// The selected job on System > Jobs (frame 0175, phone 0177), in the register
// inspector (components/register, R4: a pane beside the rows on a wide screen, a
// sheet below 1240px, a full page on a phone, with Escape and focus handled there): what is wrong with it, its
// facts, its note, its run history with each run's log (B21), the last run, and
// a footer with the switch, Change schedule and Run now. Jobs another scheduler
// owns get no switch and no Run now: a manual trigger here bypasses the
// managedBy gate by design. Run now on a Claude job asks first, in the footer,
// because it spends tokens.

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Disclosure, InlineAlert, Status } from "@dodd/ui";
import type { JobRunRow } from "@/lib/types";
import { getJobDetail, triggerJobRun, setJobEnabled, setJobNote, StagingConfirmNeeded } from "@/lib/api-client";
import { askConfirm } from "@/components/shell/AppDialog";
import { SeverityChip, type Severity } from "@/components/ui/Chips";
import { Icon } from "@/components/ui/Icon";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { whyNot, type TypedJob, type TypeJob } from "@/components/jobs/use-typed-jobs";
import { draftOf, ScheduleEditor } from "@/components/pulse/ScheduleEditor";
import { purposeOf } from "@/lib/job-groups";
import { CHECK_RESULT, jobIsLate, jobStatus, jobSummary } from "@/lib/job-health";
import { scheduleWords } from "@/lib/job-schedule";
import type { ListedJob } from "@/lib/pages/jobs";
import { formatCost, formatDuration, formatTokens, nextDueLabel, relativeTime } from "@/lib/pulse-format";

// Completed, failed, interrupted, refused and missed work kept apart (plan 2.5),
// for example ": 5 completed, 1 interrupted. Not started: 2 missed". Empty when nothing counts. The first ones add up to the number of runs.
const RAN = ["completed", "failed", "interrupted"] as const;
const NOT_STARTED = ["refused", "missed", "skipped"] as const;
function outcomeSummary(outcomes: Partial<Record<string, number>> | undefined): string {
  const say = (which: readonly string[]) => which.filter((o) => (outcomes?.[o] ?? 0) > 0).map((o) => `${outcomes![o]} ${o}`).join(", ");
  const [ran, not] = [say(RAN), say(NOT_STARTED)];
  return `${ran ? `: ${ran}` : ""}${not ? `. Not started: ${not}` : ""}`;
}

/** A run's state as a chip: failed is critical, a degraded success attention, a success success. */
function runChip(r: Pick<JobRunRow, "status" | "degraded">): { severity: Severity; label: string } {
  if (r.status === "failed") return { severity: "critical", label: "failed" };
  if (r.status === "success" && r.degraded) return { severity: "attention", label: CHECK_RESULT.toLowerCase() };
  if (r.status === "success") return { severity: "success", label: "success" };
  return { severity: "notice", label: r.status };
}

/** "Dec 7, 03:30" in the viewer's time zone. */
function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

function AgentSettings({ agent, jobName }: { agent: NonNullable<import("@/lib/types").JobState["agent"]>; jobName: string }) {
  const copy = async () => { await navigator.clipboard.writeText(agent.promptFile); };
  return <section className="jd-sec" aria-label="Agent settings">
    <h3>Agent settings</h3>
    <dl className="jd-facts">
      <dt>Provider</dt><dd>{agent.harness}</dd>
      <dt>Model</dt><dd>{agent.model}</dd>
      <dt>Effort</dt><dd>{agent.reasoningEffort ?? "default"}</dd>
      <dt>Prompt file</dt><dd><button type="button" className="abtn abtn--small" title={agent.promptFile} aria-label={`Copy prompt path ${agent.promptFile}`} onClick={copy}>Copy path</button></dd>
    </dl>
    <small className="pulse-dim">Read-only here. Change the provider, model, effort, or promptFile under jobs.{jobName}.agent in dodd.config.yaml, then restart the dashboard.</small>
  </section>;
}

type LogState = { text: string | null; loading: boolean; error: string | null };

/** What a run says: its error and the end of its log. */
function RunSays({ run, log }: { run: JobRunRow; log?: LogState }) {
  return (
    <div className="jd-run-body">
      {run.error ? <pre className="err-pre">{run.error}</pre> : null}
      {log?.loading ? <span className="pulse-dim">Loading the log…</span> : log?.error ? <span className="pulse-late">{log.error}</span> : log?.text ? <pre className="log">{log.text}</pre> : <span className="pulse-dim">The log is empty or gone.</span>}
    </div>
  );
}

/** The run that a link names (?run=), however old, with its log: first in the panel, because it is what was asked for. */
function LinkedRun({ job, id, isClaude }: { job: string; id: string; isClaude: boolean }) {
  const [read, setRead] = useState<{ id: string; run?: JobRunRow; log: string | null; error?: string } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const say = (answer: Omit<NonNullable<typeof read>, "id">) => !cancelled && setRead({ id, ...answer });
    getJobDetail(job, 200, Number(id))
      .then((d) => say({ run: d.run, log: d.logTail }))
      .catch((e) => say({ log: null, error: (e as Error).message }));
    return () => {
      cancelled = true;
    };
  }, [job, id, turn]);
  const now = read?.id === id ? read : null;
  const run = now?.run;
  return (
    <section className="dodd-job-run" aria-label="The run of the link" aria-busy={!now}>
      <h3>{run ? <>Run of <span suppressHydrationWarning>{when(run.startedAt)}</span></> : "Run"}</h3>
      {!now ? <p>Reading the run…</p> : now.error || !run ? (
        <InlineAlert tone="error" text={now.error ?? "The run can't be read."} onRetry={() => { setRead(null); setTurn((n) => n + 1); }} />
      ) : (
        <>
          <p>
            <SeverityChip {...runChip(run)} />{" "}
            <span>
              {run.trigger} · {formatDuration(run.durationMs)}
              {run.exitCode != null ? ` · exit ${run.exitCode}` : ""}
              {isClaude && run.costUsd != null ? ` · ${formatCost(run.costUsd)}` : ""}
            </span>
          </p>
          <RunSays run={run} log={{ text: now.log, loading: false, error: null }} />
        </>
      )}
    </section>
  );
}

/** The job's last 20 runs, newest first, each with its log on demand (B21). */
function RunHistory({ job, runs, error, isClaude }: { job: string; runs: JobRunRow[] | null; error: string | null; isClaude: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const [logs, setLogs] = useState<Record<number, LogState>>({});
  const toggle = async (id: number) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (logs[id]?.text != null || logs[id]?.loading) return;
    setLogs((l) => ({ ...l, [id]: { text: null, loading: true, error: null } }));
    try {
      const d = await getJobDetail(job, 200, id);
      setLogs((l) => ({ ...l, [id]: { text: d.logTail ?? "", loading: false, error: null } }));
    } catch (e) {
      setLogs((l) => ({ ...l, [id]: { text: null, loading: false, error: (e as Error).message } }));
    }
  };
  if (error) return <p className="pulse-late">The run history can't be read: {error}</p>;
  if (!runs) return <p className="pulse-dim" aria-busy="true">Reading the run history…</p>;
  if (!runs.length) return <p className="pulse-dim">No runs recorded yet.</p>;
  return (
    <ol className="jd-runs" aria-label="Run history, newest first">
      {runs.map((r) => {
        const c = runChip(r);
        const log = logs[r.id];
        return (
          <li key={r.id} data-run={r.id}>
            <div className="jd-run">
              <span className="jd-run-when" suppressHydrationWarning>{when(r.startedAt)}</span>
              <span className="jd-run-trigger">{r.trigger}</span>
              <span className="jd-run-state"><SeverityChip severity={c.severity} label={c.label} /></span>
              <span className="jd-run-dur">{formatDuration(r.durationMs)}{isClaude && r.costUsd != null ? ` · ${formatCost(r.costUsd)}` : ""}</span>
              <button type="button" className="jd-run-log" aria-expanded={open === r.id} onClick={() => void toggle(r.id)} disabled={!r.logPath} title={r.logPath ? "Show this run's log" : "This run kept no log"}>
                {r.logPath ? "Log" : "No log"}
              </button>
            </div>
            {open === r.id ? (
              <RunSays run={r} log={log} />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/** `away`: the job is shown as it was read last, since the workspace has it no longer (it stays for what was typed) or its state can't be read. */
export function JobDetail({ job, run, away, panel, typed, onType, onChanged, schedulerOff = false, paused = false }: {
  job: ListedJob;
  run: string | null;
  away?: "gone" | "unread";
  panel: Pick<ComponentProps<typeof RegisterInspector>, "mode" | "onClose" | "backLabel">;
  typed?: TypedJob;
  onType: TypeJob;
  onChanged: () => void;
  schedulerOff?: boolean;
  paused?: boolean;
}) {
  const st = job.state;
  const firing = !schedulerOff && !paused; // late needs a scheduler that is dispatching
  const late = !!st && jobIsLate(st, firing);
  const lastRun = st?.lastRun ?? null;
  const isClaude = st?.runner === "claude";
  const elsewhere = st ? st.managedBy !== "jobs" : false;
  const name = st?.display.name || job.name;

  const [enabledOptimistic, setEnabledOptimistic] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<null | "toggle" | "trigger">(null);
  const [confirming, setConfirming] = useState(false);
  const [scheduleNote, setScheduleNote] = useState<string | null>(null);
  const [history, setHistory] = useState<{ runs: JobRunRow[] | null; error: string | null }>({ runs: null, error: null });

  const gone = away === "gone";
  const editing = typed?.schedule !== undefined;
  const fail = (by: NonNullable<TypedJob["failed"]>["by"], what: string, err?: unknown) => onType(job, { failed: { by, text: err === undefined ? what : `${what} ${whyNot(err)}` } });
  const failed = typed?.failed;
  // What was saved stands in the note until the job has been read again.
  const [saved, setSaved] = useState<{ st: typeof st; note: string } | null>(null);
  const note = typed?.note ?? (saved?.st === st ? saved.note : st?.note ?? "");
  const saving = useRef<string>(null);
  const saveNote = async () => {
    const text = typed?.note?.trim();
    if (text === undefined || gone || saving.current === text) return;
    if (text === (st?.note ?? "")) return onType(job, { note: undefined });
    saving.current = text;
    try {
      await setJobNote(job.id, text || null);
      setSaved({ st, note: text });
      onType(job, (now) => ({ note: now?.note?.trim() === text ? undefined : now?.note, failed: undefined }));
      onChanged();
    } catch (err) {
      fail("note", "The note could not be saved.", err);
    } finally {
      saving.current = null;
    }
  };
  const close = () => {
    onType(job, { failed: undefined }); // it was seen
    void saveNote();
    panel.onClose?.();
  };
  const zone = useWorkspaceZone();
  const words = scheduleWords(st, zone, Date.now());

  if (enabledOptimistic !== null && busy === null && enabledOptimistic === st?.enabled) setEnabledOptimistic(null);

  const enabled = enabledOptimistic ?? st?.enabled ?? false;

  // The history is read when the job opens and again when its last run changes (Run now, a scheduled run).
  const lastId = lastRun?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    getJobDetail(job.id)
      .then((d) => !cancelled && setHistory({ runs: d.recent ?? [], error: null }))
      .catch((e) => !cancelled && setHistory({ runs: null, error: (e as Error).message }));
    return () => {
      cancelled = true;
    };
  }, [job.id, lastId]);

  const toggle = async () => {
    if (!st) return;
    const next = !enabled;
    setEnabledOptimistic(next);
    setBusy("toggle");
    onType(job, { failed: undefined });
    try {
      await setJobEnabled(job.id, next);
      onChanged();
    } catch (e) {
      setEnabledOptimistic(null);
      fail("job", `The job could not be switched ${next ? "on" : "off"}.`, e);
    } finally {
      setBusy(null);
    }
  };

  const trigger = async () => {
    setConfirming(false);
    setBusy("trigger");
    onType(job, { failed: undefined });
    try {
      let res;
      try {
        res = await triggerJobRun(job.id);
      } catch (e) {
        if (!(e instanceof StagingConfirmNeeded)) throw e;
        if (!(await askConfirm(`${e.message}\n\nRun ${name} anyway?`, { title: "Run a job from staging?", confirmLabel: "Run it" }))) return;
        res = await triggerJobRun(job.id, { confirmStaging: true });
      }
      if (!res.ran) fail("job", "Another run holds the lock, so nothing was triggered.");
      else if (res.result?.degraded) fail("job", res.result.warning || "The run completed but some tool calls were blocked.");
      onChanged();
    } catch (e) {
      fail("job", "The job could not be run.", e);
    } finally {
      setBusy(null);
    }
  };

  const blocked = Array.isArray(lastRun?.deniedTools) ? lastRun!.deniedTools! : [];
  const w = st?.last30d;
  const streak = st?.consecutiveFailures ?? 0;
  const local = !!st && !elsewhere && enabled;
  const attention = !!st && local && (late || lastRun?.status === "failed" || !!lastRun?.degraded);
  // The same words as in the job's row.
  const is = jobStatus({ ...job, state: st && { ...st, enabled } }, firing);
  const about = jobSummary(st);
  const more = st?.description && st.description.replace(/\s+/g, " ").trim() !== about ? st.description : null;

  const actions =
    away ? undefined : st && !job.invalid && !elsewhere ? (
      <div className="jd-foot">
        <div className="jd-foot-row">
          <button
            type="button"
            className={`toggle${enabled ? " on" : ""}`}
            role="switch"
            aria-checked={enabled}
            onClick={toggle}
            disabled={busy === "toggle"}
            title={enabled ? "Switched on: click to switch off" : "Switched off: click to switch on"}
          >
            <span className="knob" />
            <span>Runs by itself: {enabled ? "on" : "off"}</span>
          </button>
          <span className="jd-foot-btns">
            <button type="button" className="abtn" onClick={() => onType(job, { schedule: draftOf(st.cron) })} disabled={editing}>
              Change schedule
            </button>
            {confirming ? null : (
              <button
                type="button"
                className={isClaude ? "abtn" : "abtn abtn--primary"}
                onClick={() => (isClaude ? setConfirming(true) : void trigger())}
                disabled={busy === "trigger"}
                title={isClaude ? "Run now: spends tokens" : "Run now"}
              >
                <Icon name="play" />
                {busy === "trigger" ? "Running…" : "Run now"}
              </button>
            )}
          </span>
        </div>
        {confirming ? (
          <p className="confirm" role="alertdialog" aria-label="Confirm Run now">
            <Icon name="warning" />
            Run now spends tokens.
            <button type="button" className="abtn abtn--danger abtn--small" onClick={trigger}>
              Run it
            </button>
            <button type="button" className="abtn abtn--small" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </p>
        ) : (
          <p className="jd-foot-note">
            {schedulerOff && enabled ? "The scheduler is off, so this job will not run on its schedule. " : paused && enabled ? "Scheduled jobs are paused, so this job will not run on its schedule. " : ""}
            {isClaude ? "Run now runs it once with Claude and asks you to confirm." : "Run now runs it once; the schedule is unchanged."}
          </p>
        )}
      </div>
    ) : elsewhere ? (
      <p className="jd-foot-note">Another scheduler ({st?.managedBy}) runs this job: switch it and run it there.</p>
    ) : undefined;

  return (
    <RegisterInspector
      {...panel}
      onClose={close}
      recordKey={job.id}
      tag={<Status kind={is.kind} label={is.label} />}
      title={name}
      meta={st ? `${isClaude ? "Claude" : st.agent?.harness ?? st.runner} · ${words ?? "no schedule"} · ${job.source.label}` : undefined}
      actions={actions}
    >
      <div className="jd-body">
        {away ? (
          <p role="status" className="pulse-late">
            {gone ? "This job is no longer in the workspace. What you typed is still here." : `${job.invalid ? "The definition of this job can't be used now" : "The state of this job can't be read now"}. What stands here was read before.`}
          </p>
        ) : null}
        {run ? <LinkedRun job={job.id} id={run} isClaude={isClaude} /> : null}
        {about ? (
          <section className="dodd-job-about" aria-label="What this job does">
            <p>{about}</p>
            {more ? <Disclosure label="More about this job"><p className="pulse-detail-description">{more}</p></Disclosure> : null}
          </section>
        ) : null}

        {job.invalid ? (
          <section className="jd-sec">
            <h3 className="jd-attn">Invalid configuration</h3>
            <pre className="err-pre">{job.invalid}</pre>
          </section>
        ) : null}

        {attention ? (
          <section className="jd-sec" aria-label="Needs attention">
            <h3 className="jd-attn">
              <span>Needs attention</span>
              {streak >= 2 ? <span>Failure streak: {streak} runs</span> : late ? <span>Late</span> : null}
            </h3>
            {late ? <p className="pulse-late">Due {relativeTime(st.nextDueAt)}, no run started (grace {st.graceMin}m).</p> : null}
            {lastRun?.status === "failed" && lastRun.error ? <pre className="err-pre">{lastRun.error}</pre> : null}
            {blocked.length > 0 ? (
              <p className="pulse-blocked">
                <span className="pulse-dim">Blocked: </span>
                {[...new Set(blocked)].map((t) => {
                  const n = blocked.filter((x) => x === t).length;
                  return <SeverityChip key={t} severity="attention" label={`${t}${n > 1 ? ` ×${n}` : ""}`} />;
                })}
              </p>
            ) : null}
          </section>
        ) : null}

        {!st ? (
          job.invalid ? null : <p className="pulse-dim">The state of this job can't be read. The message above the list says why.</p>
        ) : (
          <>
            <dl className="jd-facts">
              <dt>Schedule</dt>
              <dd title={st.cron ?? undefined}>
                {words ?? "none"}
                {st.scheduleOverride || st.timezoneOverride ? <span className="pulse-dim"> · changed here</span> : null}
              </dd>
              <dt>Next run</dt>
              <dd className={late ? "pulse-late" : undefined}>{late ? `late: due ${relativeTime(st.nextDueAt)}` : nextDueLabel({ ...st, enabled }, { off: schedulerOff, paused })}</dd>
              <dt>Source</dt>
              <dd>
                {job.source.label}
                {` · ${purposeOf(job)}`}
              </dd>
              <dt>Runner</dt>
              <dd>
                {isClaude ? "Claude (costs tokens)" : st.agent?.harness ?? `${st.runner} (free)`} · {elsewhere ? `${st.managedBy}'s scheduler` : "this scheduler"}
              </dd>
              <dt>Last success</dt>
              <dd>{relativeTime(st.lastSuccessAt)}</dd>
              <dt>30 days</dt>
              <dd>
                {w && (w.runs || outcomeSummary(w.outcomes)) ? (
                  <>
                    {w.runs} run{w.runs === 1 ? "" : "s"}
                    {w.outcomes ? outcomeSummary(w.outcomes) : w.failed ? `, ${w.failed} failed` : ""}
                    {w.degraded ? `, ${w.degraded} to check` : ""}
                    {w.cleanupNotVerified ? `, ${w.cleanupNotVerified} stopped with process cleanup not verified (leftover processes may still run)` : ""}
                    {isClaude ? `, ${formatCost(w.costUsd)}${w.costUnknown ? ` (+${w.costUnknown} unknown)` : ""}` : ""}
                  </>
                ) : (
                  "no runs"
                )}
              </dd>
            </dl>
            {st.scheduleError ? <p className="pulse-late">Not scheduled: {st.scheduleError}</p> : null}
            {typed?.schedule ? (
              <section className="jd-sec" aria-label="Change schedule">
                <h3>Change schedule</h3>
                <ScheduleEditor
                  job={job.id}
                  cron={st.cron}
                  override={st.scheduleOverride ?? st.timezoneOverride ?? null}
                  definedCron={st.definedCron ?? null}
                  timezone={st.timezone}
                  draft={typed.schedule}
                  onDraft={(schedule) => onType(job, { schedule })}
                  failed={failed?.by === "schedule" ? failed.text : undefined}
                  onFailed={(e) => fail("schedule", "The schedule could not be changed.", e)}
                  gone={gone}
                  onSaved={(note) => {
                    onType(job, { schedule: undefined, failed: undefined });
                    setScheduleNote(note);
                    onChanged();
                  }}
                  onCancel={() => onType(job, { schedule: undefined, failed: undefined })}
                />
              </section>
            ) : null}
            {scheduleNote ? <p className="pulse-dim">{scheduleNote}</p> : null}

            {!elsewhere ? (
              <section className="jd-sec pulse-note" aria-label="Note">
                <label>
                  <span>{enabled ? "Note" : "Why it is off"}</span>
                  <textarea
                    value={note}
                    onChange={(e) => onType(job, { note: e.target.value })}
                    maxLength={300}
                    rows={2}
                    placeholder={enabled ? "Anything to remember about this job here (optional)" : "Why it is switched off, e.g. costs ~$3 a run; inbound-fetch replaces it"}
                    onBlur={() => void saveNote()}
                  />
                </label>
                <small>{typed?.note === undefined ? `Kept in dodd.config.yaml as jobs.${job.id}.note; saved when you leave the field.` : "Not saved yet; saved when you leave the field."}</small>
                {failed?.by === "note" ? <InlineAlert tone="error" text={failed.text} /> : null}
              </section>
            ) : null}

            {st.agent && <AgentSettings agent={st.agent} jobName={job.id} />}

            <section className="jd-sec" aria-label="Last run">
              <h3>Last run</h3>
              {lastRun ? (
                <p className="lastrun">
                  <SeverityChip {...runChip(lastRun)} />{" "}
                  <span className="pulse-dim">
                    {relativeTime(lastRun.startedAt)} · {lastRun.trigger} · {formatDuration(lastRun.durationMs)}
                    {lastRun.exitCode != null ? ` · exit ${lastRun.exitCode}` : ""}
                    {isClaude && formatTokens(lastRun.tokensEstimate) ? ` · ${formatTokens(lastRun.tokensEstimate)} tokens` : ""}
                    {isClaude && lastRun.costUsd != null ? ` · ${formatCost(lastRun.costUsd)}` : ""}
                  </span>
                </p>
              ) : (
                <p className="pulse-dim">{elsewhere ? "Its runs are not recorded here." : "No runs recorded yet."}</p>
              )}
            </section>

            <section className="jd-sec" aria-label="Run history">
              <h3>Run history</h3>
              <RunHistory job={job.id} runs={history.runs} error={history.error} isClaude={isClaude} />
            </section>
          </>
        )}

        {failed?.by === "job" ? <InlineAlert tone="error" text={failed.text} /> : null}
      </div>
    </RegisterInspector>
  );
}
