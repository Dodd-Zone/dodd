import { NextResponse } from "next/server";
import { loadJobsConfig, reportsList } from "@/lib/scan";
import { jobsWithState } from "@/lib/jobs";
import type { JobWithState } from "@dodd/jobs";
import { listPacks } from "@/lib/data/packs";
import { sourceForDir, type JobSource } from "@/lib/job-groups";

// Per-job summary for the Library sidebar AND the Pulse health view — ONE merged
// endpoint (architecture/plan §4). The base is byte-identical to the legacy
// Express GET /api/jobs (job display metadata + report total/unread counts); the
// run-state from @dodd/jobs (last run / next due / enabled / cron / degraded)
// is attached per-job as `state`. The Library ignores `state`; Pulse reads it.
// Run-state is best-effort: if the store is cold/unavailable, state stays null
// and the report-counts half still serves the Library.
interface JobRow {
  id: string;
  name: string;
  label: string;
  color: string;
  total: number;
  unread: number;
  state: JobWithState | null;
  invalid?: string;
  // A content/ops-runs/ folder with no job definition behind it (e.g. left by a
  // rename). The Library still counts its reports; Pulse lists it apart.
  orphan?: true;
  /** The core or the pack the definition was loaded from. */
  source?: JobSource;
}

export async function GET() {
  const config = loadJobsConfig();
  const reports = reportsList();
  const seen = new Map<string, JobRow>();

  for (const [jobId, cfg] of Object.entries(config)) {
    seen.set(jobId, {
      id: jobId,
      name: String(cfg.name),
      label: String(cfg.label),
      color: String(cfg.color),
      total: 0,
      unread: 0,
      state: null,
      ...(cfg.invalid ? { invalid: cfg.invalid } : {}),
    });
  }
  for (const r of reports) {
    if (!seen.has(r.job)) {
      seen.set(r.job, {
        id: r.job,
        name: r.job,
        label: r.job.slice(0, 2).toUpperCase(),
        color: "#64748b",
        total: 0,
        unread: 0,
        state: null,
        orphan: true,
      });
    }
    const j = seen.get(r.job)!;
    j.total += 1;
    if (!r.reviewed) j.unread += 1;
  }

  // attach run-state (best-effort — keyed by job name, which equals the def folder)
  try {
    const stateByName = new Map(jobsWithState().map((s) => [s.name, s]));
    for (const row of seen.values()) {
      row.state = stateByName.get(row.id) ?? stateByName.get(row.name) ?? null;
    }
  } catch {
    /* run-state DB unavailable -> leave state null; Library still works */
  }

  // Where each definition was found: the core or a pack (System > Jobs sections).
  let packs: { id: string; label: string; dir: string }[] = [];
  try {
    packs = listPacks().map((p) => ({ id: p.id, label: p.label, dir: p.dir }));
  } catch {
    /* a broken pack never breaks the job list: everything files under the core */
  }
  for (const row of seen.values()) {
    const defDir = config[row.id]?.defDir;
    row.source = sourceForDir(typeof defDir === "string" ? defDir : null, packs);
  }

  return NextResponse.json([...seen.values()].sort((a, b) => a.name.localeCompare(b.name)));
}
