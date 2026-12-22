// Sessions per day for the Pulse page's sparkline. Pure.

import { localDate } from "@dodd/tasks/derive";

export interface DayCount {
  day: string;
  count: number;
}

/** How many of `times` (ms) fall on each of the last `days` days of the workspace's calendar, oldest first, today last.
 *  Days are stepped on the calendar, not by 24 hours, so a clock change neither repeats a day nor skips one. */
export function daySpark(times: readonly number[], now: Date = new Date(), days = 14): DayCount[] {
  const counts = new Map<string, number>();
  for (const t of times) {
    const key = localDate(new Date(t));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from({ length: days }, (_, i) => {
    const day = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i), 12));
    return { day, count: counts.get(day) ?? 0 };
  });
}
