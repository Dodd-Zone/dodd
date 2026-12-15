// Biweekly cadence via ISO-week parity. A weekly cron fires every week; jobs that
// are really *biweekly* (pip-review-audit: "every other Friday, even ISO weeks")
// set `runIsoWeeks: even|odd` and the off-weeks are recorded as deliberate SKIPS
// (run-state recordSkip) rather than hollow no-output runs. The skip counts as
// "period handled" so catch-up never re-fires it.
//
// The parity is computed from the fire date as seen in the JOB'S timezone (a fire
// near midnight can fall on a different ISO week in UTC vs Yerevan).

import type { JobConfig } from "@dodd/job-config";
import { localDateInTz } from "./execute.ts";

/** ISO 8601 week number (1-53) for a calendar date. month is 1-12. */
export function isoWeekOf(year: number, month: number, day: number): number {
  // Shift the date to the Thursday of its ISO week, then count weeks from the
  // Thursday of week 1 (the week containing Jan 4, which is always in week 1).
  const d = new Date(Date.UTC(year, month - 1, day));
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  d.setUTCDate(d.getUTCDate() - dow + 3); // -> this week's Thursday
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const firstThuDow = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - firstThuDow + 3); // -> week-1 Thursday
  return 1 + Math.round((d.getTime() - firstThu.getTime()) / (7 * 86_400_000));
}

/** "even" | "odd" parity of the ISO week of `fireDate`, in the given timezone. */
export function isoWeekParity(tz: string, fireDate: Date): "even" | "odd" {
  const [y, m, d] = localDateInTz(tz, fireDate).split("-").map(Number);
  return isoWeekOf(y, m, d) % 2 === 0 ? "even" : "odd";
}

/** True if this fire falls on an off-week for a biweekly job (-> record a skip,
 *  don't run). Jobs without runIsoWeeks always run (returns false). */
export function shouldSkipWeek(cfg: JobConfig, fireDate: Date): boolean {
  if (!cfg.runIsoWeeks) return false;
  return isoWeekParity(cfg.timezone, fireDate) !== cfg.runIsoWeeks;
}
