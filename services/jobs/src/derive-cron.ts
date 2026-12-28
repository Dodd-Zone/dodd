// Derive a 5-field cron expression from a job's schedule fields. An explicit
// `cron:` always wins (e.g. pip-review-audit's biweekly). Otherwise derive from
// frequency + time (+ day_of_week for weekly). The SAME derived string feeds
// both node-cron (scheduling) and cron-parser (prev-fire for catch-up) so "when
// it fires" and "when it should have fired" can never disagree.

import type { JobConfig } from "@dodd/job-config";

const DOW: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

export function parseTime(t: string | undefined): { hour: number | null; minute: number } {
  if (!t) throw new Error("a time is required to derive a cron expression");
  const m = t.match(/^(\d{1,2})?:(\d{2})$/);
  if (!m) throw new Error(`unrecognized time '${t}' (expected HH:MM or :MM)`);
  const hour = m[1] !== undefined ? parseInt(m[1], 10) : null;
  const minute = parseInt(m[2], 10);
  // Range-check here so a bad time fails with a clear message rather than
  // producing an out-of-range cron that cron-parser/node-cron rejects opaquely.
  if (hour !== null && (hour < 0 || hour > 23)) throw new Error(`hour out of range in time '${t}' (0-23)`);
  if (minute < 0 || minute > 59) throw new Error(`minute out of range in time '${t}' (0-59)`);
  return { hour, minute };
}

export function toCron(cfg: JobConfig): string {
  if (cfg.cron) return cfg.cron.trim();
  const freq = cfg.frequency.toLowerCase();
  // Before the time is read: for such a job a missing time is not what is wrong.
  if (!/^(hourly|daily|weekly)/.test(freq)) {
    throw new Error(
      `cannot derive cron for job '${cfg.name}' (frequency '${cfg.frequency}'); set an explicit cron: in its config.yaml`,
    );
  }
  const { hour, minute } = parseTime(cfg.time);

  if (freq.startsWith("hourly")) return `${minute} * * * *`;

  if (freq.startsWith("daily")) {
    if (hour === null) throw new Error(`daily job '${cfg.name}' needs an HH:MM time, got '${cfg.time}'`);
    return `${minute} ${hour} * * *`;
  }

  if (hour === null) throw new Error(`weekly job '${cfg.name}' needs an HH:MM time, got '${cfg.time}'`);
  const dow = DOW[(cfg.day_of_week ?? "").toLowerCase()];
  if (dow === undefined) {
    throw new Error(`weekly job '${cfg.name}' needs a valid day_of_week, got '${cfg.day_of_week}'`);
  }
  return `${minute} ${hour} * * ${dow}`;
}
