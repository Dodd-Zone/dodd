// GET /api/pulse — aggregated health/usage metrics surfaced on the Pulse page.
// Mirrors src/routes/pulse.js (router.get('/api/pulse', ...)) byte-for-byte.
// All data sourced locally: jobs config, reports list, optional sessions spawn
// (best-effort), and process uptime. No external APIs.

import { NextResponse } from "next/server";

import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import { ROOT } from "@/lib/config";
import { loadJobsConfig, reportsList } from "@/lib/scan";
import { jobsWithState, recentRunsFor } from "@/lib/jobs";
import { lockBusy } from "@dodd/jobs";
import { makeLogger } from "@/lib/logger";
import { schedulerRunning } from "@/lib/scheduler-state";
import { cachedSessionList } from "@/lib/data/sessions";

const log = makeLogger("pulse");

const BOOTED_AT = Date.now();
const SESSIONS_TIMEOUT_MS = 8_000;

// ---------- Response shapes ----------
// Field names/values are identical to the JS source; types are added on top of
// the same defensive reads.
interface SchedulerEntry {
  id: string;
  name: string;
  label: string;
  color: string;
  schedule: unknown;
  // --- from RUN-STATE: did this job actually execute? ---
  last_run_at: string | null;
  last_run_status: string | null;
  last_run_degraded: boolean | null;
  runs_30d: number;
  failures_30d: number;
  next_due_at: string | null;
  enabled: boolean | null;
  // --- from REPORTS: what did it write, and has it been read? ---
  last_report_at: string | null;
  last_title: string | null;
  last_reviewed: unknown;
  reports_30d: number;
  unread_30d: number;
}

// One row of the session reader's output (scripts/claude-sessions.cjs) — untrusted JSON, so every field
// is optional/unknown and narrowed at the access site.
interface SessionRow {
  mtime?: unknown;
  cwd?: unknown;
}

interface UsageBuckets {
  total: number;
  spark: { day: string; count: number }[];
  byProject: { proj: string; count: number }[];
}

interface SelfStats {
  pid: number;
  node: string;
  platform: string;
  uptimeMs: number;
  bootedAt: string;
  cwd: string;
  memMB: number;
}

interface FrameworkSignals {
  skillsRoot: string | null;
  pluginCount: number | null;
  skillCount: number | null;
}

// ---------- Scheduler timeline ----------
//
// TWO SOURCES, KEPT SEPARATE ON PURPOSE.
//
// This used to derive "last run" from the mtime of the job's most recent report
// file. That is not when the job ran; it is when a file was last written, and
// the two come apart in both directions:
//
//   - A cache-writer job (oauth-refresh, inbound-fetch) emits no report
//     at all, so it read as "never run" forever and
//     Pulse showed nothing.
//   - Anything that rewrites the files rewrites the apparent run time. Merging
//     the UI-rewrite PR checked out content/ops-runs/ and every claude job then
//     reported a last_run_at inside the same second, because that is when git
//     touched them.
//
// So: execution facts (did it run, when, did it succeed, is it still enabled,
// when is it next due) now come from the run-state DB, which is what run-state
// is for. Report facts (what it wrote, whether that has been read) still come
// from the reports, because that is what reports are for.
//
// Both directions of mismatch are real states worth showing rather than
// collapsing: a job can run and write nothing, and a report can exist with no
// run record — the run-state DB only starts 2026-06-10 and there are reports
// older than that.
function schedulerTimeline(): SchedulerEntry[] {
  const jobs = loadJobsConfig();
  const reports = reportsList();
  const cutoff = Date.now() - 30 * 86_400_000;
  const cutoffIso = new Date(cutoff).toISOString();

  // Run-state can be cold or locked; a dead store must degrade these fields to
  // null, not take down the whole Pulse response.
  let states: ReturnType<typeof jobsWithState> = [];
  try {
    states = jobsWithState();
  } catch (err) {
    log.error("run-state unavailable for scheduler timeline", { error: (err as Error).message });
  }
  const stateById = new Map(states.map((s) => [s.name, s]));

  const out: SchedulerEntry[] = [];
  for (const [id, cfg] of Object.entries(jobs)) {
    const job = reports.filter((r) => r.job === id);
    job.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    const recentReports = job.filter((r) => r.mtime >= cutoff);
    const last = job[0];

    const st = stateById.get(id) ?? null;

    // A generous limit plus a date filter, rather than a new counting method on
    // @dodd/run-state: an hourly job produces ~720 runs in 30 days, so 2000
    // covers the window with room, and the whole table is 97 rows today.
    let runs30 = 0;
    let failures30 = 0;
    try {
      // A run the busy run lock refused ran nothing: it is neither a run nor a failure here, as in last30d.
      const window = recentRunsFor(id).filter((r) => (r.startedAt ?? "") >= cutoffIso && !lockBusy(r));
      runs30 = window.length;
      failures30 = window.filter((r) => r.status === "failed").length;
    } catch (err) {
      log.error("run history unavailable", { job: id, error: (err as Error).message });
    }

    out.push({
      id,
      name: cfg.name,
      label: cfg.label,
      color: cfg.color,
      schedule: cfg.frequency || cfg.cron || null,
      last_run_at: st?.lastRun?.startedAt ?? null,
      last_run_status: st?.lastRun?.status ?? null,
      last_run_degraded: st?.lastRun ? Boolean(st.lastRun.degraded) : null,
      runs_30d: runs30,
      failures_30d: failures30,
      next_due_at: st?.nextDueAt ?? null,
      enabled: st ? st.enabled : null,
      last_report_at: last ? new Date(last.mtime).toISOString() : null,
      last_title: last ? last.title : null,
      last_reviewed: last ? last.reviewed : null,
      reports_30d: recentReports.length,
      unread_30d: recentReports.filter((r) => !r.reviewed).length,
    });
  }
  // Most recently RUN first. Jobs that have never run sort last rather than
  // interleaving on a report timestamp that says nothing about execution.
  out.sort((a, b) => (b.last_run_at || "").localeCompare(a.last_run_at || ""));
  return out;
}

// ---------- Claude usage ----------
function bucketSessions(sessions: unknown): UsageBuckets | null {
  if (!Array.isArray(sessions)) return null;
  const day = 86_400_000;
  const byDay: Record<string, number> = {};
  const byProject: Record<string, number> = {};
  let total = 0;
  for (const raw of sessions) {
    const s = raw as SessionRow;
    const t = s.mtime ? Date.parse(String(s.mtime)) : 0;
    if (!t) continue;
    total++;
    const ageDays = Math.floor((Date.now() - t) / day);
    if (ageDays <= 14) {
      const key = new Date(t).toISOString().slice(0, 10);
      byDay[key] = (byDay[key] || 0) + 1;
    }
    const proj = (typeof s.cwd === "string" ? s.cwd : "").split(/[\\/]/).filter(Boolean).pop() || "?";
    byProject[proj] = (byProject[proj] || 0) + 1;
  }
  // Convert byDay to a chronological 14-day sparkline.
  const spark: { day: string; count: number }[] = [];
  for (let i = 13; i >= 0; i--) {
    const key = new Date(Date.now() - i * day).toISOString().slice(0, 10);
    spark.push({ day: key, count: byDay[key] || 0 });
  }
  const topProjects = Object.entries(byProject)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([proj, count]) => ({ proj, count }));
  return { total, spark, byProject: topProjects };
}

// ---------- Dashboard self stats ----------
function selfStats(): SelfStats {
  const upMs = Date.now() - BOOTED_AT;
  return {
    pid: process.pid,
    node: process.version,
    platform: process.platform,
    uptimeMs: upMs,
    bootedAt: new Date(BOOTED_AT).toISOString(),
    cwd: ROOT,
    memMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
  };
}

// ---------- Framework signals (best-effort, local files only) ----------
function frameworkSignals(): FrameworkSignals {
  // A skill framework's plugins folder (one subfolder per plugin, each with
  // skills/), set by the workspace when it uses one. Unset = no framework panel.
  const configured = process.env.DODD_FRAMEWORK_PLUGINS_DIR?.trim();
  if (!configured) return { skillsRoot: null, pluginCount: null, skillCount: null };
  const skillsRoot = path.resolve(configured);
  let pluginCount: number | null = null;
  let skillCount: number | null = null;
  try {
    if (fs.existsSync(skillsRoot)) {
      const plugins = fs.readdirSync(skillsRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
      pluginCount = plugins.length;
      let skills = 0;
      for (const p of plugins) {
        const sd = path.join(skillsRoot, p.name, "skills");
        if (fs.existsSync(sd)) {
          skills += fs.readdirSync(sd, { withFileTypes: true }).filter((d) => d.isDirectory()).length;
        }
      }
      skillCount = skills;
    }
  } catch (err) {
    log.warn("framework read failed", { error: (err as Error).message });
  }
  return {
    skillsRoot: pluginCount != null ? skillsRoot : null,
    pluginCount,
    skillCount,
  };
}

export async function GET(_req: Request) {
  const t0 = Date.now();
  // The same list (and 30 s cache) the Sessions page reads: Pulse used to
  // start its own reader on every request.
  const sessions = await cachedSessionList(["--limit", "200"], SESSIONS_TIMEOUT_MS).catch(() => null);
  const usage = bucketSessions(sessions);
  return NextResponse.json({
    scheduler: schedulerTimeline(),
    usage,
    self: selfStats(),
    scheduler_running: schedulerRunning(),
    framework: frameworkSignals(),
    generated_at: new Date().toISOString(),
    elapsed_ms: Date.now() - t0,
  });
}
