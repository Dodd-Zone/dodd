// A job's schedule in words, at the time it is where the workspace is, so that it agrees with the next run beside it. Schedules are
// kept as a time and a named zone (jobs.<name>.timezone); nothing here changes them. Pure; pinned by scripts/jobs-list.selftest.ts.

import { cronDays, describeCron } from "@/lib/format/display";
import type { JobState } from "@/lib/types";

/** What a schedule's words need. The scheduler may not know the job, and so its timezone, yet. */
type ScheduleState = Pick<JobState, "cron" | "nextDueAt"> & { timezone?: string };
import { validZone, zoneOffsetMinutes } from "@/lib/zone-time";

/** A cron expression, `minutes` later on the clock. Null where that has no expression of the same kind, such as the last day of a month. */
export function shiftCron(cron: string, minutes: number): string | null {
  const [min, hour, dom, mon, dow, ...rest] = cron.trim().split(/\s+/);
  if (!dow || rest.length) return null;
  if (!minutes) return cron;
  const everyDay = dom === "*" && mon === "*" && dow === "*";
  // Whole hours later, what runs every hour or every few hours is told by the same words; what runs every few minutes always is.
  if (everyDay && /^\*/.test(hour!) && (minutes % 60 === 0 || /^\*/.test(min!))) return cron;
  if (!/^\d+$/.test(min!) || !/^\d+$/.test(hour!)) return null;
  const at = Number(hour) * 60 + Number(min) + minutes;
  const later = Math.floor(at / 1440);
  const clock = `${((at % 60) + 60) % 60} ${Math.floor(at / 60) - later * 24}`;
  if (!later || everyDay) return `${clock} ${dom} ${mon} ${dow}`;
  const days = dom === "*" && mon === "*" ? cronDays(dow) : null;
  return days ? `${clock} * * ${days.map((d) => (d + later + 7) % 7).sort((a, b) => a - b).join()}` : null;
}

/** "Daily at 07:00". Where the time can't be told in the workspace's zone, it is the job's own, with its zone. */
export function scheduleWords(st: ScheduleState | null | undefined, timeZone: string | undefined, now: number): string | null {
  if (!st?.cron) return null;
  const own = validZone(st.timezone);
  const due = Date.parse(st.nextDueAt ?? "");
  const at = new Date(due > now ? due : now);
  const minutes = own ? zoneOffsetMinutes(at, timeZone) - zoneOffsetMinutes(at, own) : 0;
  const here = shiftCron(st.cron, minutes);
  const words = here && describeCron(here);
  return words || `${describeCron(st.cron) ?? st.cron}${minutes ? ` (${st.timezone})` : ""}`;
}

/** "23:00 UTC · 03:00 your time": the time of a schedule on the job's own clock, in UTC and where the workspace is; each once. Null where it has no
 *  one time of the day, such as every 15 minutes. */
export function clockWords(st: ScheduleState, timeZone: string | undefined, now: number): string | null {
  const [min = "", hour = "", ...rest] = st.cron?.trim().split(/\s+/) ?? [];
  const own = validZone(st.timezone);
  if (!own || rest.length !== 3 || !/^\d+$/.test(min) || !/^\d+$/.test(hour)) return null;
  const due = Date.parse(st.nextDueAt ?? "");
  const at = new Date(due > now ? due : now);
  const utc = Number(hour) * 60 + Number(min) - zoneOffsetMinutes(at, own);
  const clock = (zone: string | undefined) => {
    const m = (((utc + zoneOffsetMinutes(at, zone)) % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  };
  const elsewhere = own !== "UTC" && own !== timeZone ? [`${clock(own)} ${own}`] : [];
  return [...elsewhere, `${clock("UTC")} UTC`, ...(timeZone === "UTC" ? [] : [`${clock(timeZone)} your time`])].join(" · ");
}

/** "Would run daily at 07:00": the schedule of a job that is off. */
export const wouldRun = (words: string): string => `Would run ${/^(Every|Hourly|Daily|Weekdays|Monthly|Twice)/.test(words) ? words[0]!.toLowerCase() + words.slice(1) : words}`;
