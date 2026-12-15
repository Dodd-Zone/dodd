"use client";

// System > Jobs: job health as rows.
//
// It used to be a grid of equal-height cards, one per job, so a healthy job,
// a switched-off one and one that had not run in weeks all carried the same
// weight, and "which jobs need me" meant reading every card (issue #7). Now:
//   - a banner for the worst switched-on job, absent on a healthy day (late,
//     failed and degraded switched-on jobs only),
//   - rows grouped by source (the core, then each pack: where the definition
//     was loaded from, lib/job-groups.ts) and inside each by group, the context
//     of jobs that belong together (jobs.<name>.group, else display.group, else
//     the module; "Other" without one), both collapsible and remembered per
//     browser; each row says when it is off, runs elsewhere or is paused, and
//     carries its category (the kind of work) as a tag.
//     A row: a severity chip, the name and what it does, the schedule in words,
//     the next run, the last runs as a strip and the 30-day total,
//   - the rows and the selected job as the register split (components/register, R4;
//     the inspector a pane beside the rows on a wide
//     screen, a sheet below 1240px, a full page on a phone), kept in the
//     address as ?job= so a link opens it and Back closes it
//     (lib/use-detail-param.ts): last run, blocked tools, log tail, and the
//     controls (toggle, Run now),
//   - a filter bar (category, state, runner, text) and a choice of grouping
//     (by source and group, as above; by state: invalid, scheduled here,
//     switched off, runs elsewhere; by category alone: display.category, which
//     a workspace can override with jobs.<name>.category; or none), kept in
//     the URL as ?jcat= &jstate= &jrunner= &jq= &jgroup=state|category|none.
//
// Data: GET /api/jobs, whose rows carry the @dodd/jobs JobWithState
// (late, recent runs and the 30-day window are computed there).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { getJobs, getJobsPaused, getWorkspaceConfigStatus, setJobsPaused } from "@/lib/api-client";
import { Select } from "@/components/primitives/Select";
import type { JobSummary, JobState } from "@/lib/types";
import { JobDetail } from "@/components/pulse/JobDetail";
import { RunStrip, SeverityChip } from "@/components/ui/Chips";
import { healthOf } from "@/lib/job-health";
import { Icon } from "@/components/ui/Icon";
import { describeCron } from "@/lib/format/display";
import { formatCost, nextRunFact } from "@/lib/pulse-format";
import { SourceTable } from "@/components/inbound/tables";
import { SourceDetail } from "@/components/inbound/SourceDetail";
import type { SourceTab } from "@/components/inbound/sources";
import type { InboundRow } from "@/lib/data/inbound";
import type { FreshnessLine } from "@/lib/format/freshness";
import { CORE_SOURCE, OTHER_GROUP, groupJobs, groupName } from "@/lib/job-groups";
import { useDetailParam } from "@/lib/use-detail-param";
import { RegisterSplit, type RegisterApi } from "@/components/register/RegisterSplit";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { PageHeading } from "@/components/ui/PageFrame";
import { Segmented } from "@/components/ui/Segmented";

type Group = "Invalid config" | "Scheduled here" | "Switched off" | "Runs elsewhere";
const GROUP_ORDER: Group[] = ["Invalid config", "Scheduled here", "Switched off", "Runs elsewhere"];

function groupOf(j: JobSummary): Group {
  if (j.invalid) return "Invalid config";
  if (!j.state) return "Scheduled here"; // cold run-state: keep it visible with the live jobs
  if (j.state.managedBy !== "jobs") return "Runs elsewhere";
  return j.state.enabled ? "Scheduled here" : "Switched off";
}

const NO_CATEGORY = OTHER_GROUP;

/** The job's category (the kind of work: display.category), or "Other". */
function categoryOf(j: JobSummary): string {
  return groupName(j.state?.display.category);
}

/** source: the core, then each pack, each split by group (the default). */
type JobGrouping = "source" | "state" | "category" | "none";

// Which source sections and groups this viewer collapsed (per browser).
const COLLAPSED_KEY = "dodd.jobs.collapsed";
function readCollapsed(): Set<string> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}
function writeCollapsed(s: Set<string>) {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...s]));
  } catch {
    /* private window or blocked storage: collapse for this visit only */
  }
}
const STATE_FILTERS = [
  { value: "", label: "All" },
  { value: "attention", label: "Needs attention" },
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
  { value: "elsewhere", label: "Elsewhere" },
];

/** What the job does, in one line: its display.summary, else the first sentence of its description. */
export function jobSummary(st: JobState | null | undefined): string | null {
  if (st?.display.summary) return st.display.summary;
  const d = st?.description?.replace(/\s+/g, " ").trim();
  if (!d) return null;
  const first = /^(.+?[.!?])(\s|$)/.exec(d)?.[1] ?? d;
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}

function blockedTools(st: JobState | null): string[] {
  const t = st?.lastRun?.deniedTools;
  return Array.isArray(t) ? t : [];
}

/** One sentence for the banner: what is wrong with this job. */
function sentenceOf(j: JobSummary, firing: boolean): string {
  const h = healthOf(j, firing);
  const streak = j.state?.consecutiveFailures ?? 0;
  if (h.word === "Failing") return `has failed ${streak} runs in a row.`;
  if (h.word === "Failed") return "failed on its last run.";
  if (h.word === "Late") return "is late: its run has not started.";
  if (h.word === "Degraded") return "ran degraded: some tool calls were blocked.";
  if (h.word === "Invalid") return "has an invalid configuration.";
  return `is ${h.word.toLowerCase()}.`;
}

/** A health source shown under the job table (declared with page: pulse). */
export interface PulseHealthSource {
  tab: SourceTab;
  rows: InboundRow[];
  freshness: FreshnessLine | null;
  error: string | null;
  /** The provider's own message behind `error`, folded under it. */
  detail?: string | null;
}

/** Module sources as sections: a heading, how fresh the data is, and the
 *  source's table. System > Jobs and the pack pages draw them. A pack page
 *  passes its address's `?tab=&filter=` (what the filter links carry): the
 *  filter applies to the source named by `tab`, or to every source without one. */
export function HealthSources({ health, query = {} }: { health: PulseHealthSource[]; query?: { tab?: string; filter?: string } }) {
  const filterOf = (id: string) => (query.filter && (!query.tab || query.tab === id) ? query.filter : "");
  return (
    <>
      {health.map((h) => (
        <section key={h.tab.id} className="pulse-health-source" aria-label={h.tab.label}>
          <div className="pulse-health-head">
            <h2 className="grp">{h.tab.label}</h2>
            {h.freshness && <span className={h.freshness.tone === "muted" ? "pulse-dim" : h.freshness.tone === "danger" ? "pulse-late" : "pulse-warn"}>{h.freshness.text}</span>}
          </div>
          {/* A failed read says so, with the provider's detail, above whatever rows it still returned. */}
          {h.error ? <><p className="pulse-dim">{h.error}</p><SourceDetail detail={h.detail} /></> : null}
          {h.error && !h.rows.length ? null : <SourceTable rows={h.rows} tab={h.tab} filter={filterOf(h.tab.id)} />}
        </section>
      ))}
    </>
  );
}

export function PulseView({ health = [] }: { health?: PulseHealthSource[] }) {
  const [jobs, setJobs] = useState<JobSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // When the last load failed (shown in the alert, so a second failure is announced again), and the page
  // container that takes focus once "Try again" works (the button that had it is gone).
  const [failedAt, setFailedAt] = useState<string | null>(null);
  const attempts = useRef(0);
  const pageRef = useRef<HTMLDivElement>(null);
  const focusAfterRetry = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [schedulerOff, setSchedulerOff] = useState(false);
  const [scheduler, setScheduler] = useState<{ state: string; reason: string | null; message: string | null; ownerPid: number | null } | null>(null);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [pauseNote, setPauseNote] = useState<string | null>(null);
  const [showElsewhere, setShowElsewhere] = useState(false);
  // One control row (DESIGN; final review D2, D17): the selects sit behind "Filters" (on a phone the text
  // filter and Pause/Refresh too), and the scheduler notices behind one attention line with "Show".
  const [moreOpen, setMoreOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => setCollapsed(readCollapsed()), []);
  const toggleCollapsed = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeCollapsed(next);
      return next;
    });
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filter = { cat: params.get("jcat") ?? "", state: params.get("jstate") ?? "", runner: params.get("jrunner") ?? "", q: params.get("jq") ?? "" };
  // A source's filter chips link to ?tab=<source>&filter=<id>, as on a pack page.
  const sourceQuery = { tab: params.get("tab") ?? undefined, filter: params.get("filter") ?? undefined };
  const jgroup = params.get("jgroup");
  const grouping: JobGrouping = jgroup === "category" || jgroup === "none" || jgroup === "state" ? jgroup : "source";
  const setParam = useCallback(
    (patch: Record<string, string>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );

  // ?job=<name> is the open job (links from Needs you and the activity feed land here too); the
  // register split (components/register, R4) owns it, with the first job selected on a desktop when the
  // address names none. The strip's "Open it" opens a job the same way.
  const jobParam = useDetailParam("job", { shallow: true });

  const load = useCallback(async () => {
    setRefreshing(true);
    attempts.current += 1;
    try {
      const [data, cfg, p] = await Promise.all([getJobs(), getWorkspaceConfigStatus().catch(() => null), getJobsPaused().catch(() => null)]);
      setJobs(data);
      setConfigError(cfg?.error ?? null);
      if (p) {
        setPaused(p.paused);
        setSchedulerOff(p.schedulerRunning === false);
        setScheduler(p.scheduler ?? null);
      }
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setFailedAt(`attempt ${attempts.current}, ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (jobs && focusAfterRetry.current) {
      focusAfterRetry.current = false;
      pageRef.current?.focus();
    }
  }, [jobs]);

  // Late needs a scheduler that is dispatching: with it off or paused nothing was due to start a run.
  const firing = !schedulerOff && !paused;
  const rows = useMemo(() => {
    const defined = (jobs ?? []).filter((j) => !j.orphan);
    return defined.sort((a, b) => {
      const g = GROUP_ORDER.indexOf(groupOf(a)) - GROUP_ORDER.indexOf(groupOf(b));
      if (g) return g;
      const h = healthOf(a, firing).rank - healthOf(b, firing).rank;
      return h || a.name.localeCompare(b.name);
    });
  }, [jobs, firing]);

  const togglePause = async () => {
    setPauseBusy(true);
    setPauseNote(null);
    try {
      const r = await setJobsPaused(!paused);
      setPaused(r.paused);
      setPauseNote(
        r.paused
          ? null
          : r.skipped.length
            ? `Resumed. Missed while paused, recorded as skipped (not run): ${r.skipped.join(", ")}.`
            : "Resumed.",
      );
      await load();
    } catch (e) {
      setPauseNote((e as Error).message);
    } finally {
      setPauseBusy(false);
    }
  };

  if (error && !jobs)
    return (
      <div className="pulse-page">
        <PageHeading title="System" sub="The scheduled jobs: their health, schedule and runs." />
        <div className="a-banner" data-severity="critical" role="alert">
          <Icon name="error" />
          <span>
            The jobs could not be loaded{failedAt ? ` (${failedAt})` : ""}. The dashboard may be restarting or busy; try again in a moment.
            <details className="jerr-detail">
              <summary>Technical detail</summary>
              <code>{error}</code>
            </details>
          </span>
          <button
            type="button"
            className="abtn abtn--small"
            onClick={() => {
              focusAfterRetry.current = true;
              void load();
            }}
            disabled={refreshing}
          >
            {refreshing ? "Trying again…" : "Try again"}
          </button>
        </div>
      </div>
    );
  if (!jobs)
    return (
      <div className="pulse-page" aria-busy="true" aria-label="Loading job health">
        <PageHeading title="System" sub="The scheduled jobs: their health, schedule and runs." />
        <div className="a-skel-rows">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="a-skel-row">
              <span className="a-skel" style={{ width: "40%" }} />
              <span className="a-skel" style={{ width: "70%" }} />
            </div>
          ))}
        </div>
      </div>
    );

  const orphans = jobs.filter((j) => j.orphan);
  const attention = rows.filter((j) => (groupOf(j) === "Scheduled here" && healthOf(j, firing).rank <= 3) || j.invalid);
  const on = rows.filter((j) => groupOf(j) === "Scheduled here").length;
  const off = rows.filter((j) => groupOf(j) === "Switched off").length;
  const elsewhere = rows.filter((j) => groupOf(j) === "Runs elsewhere").length;
  const spend30 = rows.reduce((s, j) => s + (j.state?.last30d.costUsd ?? 0), 0);
  const worst = attention[0];

  const categories = [...new Set(rows.map(categoryOf))].sort((a, b) => Number(a === NO_CATEGORY) - Number(b === NO_CATEGORY) || a.localeCompare(b));
  const needle = filter.q.toLowerCase().trim();
  const shown = rows.filter((j) => {
    const g = groupOf(j);
    if (filter.cat && categoryOf(j) !== filter.cat) return false;
    if (filter.runner && j.state?.runner !== filter.runner) return false;
    if (filter.state === "attention" && !attention.includes(j)) return false;
    if (filter.state === "on" && g !== "Scheduled here") return false;
    if (filter.state === "off" && g !== "Switched off") return false;
    if (filter.state === "elsewhere" && g !== "Runs elsewhere") return false;
    if (needle && !`${j.name} ${j.state?.display.name ?? ""} ${jobSummary(j.state) ?? ""} ${categoryOf(j)} ${j.state?.display.group ?? ""} ${j.source?.label ?? ""}`.toLowerCase().includes(needle)) return false;
    return true;
  });
  const filtered = Boolean(filter.cat || filter.state || filter.runner || filter.q);
  const shownIds = new Set(shown.map((j) => j.id));
  const sections =
    grouping === "source" ? groupJobs(rows, { source: (j) => j.source ?? CORE_SOURCE, group: (j) => j.state?.display.group, keep: (j) => shownIds.has(j.id) }) : [];
  const groups: { name: string; jobs: JobSummary[] }[] =
    grouping === "source"
      ? []
      : grouping === "category"
      ? categories.map((c) => ({ name: c, jobs: shown.filter((j) => categoryOf(j) === c) })).filter((g) => g.jobs.length)
      : grouping === "none"
        ? shown.length ? [{ name: "All jobs", jobs: shown }] : []
        : GROUP_ORDER.map((g) => ({ name: g as string, jobs: shown.filter((j) => groupOf(j) === g) })).filter((g) => g.jobs.length);

  // The rows in the order the list shows them (Up/Down in the register steps through these).
  const order: string[] =
    grouping === "source"
      ? sections.flatMap((s) => (collapsed.has(`src:${s.source.id}`) ? [] : s.groups.flatMap((g) => (collapsed.has(`grp:${s.source.id}/${g.name}`) ? [] : g.jobs.map((j) => j.id)))))
      : groups.flatMap((g) => (g.name === "Runs elsewhere" && !showElsewhere ? [] : g.jobs.map((j) => j.id)));

  /** A row's state word when the grouping does not already say it (state grouping does). */
  const stateTag = (j: JobSummary): { word: string; tone?: "attention" } | null => {
    if (grouping === "state") return null;
    const g = groupOf(j);
    if (g === "Switched off") return { word: "off" };
    if (g === "Runs elsewhere") return { word: "runs elsewhere" };
    if (g === "Scheduled here" && j.state && paused) return { word: "paused", tone: "attention" };
    return null;
  };

  const jobRow = (j: JobSummary, reg: RegisterApi) => {
    const h = healthOf(j, firing);
    const st = j.state;
    const blocked = blockedTools(st);
    const w = st?.last30d;
    const tag = stateTag(j);
    const label = st?.display.name || j.name;
    return (
      <button key={j.id} type="button" className="jrow" data-off={tag && tag.word !== "paused" ? "true" : undefined} {...reg.rowProps(j.id)}>
        <span className="jn">
          <b>
            <span className="jn-name">{label}</span>
            {label !== j.id ? <code className="jn-id">{j.id}</code> : null}
            {tag?.word === "paused" ? <span className="jtag" data-tone="attention">paused</span> : null}
            {st?.runner === "claude" ? <span className="jtag">claude</span> : null}
            {blocked.length > 0 ? (
              <span className="jtag" data-tone="attention" title={blocked.join(", ")}>
                {blocked.length} blocked
              </span>
            ) : null}
          </b>
          <small title={st?.description ?? undefined}>{jobSummary(st) ?? j.id}</small>
          {st?.note ? <small className="jnote" title={st.note}>{st.enabled ? "Note" : "Off"}: {st.note}</small> : null}
        </span>
        <span className="jh">
          <SeverityChip severity={h.severity} label={h.word} />
        </span>
        <span className="jw" title={st?.cron ?? undefined}>
          {describeCron(st?.cron ?? null) ?? st?.cron ?? "—"}
        </span>
        <span className="jx" data-late={(st?.late && firing) || undefined}>
          <span className="j-fact-label">Next run: </span>{nextRunFact(st, { off: schedulerOff, paused })}
        </span>
        <span className="jr"><RunStrip runs={st?.recent ?? []} size="small" /></span>
        <span className="jt">
          <span className="j-fact-label">30 days: </span>
          {w ? `${w.runs} run${w.runs === 1 ? "" : "s"}` : "unavailable"}
          {w?.failed ? <> · <span className="j-failures">{w.failed} failed</span></> : null}
          {w?.runs && st?.runner === "claude" ? ` · ${formatCost(w.costUsd)}` : null}
        </span>
      </button>
    );
  };

  const notices = [!schedulerOff && scheduler?.reason === "dispatched-elsewhere", !schedulerOff && scheduler?.state === "standby", paused, !!configError].filter(Boolean).length;
  const activeFilters = [filter.cat, filter.runner, filter.q, grouping !== "source" ? "g" : ""].filter(Boolean).length;
  const counts: Record<string, number> = { "": rows.length, attention: attention.length, on, off, elsewhere };
  const heading = (
    <PageHeading
      title="System"
      sub={`${rows.length} job${rows.length === 1 ? "" : "s"} · ${on} on · ${off} off${elsewhere ? ` · ${elsewhere} run elsewhere` : ""}${attention.length ? ` · ${attention.length} need${attention.length === 1 ? "s" : ""} attention` : ""} · Claude spend 30d ${formatCost(spend30)}`}
    />
  );

  return (
    <div className="pulse-page jobs-page" ref={pageRef} tabIndex={-1} role="region" aria-label="System jobs">
      {heading}
      <div className="jtools" data-more={moreOpen || undefined}>
        <div className="jfilters" role="search" aria-label="Filter jobs">
          <div className="jchips">
            <Segmented label="State" value={filter.state} options={STATE_FILTERS.map((f) => ({ id: f.value, label: f.label, count: counts[f.value] ?? 0 }))} onSelect={(v) => setParam({ jstate: v })} />
            <button type="button" className="abtn abtn--small jmore-btn" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
              {activeFilters ? `Filters · ${activeFilters}` : "Filters"}
            </button>
          </div>
          <input
            type="search"
            defaultValue={filter.q}
            key={`jq:${filter.q}`}
            placeholder="Filter jobs…"
            aria-label="Filter jobs"
            onKeyDown={(e) => e.key === "Enter" && setParam({ jq: (e.target as HTMLInputElement).value.trim() })}
            onBlur={(e) => e.target.value.trim() !== filter.q && setParam({ jq: e.target.value.trim() })}
          />
          <Select
            aria-label="Category"
            value={filter.cat}
            options={[{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c, label: c, hint: String(rows.filter((j) => categoryOf(j) === c).length) }))]}
            onChange={(v) => setParam({ jcat: v })}
          />
          <Select
            aria-label="Runner"
            value={filter.runner}
            options={[
              { value: "", label: "Any runner" },
              { value: "claude", label: "Claude (costs tokens)" },
              { value: "node", label: "Node (free)" },
            ]}
            onChange={(v) => setParam({ jrunner: v })}
          />
          <Select<JobGrouping>
            aria-label="Group by"
            value={grouping}
            options={[
              { value: "source", label: "Group: source" },
              { value: "state", label: "Group: state" },
              { value: "category", label: "Group: category" },
              { value: "none", label: "No grouping" },
            ]}
            onChange={(v) => setParam({ jgroup: v === "source" ? "" : v })}
          />
          {filtered ? (
            <button type="button" className="abtn abtn--small" onClick={() => setParam({ jcat: "", jstate: "", jrunner: "", jq: "" })}>
              Clear filters
            </button>
          ) : null}
          {filtered ? <span className="pulse-dim">{shown.length} of {rows.length}</span> : null}
        </div>
        <span className="pulse-head-actions">
          <button
            type="button"
            className="abtn abtn--small"
            onClick={togglePause}
            disabled={pauseBusy}
            title={paused ? "Resume the jobs this scheduler runs. What the pause skipped is not run." : "Pause every job this scheduler runs (not jobs another scheduler owns). Each fire is recorded as skipped; Run now still works."}
          >
            {pauseBusy ? "Saving…" : paused ? "Resume scheduled jobs" : "Pause scheduled jobs"}
          </button>
          <button type="button" className="abtn abtn--small" onClick={load} disabled={refreshing}>
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </span>
      </div>

      {/* The answer to Pause or Resume (an error, or what the pause skipped) is always shown, never folded. */}
      {pauseNote && <p className="pulse-dim" role="status">{pauseNote}</p>}
      {/* Never folded away: with the scheduler off, "On" and a schedule must not read as jobs that will run. */}
      {schedulerOff && (
        <p className="a-banner jsched-off" data-severity="attention" role="alert">
          <Icon name="warning" />
          <span>
            <b>Scheduler off · {on === 1 ? "1 enabled job will not run" : `${on} enabled jobs will not run`} on schedule.</b>{" "}
            {scheduler && scheduler.reason !== "DODD_SCHEDULER=0" && scheduler.message
              ? `The scheduler is not dispatching${scheduler.state !== "disabled" ? ` in this dashboard (${scheduler.state})` : ""}: ${scheduler.message}.`
              : "This dashboard was started with DODD_SCHEDULER=0; restart it without that setting to schedule jobs again."}{" "}
            Run now still works.
          </span>
        </p>
      )}
      <div className="jnotices" data-open={notesOpen || undefined}>
      {!schedulerOff && scheduler?.reason === "dispatched-elsewhere" && (
        <p className="a-banner" role="status">
          <Icon name="info" />
          <span>
            Scheduled jobs run in a separate scheduler process{scheduler.ownerPid ? ` (pid ${scheduler.ownerPid})` : ""}. A dashboard crash or a supervisor `restart web` leaves a running job alone; stopping or restarting Dodd (start.bat, stop-running, an update) stops the scheduler and cancels it, recorded as interrupted and not run again (Run now re-runs it).
          </span>
        </p>
      )}
      {!schedulerOff && scheduler?.state === "standby" && (
        <p className="a-banner" role="status">
          <Icon name="info" />
          <span>
            Another scheduler{scheduler.ownerPid ? ` (pid ${scheduler.ownerPid})` : ""} owns dispatch for this workspace. This dashboard is on standby and takes over when it stops.
          </span>
        </p>
      )}
      {paused && (
        <p className="a-banner" data-severity="attention" role="status">
          <Icon name="warning" />
          <span>
            The jobs this scheduler runs are paused (scheduler.paused in dodd.config.yaml). Each scheduled fire is recorded as skipped; Run now still works. Jobs another scheduler owns (Runs elsewhere) are not affected.
          </span>
        </p>
      )}

      {configError && (
        <div className="a-banner" data-severity="critical" role="alert">
          <Icon name="error" />
          <span>
            dodd.config.yaml is broken, so every Claude job is held off until it is fixed, and if the dashboard was started while it was broken, modules from its moduleRoots (an org pack) are not loaded either. Enable toggles are refused while it
            does not parse.
            <pre className="mono soft" style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{configError}</pre>
          </span>
        </div>
      )}

      </div>
      {notices > 0 && !worst ? (
        <p className="jattn jattn-notices" data-severity="attention" role="status">
          <span>{notices === 1 ? "1 notice about the scheduler" : `${notices} notices about the scheduler`}</span>
          <button type="button" className="a-link" aria-expanded={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>
            {notesOpen ? "Hide" : "Show"}
          </button>
        </p>
      ) : null}

      {worst ? (
        <p className="jattn" data-severity={healthOf(worst, firing).severity === "attention" ? "attention" : "critical"} role="status">
          <span>
            <b>{worst.state?.display.name || worst.name}</b> {sentenceOf(worst, firing)}
            {attention.length > 1 ? ` ${attention.length - 1} more job${attention.length === 2 ? "" : "s"} need${attention.length === 2 ? "s" : ""} attention.` : ""}
          </span>
          <span className="jattn-acts">
            {notices > 0 ? (
              <button type="button" className="a-link jnotices-btn" aria-expanded={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>
                {notesOpen ? "Hide notices" : notices === 1 ? "1 notice" : `${notices} notices`}
              </button>
            ) : null}
            <button type="button" className="a-link" onClick={() => jobParam.open(worst.id)}>
              Open it
            </button>
          </span>
        </p>
      ) : null}

      <RegisterSplit
        label="Jobs"
        param="job"
        shallow
        keepUnlisted
        backLabel="Jobs"
        ids={order}
        empty={
          <div className="pulse-table">
            {rows.length ? (
              <p className="pulse-dim">No jobs match these filters.</p>
            ) : (
              <p className="srcnote">
                <Icon name="info" />
                <span>No scheduled jobs are defined. Definitions live in &lt;module&gt;/jobs/&lt;job&gt;/ under modules/ and the workspace moduleRoots.</span>
              </p>
            )}
            <HealthSources health={health} query={sourceQuery} />
          </div>
        }
        list={(reg) => (
          <div className="pulse-table">
            {shown.length ? (
              <div className="jcols" aria-hidden="true">
                <span>Job</span>
                <span>State</span>
                <span className="jw">Schedule</span>
                <span className="jx">Next run</span>
                <span className="jr">Last runs</span>
                <span className="jt">30 days</span>
              </div>
            ) : null}
            {groups.map((g) => {
              const collapsed = g.name === "Runs elsewhere" && !showElsewhere;
              return (
                <section key={g.name} aria-label={g.name}>
                  <h2 className="grp">
                    {g.name === "Runs elsewhere" ? (
                      <button type="button" className="grp-toggle" aria-expanded={!collapsed} onClick={() => setShowElsewhere(!showElsewhere)}>
                        <Icon name="chevron" size={14} className={collapsed ? "" : "rot"} />
                        {g.name}
                      </button>
                    ) : (
                      g.name
                    )}{" "}
                    <i>{g.jobs.length}</i>
                  </h2>
                  {collapsed ? null : g.jobs.map((j) => jobRow(j, reg))}
                </section>
              );
            })}
            {sections.map((s) => {
              const key = `src:${s.source.id}`;
              const closed = collapsed.has(key);
              const count = s.groups.reduce((n, g) => n + g.jobs.length, 0);
              return (
                <section key={key} className="jsrc" aria-label={s.source.label}>
                  <h2 className="grp jsrc-head">
                    <button type="button" className="grp-toggle" aria-expanded={!closed} onClick={() => toggleCollapsed(key)}>
                      <Icon name="chevron" size={14} className={closed ? "" : "rot"} />
                      {s.source.label}
                    </button>{" "}
                    <i>{filtered ? `${count} of ${s.total}` : count}</i>
                    {s.source.kind === "pack" ? <span className="jtag">pack</span> : null}
                  </h2>
                  {closed
                    ? null
                    : s.groups.map((g) => {
                        const gkey = `grp:${s.source.id}/${g.name}`;
                        const gclosed = collapsed.has(gkey);
                        return (
                          <section key={gkey} className="jgrp" aria-label={`${s.source.label}: ${g.name}`}>
                            <h3 className="grp jgrp-head">
                              <button type="button" className="grp-toggle" aria-expanded={!gclosed} onClick={() => toggleCollapsed(gkey)}>
                                <Icon name="chevron" size={12} className={gclosed ? "" : "rot"} />
                                {g.name}
                              </button>{" "}
                              <i>{g.jobs.length}</i>
                            </h3>
                            {gclosed ? null : g.jobs.map((j) => jobRow(j, reg))}
                          </section>
                        );
                      })}
                </section>
              );
            })}
            {orphans.length > 0 && (
              <p className="pulse-dim pulse-orphans">
                Reports without a job: {orphans.map((j) => `${j.name} (${j.total} report${j.total === 1 ? "" : "s"})`).join(", ")}. These are folders under content/ops-runs/ with no job definition, usually left by a rename; their reports stay in the
                Library.
              </p>
            )}
            {/* Health data from modules (page: pulse), e.g. a CI build tree. It
                used to be an Inbound tab; builds are health, not mail. */}
            <HealthSources health={health} query={sourceQuery} />
          </div>
        )}
        inspector={(id) => {
          const job = rows.find((j) => j.id === id);
          if (job) return <JobDetail key={job.id} job={job} onChanged={load} schedulerOff={schedulerOff} paused={paused} />;
          return (
            <RegisterInspector recordKey={id} title="Job not found">
              <p className="pulse-dim jd-pad" role="status">
                There is no job {id} in this workspace. It may have been renamed, or its pack removed.
              </p>
            </RegisterInspector>
          );
        }}
      />
    </div>
  );
}
