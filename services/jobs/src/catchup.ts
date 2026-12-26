// Boot-time planning: for each job, decide seed / catchup / handled / disabled.
//
// Catch-up uses cron-parser's prev-fire (in the job's timezone) as the period
// boundary and run-state's isHandledForPeriod (epoch compare) to decide whether
// the last scheduled fire was already handled. An abandoned lease-owned run
// counts as handled because replaying a partially completed job may repeat side effects.
// So does a time that passed while the job's own scheduled run went on, if that run succeeded.
//
// First-boot policy (the anti-stampede): a never-seen job (no jobs_state row) is
// SEEDED forward — next_due_at set, no run — so a cold DB doesn't fire every job
// at once on first boot. Only previously-seen jobs are caught up.

import { CronExpressionParser } from "cron-parser";
import type { JobConfig } from "@dodd/job-config";
import type { RunRow, RunStore } from "@dodd/run-state";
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

/** Whether this runtime knows the IANA zone. node-cron throws on an unknown one; cron-parser
 *  accepts some, such as UTC+4 and local, so it can't be the judge. */
export function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const MONTHS = ",jan,feb,mar,apr,may,jun,jul,aug,sep,oct,nov,dec".split(",");
const DAYS = "sun,mon,tue,wed,thu,fri,sat".split(",");
const FIELDS: [min: number, max: number, names: string[]][] = [[0, 59, []], [0, 59, []], [0, 23, []], [1, 31, []], [1, 12, MONTHS], [0, 7, DAYS]];

/** A schedule as cron-parser 5 is given it. It refuses a value listed twice, and a full range such as 1-31 is no longer
 *  "any day" to it; version 4 planned both. So a repeated value is listed once and a full range becomes `*`. Every
 *  other field stays as written, a wrong one too, so that the error names what the user typed. `H` is an error, as in
 *  version 4 and node-cron: version 5 reads it as a random value, a new one each time, so a job would always look late. */
export function plannerCron(cron: string): string {
  const fields = cron.trim().split(/\s+/);
  // The names of months and days are taken out first: THU holds an H too.
  if (fields.some((field) => field.replace(/[a-z]{3}/gi, "").includes("H"))) throw new Error("a schedule can't use H (a random value)");
  return fields.map((field, i) => {
    const [min, max, names] = FIELDS[i + 6 - fields.length] ?? [1, 0, []];
    const week = names === DAYS;
    const num = (s: string) => (/\d/.test(s) ? Number(s) : names.indexOf(s));
    const values: number[] = [];
    let sunday = false;
    for (const part of field.toLowerCase().split(",")) {
      const [all, from, to, every = "1"] = /^(?:\*|(\d+|[a-z]{3})(?:-(\d+|[a-z]{3}))?)(?:\/(\d+))?$/.exec(part) ?? [];
      const first = from ? num(from) : min;
      const step = Number(every);
      const last = to ? num(to) : from && !all?.includes("/") ? first : max;
      if (!all || first < min || last > max || first > last || step < 1) return field;
      if (week && last === 7) values.push(0); // 7 is Sunday, like 0
      sunday ||= week && last === 7 && first > 0 && (7 - first) % step > 0; // version 4 planned it for 2-7/2 too
      for (let v = first; v <= last; v += step) if (!week || last < 7 || (v > 0 && first < 7)) values.push(v);
    }
    const once = [...new Set(values)];
    // The week as version 4 counted it: 1-7, not 0-6. And really all seven days: 1-5,1,3,5 lists eight values.
    if (week ? values.length === 8 && new Set(values.map((v) => v % 7)).size === 7 : once.length === max - min + 1) return "*";
    return sunday || once.length < values.length ? once.filter((v) => !week || v < 7).join() : field;
  }).join(" ");
}

/** The fire before or after `now` in the zone, as ISO. Goes through Date, whose toISOString throws on an invalid
 *  time where cron-parser's own returns null. */
function fireIso(dir: "prev" | "next", cron: string, now: Date, tz: string): string {
  return CronExpressionParser.parse(plannerCron(cron), { currentDate: now, tz })[dir]().toDate().toISOString();
}

/** The time passed while this scheduled run of the job went on. Such a time is left out: a job slower than its
 *  interval would else run without a pause. */
export function passedDuring(run: RunRow | null, fireIso: string): boolean {
  const fire = Date.parse(fireIso);
  return !!run?.scheduledAt && !!run.endedAt && Date.parse(run.startedAt) < fire && fire <= Date.parse(run.endedAt);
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

    // The scheduler doesn't register such a job, so it has no fire to catch up either.
    if (!validTimezone(cfg.timezone)) {
      out.push({ job: cfg.name, reason: "error", cron, detail: `unknown time zone '${cfg.timezone}'` });
      continue;
    }

    let prevFire: string;
    let nextFire: string;
    try {
      prevFire = fireIso("prev", cron, now, cfg.timezone);
      nextFire = fireIso("next", cron, now, cfg.timezone);
    } catch (e) {
      out.push({ job: cfg.name, reason: "error", cron, detail: `cron parse: ${(e as Error).message}` });
      continue;
    }

    // never seen -> seed forward, do not catch up
    if (store.getJobState(cfg.name) == null) {
      out.push({ job: cfg.name, reason: "seed", cron, prevFire, nextFire });
      continue;
    }

    // A failed run does not settle such a time: the start tries the job once more. A failed Run now after a successful run does not bring the time back.
    const covered = () => store.recentRuns(cfg.name).some((run) => run.status === "success" && passedDuring(run, prevFire));
    if (store.isHandledForPeriod(cfg.name, prevFire) || covered()) {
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
  return fireIso("next", toCron(cfg), now, cfg.timezone);
}
