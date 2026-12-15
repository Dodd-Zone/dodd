// Backfill cost and denied tools for runs recorded before job_runs had the
// cost_usd / denied_tools columns. Every claude run log still holds claude's
// --output-format json envelope between the "--- stdout ---" and
// "--- stderr ---" markers that claude-runner writes, so the numbers can be
// recovered exactly rather than estimated.
//
// Idempotent: only runs whose cost_usd is still null are touched, and a run
// whose log cannot be read or parsed is left null (reported, not guessed).

import { existsSync, readFileSync } from "node:fs";
import { parseClaudeJson } from "@dodd/claude-runner";
import type { RunUsage } from "@dodd/run-state";
import type { JobsService } from "./service.ts";

/** The stdout section of a run log written by claude-runner's writeLog. */
export function stdoutOfLog(text: string): string | null {
  const start = text.indexOf("--- stdout ---\n");
  if (start < 0) return null;
  const from = start + "--- stdout ---\n".length;
  const end = text.lastIndexOf("\n--- stderr ---");
  return (end >= from ? text.slice(from, end) : text.slice(from)).trim();
}

/** Usage recovered from a claude run log, or null when the envelope is not there. */
export function usageFromClaudeLog(text: string): RunUsage | null {
  const out = stdoutOfLog(text);
  if (out == null) return null;
  const j = parseClaudeJson(out);
  if (!j.parsed) return null;
  return { costUsd: j.costUsd, deniedTools: j.denials, sessionId: j.sessionId };
}

export interface BackfillReport {
  examined: number;
  filled: number;
  /** Runs left without a cost, with the reason. */
  skipped: { id: number; job: string; reason: string }[];
  totalUsd: number;
  /** Runs that gained a session id. */
  sessions: number;
}

export function backfillUsage(svc: JobsService, opts: { dry?: boolean } = {}): BackfillReport {
  const runnerOf = new Map(svc.jobs.map((j) => [j.name, j.runner]));
  const report: BackfillReport = { examined: 0, filled: 0, skipped: [], totalUsd: 0, sessions: 0 };
  for (const run of svc.store.runsMissingUsage()) {
    report.examined += 1;
    const runner = runnerOf.get(run.jobName);
    let usage: RunUsage | null = null;
    let reason = "";
    if (runner === "node") {
      // A node run never spawns a model: nothing to recover, nothing spent.
      usage = { costUsd: 0, deniedTools: [] };
    } else if (!run.logPath || !existsSync(run.logPath)) {
      reason = run.logPath ? "log file is gone" : "no log recorded";
    } else {
      const text = readFileSync(run.logPath, "utf8");
      usage = usageFromClaudeLog(text);
      if (!usage && text.startsWith("run preparation failed")) usage = { costUsd: 0, deniedTools: [] };
      if (!usage) reason = runner ? "no result envelope in the log (timed out or crashed?)" : "job no longer defined and no envelope";
    }
    if (!usage) {
      report.skipped.push({ id: run.id, job: run.jobName, reason });
      continue;
    }
    report.filled += 1;
    report.totalUsd += usage.costUsd ?? 0;
    if (!opts.dry) svc.store.setRunUsage(run.id, usage);
  }
  // Second pass: claude runs that already have a cost but predate session_id.
  for (const run of svc.store.recentRunsAll()) {
    if (run.sessionId || run.costUsd == null || runnerOf.get(run.jobName) !== "claude") continue;
    if (!run.logPath || !existsSync(run.logPath)) continue;
    const usage = usageFromClaudeLog(readFileSync(run.logPath, "utf8"));
    if (!usage?.sessionId) continue;
    report.sessions += 1;
    if (!opts.dry) svc.store.setRunUsage(run.id, { costUsd: run.costUsd, deniedTools: run.deniedTools, sessionId: usage.sessionId });
  }
  return report;
}
