// A schedule as somebody edits it, and as a cron expression of five parts. Pure: no clock and no zone of its own.
import { DAY_NAMES } from '../date-picker/calendar.ts';

export type Mode = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'custom';

export interface Draft {
  mode: Mode;
  /** "14:00". */
  time: string;
  /** Of the hour, as it is typed. */
  minute: string;
  /** 0 for Monday. */
  days: readonly number[];
  /** The expression as it is typed. */
  custom: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const numberIn = (text: string, most: number): number | undefined => (/^\d{1,2}$/.test(text) && Number(text) <= most ? Number(text) : undefined);

/** The days of "1", "1,3" or "1-5", Monday first; undefined for anything else. Cron counts from Sunday, which is 0 and 7. */
function daysOf(field: string): number[] | undefined {
  const days = new Set<number>();
  for (const part of field.split(',')) {
    const found = /^([0-7])(?:-([0-7]))?$/.exec(part);
    if (!found) return undefined;
    const from = Number(found[1]);
    const to = Number(found[2] ?? from);
    if (from > to) return undefined;
    for (let day = from; day <= to; day += 1) days.add((day + 6) % 7);
  }
  return Array.from(days).sort((a, b) => a - b);
}

/** Reads an expression back into the choices that make it. One that they can't make is `custom`, as it is. */
export function draftOf(cron: string): Draft {
  const draft: Draft = { mode: 'custom', time: '09:00', minute: '0', days: [0], custom: cron };
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return draft;
  const [min, hr, dayOfMonth, month, week] = fields;
  const minute = numberIn(min, 59);
  if (minute === undefined || dayOfMonth !== '*' || month !== '*') return draft;
  if (hr === '*') return week === '*' ? { ...draft, mode: 'hourly', minute: String(minute) } : draft;
  const hour = numberIn(hr, 23);
  if (hour === undefined) return draft;
  const time = `${pad(hour)}:${pad(minute)}`;
  if (week === '*') return { ...draft, mode: 'daily', time };
  if (week === '1-5') return { ...draft, mode: 'weekdays', time };
  const days = daysOf(week);
  return days ? { ...draft, mode: 'weekly', time, days } : draft;
}

/** What keeps a draft from being a schedule. */
export function problemOf({ mode, time, minute, days, custom }: Draft): string | undefined {
  if (mode === 'custom') return custom.trim() ? undefined : 'Write a cron expression, such as 0 9 * * 1.';
  if (mode === 'hourly') return numberIn(minute.trim(), 59) === undefined ? 'Write a minute from 0 to 59.' : undefined;
  if (!time) return 'Choose a time.';
  return mode === 'weekly' && !days.length ? 'Choose at least one day.' : undefined;
}

/** The expression of a draft without a problem. */
export function cronOf({ mode, time, minute, days, custom }: Draft): string {
  if (mode === 'custom') return custom.trim();
  if (mode === 'hourly') return `${Number(minute)} * * * *`;
  const [hour, min] = time.split(':').map(Number);
  const chosen = days.length === 7 ? '*' : days.map((day) => (day + 1) % 7).sort((a, b) => a - b).join();
  const week = mode === 'daily' ? '*' : mode === 'weekdays' ? '1-5' : chosen;
  return `${min} ${hour} * * ${week}`;
}

const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** A draft in words, for a line of its own ("Mondays at 14:00") and for a sentence ("every Monday at 14:00"). Nothing for `custom`. */
export function wordsOf({ mode, time, minute, days }: Draft): { line: string; sentence: string } | undefined {
  if (mode === 'custom') return undefined;
  if (mode === 'hourly') {
    const past = Number(minute) ? ` at :${minute.trim().padStart(2, '0').slice(-2)}` : '';
    return { line: `Hourly${past}`, sentence: `every hour${past},` };
  }
  if (mode === 'daily' || (mode === 'weekly' && days.length === 7)) return { line: `Daily at ${time}`, sentence: `every day at ${time}` };
  if (mode === 'weekdays') return { line: `Weekdays at ${time}`, sentence: `Monday to Friday at ${time}` };
  const names = days.map((day) => DAY_NAMES[day]);
  return { line: `${listed(names.map((name) => `${name}s`))} at ${time}`, sentence: `every ${listed(names)} at ${time}` };
}

/** The clock that a schedule goes by: "local time (UTC+4)", "Berlin time (UTC+1)", "UTC". The offset is the one at `now`. */
export function zoneWords(timezone: string, local: string | undefined, now: Date | string | number): string {
  if (!timezone) return 'in an unknown time zone';
  const city = timezone.slice(timezone.lastIndexOf('/') + 1).replaceAll('_', ' ');
  const name = timezone === local ? 'local time' : `${city} time`;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'shortOffset' }).formatToParts(new Date(now));
    const offset = parts.find((p) => p.type === 'timeZoneName')?.value.replace('GMT', 'UTC').replace(/\+0$/, '');
    return city === 'UTC' && timezone !== local ? 'UTC' : `${name} (${offset})`;
  } catch {
    return name; // a zone that this machine does not know, or no moment
  }
}
