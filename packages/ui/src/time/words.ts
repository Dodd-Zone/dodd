// The words for a moment or a day, seen from `now` in one time zone. Pure: no clock and no zone of its own.

/**
 * `relative` "3h ago", "in 3 days"; `ago` the same for what has happened, never "in …"; `due` "Today", "3 days overdue", "2h overdue"; `agenda` "Tomorrow", "Wed 23 Dec"; `date` "24 Dec";
 * `clock` "tomorrow 03:00", "28 Dec 08:00", and "in 18 min" for what is less than an hour ahead; `waited` "waited 2 days".
 */
export const TIME_FORMATS = ['relative', 'ago', 'due', 'agenda', 'date', 'clock', 'time', 'waited'] as const;
export type TimeFormat = (typeof TIME_FORMATS)[number];

export interface TimeInput {
  /** A plain date, "2026-12-24", which is that day in every zone; or a moment: a Date, epoch milliseconds, or an ISO string with its offset, also as git prints it (+0400). */
  value: Date | string | number | null | undefined;
  /** The current moment, from the host. */
  now: Date | string | number;
  /** The zone whose days and clock are shown, such as "Asia/Yerevan". */
  timeZone: string;
  format?: TimeFormat;
}

export interface TimeWords {
  text: string;
  /** The whole date, with the clock time for a moment: "24 Dec 2026, 14:05". */
  exact: string;
  /** For `<time datetime>`. */
  dateTime: string;
  /** `attention`: overdue, or tomorrow in an agenda. */
  tone: 'normal' | 'muted' | 'attention';
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
/** How far ahead of `now` something that has happened may lie: two clocks never quite agree. */
const SKEW = 5 * MINUTE;
const FIRST = Date.UTC(1000, 0, 2);
const LAST = Date.UTC(9999, 11, 30);

/** A day of the calendar, as its number since 1970, and for a moment also when it is. */
interface Point {
  day: number;
  at?: number;
  clock?: string;
}

const zones = new Map<string, Intl.DateTimeFormat>();
function zoneFormat(timeZone: string): Intl.DateTimeFormat | undefined {
  // Without a zone Intl takes the machine's, and the server and the browser would say different things.
  if (typeof timeZone !== 'string') return undefined;
  let format = zones.get(timeZone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch {
      return undefined;
    }
    zones.set(timeZone, format);
  }
  return format;
}

/** The day number of "2026-12-24", or undefined when there is no such day (30 February, year 0001). */
export function dayNumber(date: string): number | undefined {
  const ms = /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === date ? ms / DAY : undefined;
}

/** Epoch milliseconds. A string without an offset is refused: its moment would depend on the machine that reads it. */
function instant(value: unknown): number | undefined {
  let ms = NaN;
  if (value instanceof Date) ms = value.getTime();
  else if (typeof value === 'number') ms = value;
  else if (typeof value === 'string') {
    const iso = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?) ?(Z|[+-]\d{2}:?\d{2})$/.exec(value.trim());
    if (iso && dayNumber(iso[1]) !== undefined) ms = Date.parse(`${iso[1]}T${iso[2]}${iso[3].replace(/(\d\d)(\d\d)$/, '$1:$2')}`);
  }
  return ms >= FIRST && ms <= LAST ? ms : undefined;
}

function point(value: unknown, timeZone: string): Point | undefined {
  const day = typeof value === 'string' ? dayNumber(value.trim()) : undefined;
  if (day !== undefined) return { day };
  const at = instant(value);
  const format = at === undefined ? undefined : zoneFormat(timeZone);
  if (at === undefined || !format) return undefined;
  const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, x.value]));
  return { day: dayNumber(`${p.year}-${p.month}-${p.day}`)!, at, clock: `${p.hour}:${p.minute}` };
}

/** The day of the calendar a date or a moment falls on, as its number since 1970; undefined when it can't be read. */
export const dayOf = (value: unknown, timeZone: string): number | undefined => point(value, timeZone)?.day;
/** That number as "2026-12-24". */
export const isoDay = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** Two weeks are counted in days, then in weeks, months and years, always the whole ones that have passed. */
function days(n: number): string {
  if (n < 14) return count(n, 'day');
  if (n < 30) return count(Math.floor(n / 7), 'week');
  return n < 365 ? count(Math.floor(n / 30), 'month') : count(Math.floor(n / 365), 'year');
}

/** "18 min" or "3h" for less than 24 hours, and for a longer stretch inside one 25-hour day; undefined when days count. */
function hours(minutes: number, dayDistance: number): string | undefined {
  if (minutes < 60) return `${minutes} min`;
  return minutes < 1440 || dayDistance === 0 ? `${Math.floor(minutes / 60)}h` : undefined;
}

function date(day: number, today: number, { weekday = false, year = false } = {}): string {
  const d = new Date(day * DAY);
  const sameYear = d.getUTCFullYear() === new Date(today * DAY).getUTCFullYear();
  return `${weekday ? `${WEEKDAYS[d.getUTCDay()]} ` : ''}${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${sameYear && !year ? '' : ` ${d.getUTCFullYear()}`}`;
}

/** "today", "tomorrow", "yesterday", or undefined for any other day. */
const nearDay = (distance: number): string | undefined => ['yesterday', 'today', 'tomorrow'][distance + 1];

function relative(distance: number, minutes: number | undefined): string {
  const passed = minutes === undefined ? undefined : hours(Math.abs(minutes), distance);
  if (minutes === 0) return 'just now';
  if (passed) return minutes! < 0 ? `${passed} ago` : `in ${passed}`;
  return nearDay(distance) ?? (distance < 0 ? `${days(-distance)} ago` : `in ${days(distance)}`);
}

/** How long something has run: "12 min", "3h"; undefined for less than a minute or an unreadable moment. */
export function elapsed(from: TimeInput['value'], now: TimeInput['now']): string | undefined {
  const [start, end] = [instant(from), instant(now)];
  const minutes = start === undefined || end === undefined ? 0 : Math.floor((end - start) / MINUTE);
  return minutes > 0 ? hours(minutes, 0) : undefined;
}

/** Whole minutes since a moment; 0 for one just ahead, as two clocks never quite agree. Undefined for a plain date, further ahead, or when either can't be read. */
export function minutesSince(value: TimeInput['value'], now: TimeInput['now']): number | undefined {
  const [then, end] = [instant(value), instant(now)];
  return then === undefined || end === undefined || then - end > SKEW ? undefined : Math.max(0, Math.floor((end - then) / MINUTE));
}

/** The words for a time, or undefined when the value, `now` or the zone cannot be read, or when `ago` or `waited` lies ahead. */
export function timeWords({ value, now, timeZone, format = 'relative' }: TimeInput): TimeWords | undefined {
  if (!TIME_FORMATS.includes(format)) throw new Error(`unknown time format: ${String(format)}`);
  const then = point(value, timeZone);
  const today = instant(now) === undefined ? undefined : point(now, timeZone);
  if (!then || !today) return undefined;
  const distance = then.day - today.day;
  const ms = then.at === undefined ? undefined : then.at - today.at!;
  // Minutes ahead are rounded up and minutes behind down, so neither says more has passed than has.
  const minutes = ms === undefined ? undefined : ms > 0 ? Math.ceil(ms / MINUTE) : -Math.floor(-ms / MINUTE) || 0;
  if ((format === 'ago' || format === 'waited') && (ms === undefined ? distance > 0 : ms > SKEW)) return undefined;
  const capital = (word: string) => word[0].toUpperCase() + word.slice(1);

  let text: string;
  let tone: TimeWords['tone'] = 'normal';
  if ((format === 'due' || format === 'agenda') && (ms === undefined ? distance < 0 : ms < 0)) {
    const passed = minutes === undefined ? undefined : hours(Math.max(1, -minutes), distance);
    [text, tone] = [`${passed ?? count(-distance, 'day')} overdue`, 'attention'];
  } else if (format === 'due') {
    text = distance < 2 ? capital(nearDay(distance)!) : `in ${days(distance)}`;
  } else if (format === 'agenda') {
    text = distance < 2 ? capital(nearDay(distance)!) : date(then.day, today.day, { weekday: true });
    if (distance === 1) tone = 'attention';
  } else if (format === 'date') {
    text = date(then.day, today.day);
  } else if (format === 'clock') {
    const soon = minutes !== undefined && minutes > 0 && minutes < 60;
    text = soon ? `in ${minutes} min` : [nearDay(distance) ?? date(then.day, today.day), then.clock].filter(Boolean).join(' ');
  } else if (format === 'time') {
    text = then.clock ?? date(then.day, today.day);
  } else if (format === 'waited') {
    const passed = minutes === undefined ? undefined : hours(Math.max(1, -minutes), distance);
    [text, tone] = [`waited ${passed ?? (distance < 0 ? count(-distance, 'day') : 'less than a day')}`, 'muted'];
  } else {
    text = relative(distance, format === 'ago' && ms !== undefined && ms > 0 ? 0 : minutes);
  }
  return {
    text,
    exact: [date(then.day, today.day, { year: true }), then.clock].filter(Boolean).join(', '),
    dateTime: then.at === undefined ? isoDay(then.day) : new Date(then.at).toISOString(),
    tone,
  };
}
