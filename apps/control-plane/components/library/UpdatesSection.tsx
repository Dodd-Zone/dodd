"use client";

// The Updates tile on Dodd status (/status): the last one-click update, the
// last CLI upgrade and the last release check, each a row that opens in place
// to show every field its status file carries (state, versions, times, error,
// blockers, log path, parent attempt, superseded note). Paths and URLs copy in
// one click; URLs also open in a new tab. An error or block shows as a notice
// on the row itself, open or not.
//
// The release-check row carries Check for releases: it triggers the
// release-check job through POST /api/jobs/release-check/trigger, the same path
// as Run now on System > Jobs. "Checking..." follows the job's run-state
// (GET /api/jobs/release-check), so a run started anywhere (System > Jobs, the
// scheduler, another tab) shows here too; while it runs the page polls, and
// when it ends the page refreshes its server data (router.refresh()), so the
// update bar, the version dot, "Releases checked" and "Waiting for a release" change
// without a reload. DetailSection is the same open-in-place list without the button.

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Section, Dot } from "@/components/primitives/section";
import { empty, ready } from "@/components/primitives/async";
import { Icon } from "@/components/ui/Icon";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { StagingConfirmNeeded, triggerJobRun } from "@/lib/api-client";
import { pollIntervalMs, shouldRefreshForRun } from "@/lib/release-check-refresh";

export type UpdTone = "ok" | "warn" | "danger" | "accent";

export interface UpdField {
  label: string;
  value?: string | null;
  /** Several values, one per line (blockers, versions). */
  list?: string[];
  /** A path or URL: gets a copy button (and a URL opens in a new tab). */
  copy?: boolean;
}

export interface UpdRow {
  key: string;
  title: string;
  meta: string;
  tone?: UpdTone;
  /** A failure or block, shown on the row whether it is open or not. */
  alert?: { tone: "danger" | "warn"; text: string } | null;
  fields: UpdField[];
}

export const RELEASE_CHECK_JOB = "release-check";
const JOB_HREF = `/system?tab=jobs&job=${RELEASE_CHECK_JOB}`;
const isUrl = (s: string) => /^https?:\/\//i.test(s);

async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) throw new Error("copy failed");
  }
}

/** One-click copy with "Copied" feedback. */
export function CopyValue({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async () => {
    try {
      await writeClipboard(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1600);
  };
  return (
    <button type="button" className="upd-copy" data-state={state === "idle" ? undefined : state} onClick={copy} title={`Copy ${value}`} aria-label={`Copy the ${label}`}>
      <Icon name={state === "copied" ? "success" : "copy"} size={13} />
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy"}</span>
    </button>
  );
}

function FieldValue({ f }: { f: UpdField }) {
  const one = (v: string, i?: number) => (
    <span className="upd-val" key={i}>
      {f.copy && isUrl(v) ? (
        <a href={v} target="_blank" rel="noopener noreferrer" className="mono">
          {v}
        </a>
      ) : (
        <span className={f.copy ? "mono" : undefined}>{v}</span>
      )}
      {f.copy ? <CopyValue value={v} label={f.label.toLowerCase()} /> : null}
    </span>
  );
  if (f.list) return <>{f.list.length ? f.list.map((v, i) => one(v, i)) : <span className="upd-val">none</span>}</>;
  return one(f.value ?? "");
}

function UpdItem({ row, actions }: { row: UpdRow; actions?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const fields = row.fields.filter((f) => (f.list ? true : f.value != null && f.value !== ""));
  return (
    <div className="upd-item" data-open={open ? "true" : undefined}>
      <div className="upd-line">
        <button type="button" className="s-row upd-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <Dot tone={row.tone} />
          <span className="upd-text">
            <span className="t-body p-truncate upd-title" title={row.title}>
              {row.title}
            </span>
            <span className="t-meta t-tone-faint p-truncate upd-meta" title={row.meta}>
              {row.meta}
            </span>
          </span>
          <Icon name="chevron" size={14} className={open ? "rot upd-chev" : "upd-chev"} />
        </button>
        {actions ? <span className="upd-actions">{actions}</span> : null}
      </div>
      {row.alert ? (
        <p className="upd-alert" data-tone={row.alert.tone} role={row.alert.tone === "danger" ? "alert" : "status"}>
          <Icon name={row.alert.tone === "danger" ? "error" : "warning"} size={14} />
          <span>{row.alert.text}</span>
        </p>
      ) : null}
      <div id={id} className="upd-detail" hidden={!open}>
        {fields.length ? (
          <dl className="upd-fields">
            {fields.map((f, i) => (
              <div key={`${f.label}:${i}`} className="upd-field">
                <dt>{f.label}</dt>
                <dd>
                  <FieldValue f={f} />
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="t-meta">No more detail is recorded.</p>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------- release-check runs

interface RunInfo {
  id: number;
  status: string;
  startedAt: string;
  endedAt: string | null;
  error: string | null;
  trigger?: string;
  logPath?: string | null;
}

/** A "running" row older than this never finished (a crashed dashboard): not running. */
const staleAfterMs = (timeoutMin: number) => (timeoutMin + 2) * 60_000;

async function fetchRun(): Promise<{ run: RunInfo | null; timeoutMin: number }> {
  const r = await fetch(`/api/jobs/${RELEASE_CHECK_JOB}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = (await r.json()) as { config?: { timeoutMin?: number }; recent?: RunInfo[] };
  return { run: d.recent?.[0] ?? null, timeoutMin: Number(d.config?.timeoutMin) || 3 };
}

const when = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

// Run ids this browser tab already refreshed /status for. Module-level, so it
// survives navigating away and back (client navigation keeps the module).
const refreshedRuns = new Set<number>();

function useReleaseCheck(renderedCheckedAt: string | null) {
  const router = useRouter();
  const [run, setRun] = useState<RunInfo | null>(null);
  const [timeoutMin, setTimeoutMin] = useState(3);
  const [posting, setPosting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const wasRunning = useRef(false);
  const rendered = useRef(renderedCheckedAt);
  rendered.current = renderedCheckedAt;

  const running = (r: RunInfo | null, t: number) => r?.status === "running" && Date.now() - Date.parse(r.startedAt) < staleAfterMs(t);

  const refresh = useCallback(async () => {
    try {
      const { run: r, timeoutMin: t } = await fetchRun();
      setRun(r);
      setTimeoutMin(t);
      const now = running(r, t);
      // Show a finished run's result without a reload: one this page saw
      // running, or one newer than the data the page was rendered from (it may
      // have ended before the first poll or between two). Once per run id.
      if (!now && r && (wasRunning.current || shouldRefreshForRun(rendered.current, r, refreshedRuns)) && !refreshedRuns.has(r.id)) {
        refreshedRuns.add(r.id);
        router.refresh();
      }
      wasRunning.current = now;
      return now;
    } catch {
      return false;
    }
  }, [router]);

  useEffect(() => {
    void refresh();
    fetch("/api/jobs/pause", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((p: { paused?: boolean } | null) => setPaused(Boolean(p?.paused)))
      .catch(() => {});
  }, [refresh]);

  const isRunning = running(run, timeoutMin);
  // Poll while the page is visible: every 2 s while a run is known, every 10 s
  // while idle (so a run started on System > Jobs or by the scheduler shows
  // "Checking...", and one that started and ended between polls still refreshes
  // the page through shouldRefreshForRun), not at all while hidden, and once at
  // once when the tab is shown again.
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const onVis = () => {
      const v = document.visibilityState === "visible";
      setVisible(v);
      if (v) void refresh();
    };
    setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [refresh]);
  const every = pollIntervalMs({ running: isRunning, posting, visible });
  useEffect(() => {
    if (every == null) return;
    const t = setInterval(() => void refresh(), every);
    return () => clearInterval(t);
  }, [every, refresh]);

  const start = async () => {
    if (posting || isRunning) return;
    setNote(null);
    // Already running (started elsewhere since the last poll)? Then just follow it.
    if (await refresh()) return;
    setPosting(true);
    let started = false;
    try {
      let res;
      try {
        res = await triggerJobRun(RELEASE_CHECK_JOB);
        started = true;
      } catch (e) {
        if (!(e instanceof StagingConfirmNeeded)) throw e;
        // Nothing runs while the staging confirm is open: the button says so.
        setPosting(false);
        const ok = await askConfirm(`${e.message}\n\nrelease-check only fetches refs into the staging copy's checkouts: the release tags and each repo's release branch. Run it?`, { title: "Run on the staging copy?", confirmLabel: "Run it" });
        if (!ok) return;
        setPosting(true);
        res = await triggerJobRun(RELEASE_CHECK_JOB, { confirmStaging: true });
        started = true;
      }
      if (!res.ran) setNote("Not started: another job holds the run lock (jobs run one at a time). Try again in a minute.");
    } catch (e) {
      await showNotice((e as Error).message, { title: "Could not run the release check" });
    } finally {
      setPosting(false);
      // The trigger answers when the run has finished; refresh() then sees it
      // as newer than the rendered data and refreshes the page once.
      if (started) {
        wasRunning.current = true;
        await refresh();
      }
    }
  };

  return { run, isRunning: isRunning || posting, start, note, paused };
}

/** A tile of rows that open in place like the Updates rows, without the
 *  release-check button: "Waiting for a release" (lib/unreleased.ts). */
export function DetailSection({ title, rows, emptyText }: { title: string; rows: UpdRow[]; emptyText: string }) {
  return (
    <Section title={title} state={rows.length ? ready(rows) : empty<UpdRow[]>()} count={(v) => v.length} emptyText={emptyText}>
      {(list) => (
        <div className="upd-list">
          {list.map((r) => (
            <UpdItem key={r.key} row={r} />
          ))}
        </div>
      )}
    </Section>
  );
}

export function UpdatesSection({ rows, checkedAt }: { rows: UpdRow[]; checkedAt: string | null }) {
  const rc = useReleaseCheck(checkedAt);
  const failedRun = rc.run?.status === "failed" ? rc.run : null;
  const stuck = rc.run?.status === "running" && !rc.isRunning ? rc.run : null;

  const shown = rows.map((r) => {
    if (r.key !== "check") return r;
    const extra: UpdField[] = [];
    if (rc.run) {
      extra.push({ label: "Last job run", value: `${rc.run.status}${rc.run.trigger ? ` (${rc.run.trigger})` : ""}, started ${when(rc.run.startedAt)}${rc.run.endedAt ? `, ended ${when(rc.run.endedAt)}` : ""}` });
      if (rc.run.error) extra.push({ label: "Run error", value: rc.run.error });
      if (rc.run.logPath) extra.push({ label: "Run log", value: rc.run.logPath, copy: true });
    }
    const alert: UpdRow["alert"] = failedRun
      ? { tone: "danger", text: `The last release-check run failed (${when(failedRun.startedAt)})${failedRun.error ? `: ${failedRun.error}` : ""}. Job details has its log.` }
      : stuck
        ? { tone: "warn", text: `A release-check run started ${when(stuck.startedAt)} never finished (the dashboard may have stopped during it).` }
        : r.alert;
    return { ...r, alert, tone: failedRun ? ("danger" as const) : r.tone, fields: [...r.fields, ...extra] };
  });

  return (
    <Section title="Updates" state={ready(shown)} count={(v) => v.length} action={{ label: "Job details", href: JOB_HREF }} emptyText="">
      {(list) => (
        <div className="upd-list">
          {list.map((r) => (
            <UpdItem
              key={r.key}
              row={r}
              actions={
                r.key === "check" ? (
                  <button type="button" className="abtn abtn--small" onClick={rc.start} disabled={rc.isRunning} aria-busy={rc.isRunning || undefined} title="Run the release-check job now: it fetches the release tags and the release branch (stage) of the core and the packs (nothing is installed).">
                    <Icon name="refresh" size={14} className={rc.isRunning ? "upd-spin" : undefined} />
                    {rc.isRunning ? "Checking..." : "Check for releases"}
                  </button>
                ) : undefined
              }
            />
          ))}
          {rc.note ? <p className="upd-alert" data-tone="warn" role="status"><Icon name="warning" size={14} /><span>{rc.note}</span></p> : null}
          {rc.paused ? (
            <p className="t-meta">
              Scheduled jobs are paused (scheduler.paused), so the daily check does not run on its own; Check for releases still runs it, as Run now does on{" "}
              <Link href={JOB_HREF}>System &gt; Jobs</Link>.
            </p>
          ) : null}
        </div>
      )}
    </Section>
  );
}
