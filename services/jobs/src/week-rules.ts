// Every other week. A weekly cron fires every week; a job that is really biweekly sets `runIsoWeeks: even|odd`, and its
// off-weeks are recorded as deliberate SKIPS (run-state recordSkip) rather than hollow no-output runs. The skip counts as
// "period handled" so catch-up never re-fires it.
//
// The weeks are counted on from a fixed Monday, not by their number in the year: after a year with 53 weeks, such as 2026, an
// odd week follows an odd one. From 2021 to 2026 the count agrees with the ISO number, so no job changed its rhythm.
//
// The day is the one of the JOB'S timezone (a fire near midnight can fall on a different week in UTC vs Yerevan).

import type { JobConfig } from "@dodd/job-config";
import { localDateInTz } from "./execute.ts";

const ODD_MONDAY = Date.UTC(2025, 11, 29); // ISO week 1 of 2026
const WEEK_MS = 7 * 86_400_000;

/** True if this fire falls on an off-week for a biweekly job (-> record a skip,
 *  don't run). Jobs without runIsoWeeks always run (returns false). */
export function shouldSkipWeek(cfg: JobConfig, fireDate: Date): boolean {
  if (!cfg.runIsoWeeks) return false;
  const weeks = Math.floor((Date.parse(localDateInTz(cfg.timezone, fireDate)) - ODD_MONDAY) / WEEK_MS);
  return (weeks % 2 === 0 ? "odd" : "even") !== cfg.runIsoWeeks;
}
