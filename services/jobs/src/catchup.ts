// Boot-time planning: for each job, decide seed / catchup / handled / disabled.
//
// Catch-up uses cron-parser's prev-fire (in the job's timezone) as the period
// boundary and run-state's isHandledForPeriod (epoch compare) to decide whether
// the last scheduled fire was already handled. An abandoned lease-owned run
// counts as handled because replaying a partially completed job may repeat side effects.
//
// First-boot policy (the anti-stampede): a never-seen job (no jobs_state row) is
// SEEDED forward — next_due_at set, no run — so a cold DB doesn't fire every job
// at once on first boot. Only previously-seen jobs are caught up.

import parser from "cron-parser";
import type { JobConfig } from "@dodd/job-config";
import type { RunStore } from "@dodd/run-state";
import { toCron } from "./derive-cron.ts";
import { shouldSkipWeek } from "./week-rules.ts";

export type PlanReason = "disabled" | "seed" | "catchup" | "handled" | "skip" | "error";

export interface PlanItem {
  job: string;
  reason: PlanReason;
  cron?: string;
  prevFire?: string;
  nextFire?: string;
  detail?: string;
}

/** isEnabled is the caller's effective-enabled check (dodd.config.yaml over the definition default). */
export function planRuns(
  jobs: JobConfig[],
  store: RunStore,
  now: Date,
  isEnabled: (cfg: JobConfig) => boolean,
): PlanItem[] {
  const out: PlanItem[] = [];
  for (const cfg of jobs) {
    if (!isEnabled(cfg)) {
      out.push({ job: cfg.name, reason: "disabled" });
      continue;
    }

    let cron: string;
    try {
      cron = toCron(cfg);
    } catch (e) {
      out.push({ job: cfg.name, reason: "error", detail: (e as Error).message });
      continue;
    }

    let prevFire: string;
    let nextFire: string;
    try {
      prevFire = parser.parseExpression(cron, { currentDate: now, tz: cfg.timezone }).prev().toISOString();
      nextFire = parser.parseExpression(cron, { currentDate: now, tz: cfg.timezone }).next().toISOString();
    } catch (e) {
      out.push({ job: cfg.name, reason: "error", cron, detail: `cron parse: ${(e as Error).message}` });
      continue;
    }

    // never seen -> seed forward, do not catch up
    if (store.getJobState(cfg.name) == null) {
      out.push({ job: cfg.name, reason: "seed", cron, prevFire, nextFire });
      continue;
    }

    if (store.isHandledForPeriod(cfg.name, prevFire)) {
      out.push({ job: cfg.name, reason: "handled", cron, prevFire, nextFire });
    } else if (shouldSkipWeek(cfg, new Date(prevFire))) {
      // biweekly off-week: the missed fire is a deliberate skip, not a catch-up run
      out.push({ job: cfg.name, reason: "skip", cron, prevFire, nextFire });
    } else {
      out.push({ job: cfg.name, reason: "catchup", cron, prevFire, nextFire });
    }
  }
  return out;
}

/** True when a "catchup" item is no missed fire: the due time stored for the job has not come yet, and nothing ran for
 * the passed one. Its schedule was changed, or it was switched on, or the clocks went back and its hour came twice.
 * A missed fire leaves its due time in the past. A failed or refused run is an attempt. A run that was still going when
 * the next fire came also moves the due time on, and that fire was missed. */
export function isNotYetDue(
  store: Pick<RunStore, "getJobState" | "isAttemptedForPeriod" | "recentRuns">,
  item: PlanItem,
  now: Date,
): boolean {
  if (item.reason !== "catchup" || !item.prevFire) return false;
  const due = store.getJobState(item.job)?.nextDueAt;
  if (due == null || Date.parse(due) <= now.getTime() || store.isAttemptedForPeriod(item.job, item.prevFire)) return false;
  const passed = Date.parse(item.prevFire);
  const [last] = store.recentRuns(item.job, 1);
  return !(last && Date.parse(last.startedAt) < passed && (!last.endedAt || Date.parse(last.endedAt) > passed));
}

/** The start of the reason a seed records for the fire that had already passed. */
export const SEED_REASON = "seeded on first start";

/** A run row that is only the seed's record of a passed fire: nothing ran or was missed, so it stays out of the
 * 30-day outcome counts and the activity feed. */
export function isSeedRecord(r: { status?: string; error?: string | null }): boolean {
  return r.status === "skipped" && (r.error ?? "").startsWith(SEED_REASON);
}

/** Seed a never-seen job forward: record the fire that already passed as skipped, then set its next fire, so the
 * next start finds nothing to catch up (a seeded job is "recorded, not run"). A slot missed after the seed is a
 * different slot and still catches up once. The skip goes first: if it fails nothing is recorded and the next plan
 * seeds again; if setNextDue fails after it, the slot is handled and refreshHandledNextDue repairs the due time. */
export function seedForward(store: Pick<RunStore, "setNextDue" | "recordSkip">, item: PlanItem): void {
  if (item.prevFire) {
    store.recordSkip({
      jobName: item.job,
      trigger: "catchup",
      scheduledAt: item.prevFire,
      reason: `${SEED_REASON}; the fire at ${item.prevFire} had already passed`,
    });
  }
  store.setNextDue(item.job, item.nextFire!);
}

/** Repair display metadata only after the effective period is already handled.
 * Never advance an unattempted/failed period: its old due time is evidence the
 * recovery path and the dashboard still need. Planning itself remains read-only. */
export function refreshHandledNextDue(
  store: Pick<RunStore, "getJobState" | "setNextDue">,
  item: PlanItem,
): boolean {
  if (item.reason !== "handled" || !item.nextFire) return false;
  if (store.getJobState(item.job)?.nextDueAt === item.nextFire) return false;
  store.setNextDue(item.job, item.nextFire);
  return true;
}

/** Next fire time (ISO) for a job, in its timezone. */
export function nextFireIso(cfg: JobConfig, now: Date = new Date()): string {
  return parser.parseExpression(toCron(cfg), { currentDate: now, tz: cfg.timezone }).next().toISOString();
}
