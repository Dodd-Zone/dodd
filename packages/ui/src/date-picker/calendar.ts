// Days of the calendar as numbers since 1970, as in time/words.ts: no clock and no zone, so no day ever shifts.
import { dayNumber, isoDay, MONTHS } from '../time/words.ts';

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const pad = (n: number, to = 2) => String(n).padStart(to, '0');
/** A day by its year, month (1 to 12) and date; undefined when there is no such day. */
const dayAt = (year: number, month: number, date: number) => dayNumber(`${pad(year, 4)}-${pad(month)}-${pad(date)}`);
export const parts = (day: number): [year: number, month: number, date: number] => {
  const [y, m, d] = isoDay(day).split('-').map(Number);
  return [y, m, d];
};
const inWeek = (n: number) => ((n % 7) + 7) % 7;
/** 0 for Monday: day 0 was a Thursday. */
export const weekday = (day: number): number => inWeek(day + 3);
/** "Thursday 24 December 2026". */
export const dayName = (day: number): string => {
  const [y, m, d] = parts(day);
  return `${DAY_NAMES[weekday(day)]} ${d} ${MONTH_NAMES[m - 1]} ${y}`;
};

/** The same date some months on, or the last one of a shorter month. */
export function addMonths(day: number, months: number): number {
  const [y, m, d] = parts(day);
  const month = y * 12 + m - 1 + months;
  for (let date = d; date > 27; date -= 1) {
    const found = dayAt(Math.floor(month / 12), (month % 12) + 1, date);
    if (found !== undefined) return found;
  }
  return dayAt(Math.floor(month / 12), (month % 12) + 1, Math.min(d, 27)) ?? day;
}

/** The six weeks that show a month, from a Monday. Always six, so that nothing moves under a pointer that goes through the months. */
export function weeksOf(day: number): number[][] {
  const first = day - parts(day)[2] + 1;
  const start = first - weekday(first);
  return Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, i) => start + week * 7 + i));
}

const month = (word: string): number => (word.length < 3 ? 0 : MONTH_NAMES.findIndex((name) => name.toLowerCase().startsWith(word)) + 1);

/** Without a year it is the first such day from two months ago on: a date is mostly one to come, and "30 Dec" on 2 January is last week. */
function withoutYear(monthOf: number, date: number, today: number): number | undefined {
  const year = parts(today)[0];
  const from = addMonths(today, -2);
  return [year - 1, year, year + 1].flatMap((y) => dayAt(y, monthOf, date) ?? []).find((day) => day >= from);
}

/**
 * The day of a typed text as "2026-12-24", or `null`. Reads "2026-12-24", "24.12.2026", "24/12" (the day comes first), "24 Dec 2027",
 * "Dec 24", "Thu 24 Dec", "today", "tomorrow", "yesterday" and "fri", which is the next one after today.
 */
export function parseDate(text: string, today: number): string | null {
  const t = text.toLowerCase().replace(/^([^·]*)·.*$/, '$1').replace(/[\s,]+/g, ' ').trim().replace(/\.$/, '');
  const near = { yesterday: -1, today: 0, tomorrow: 1 }[t];
  if (near !== undefined) return isoDay(today + near);
  const [first, ...others] = t.split(' ');
  const named = /^[a-z]{3,}\.?$/.test(first) ? DAY_NAMES.findIndex((name) => name.toLowerCase().startsWith(first.replace('.', ''))) : -1;
  if (named >= 0 && !others.length) return isoDay(today + 1 + inWeek(named - weekday(today + 1)));
  const rest = named >= 0 ? others.join(' ') : t;

  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(rest);
  const numbers = /^(\d{1,2})[-/. ](\d{1,2})(?:[-/. ](\d{4}|\d{2}))?$/.exec(rest);
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th|\.)?[- ]?([a-z]{3,})\.?(?:[- ](\d{4}|\d{2}))?$/.exec(rest);
  const monthFirst = /^([a-z]{3,})\.? ?(\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(rest);
  const [y, m, d] = iso ? [iso[1], Number(iso[2]), Number(iso[3])]
    : numbers ? [numbers[3], Number(numbers[2]), Number(numbers[1])]
      : dayFirst ? [dayFirst[3], month(dayFirst[2]), Number(dayFirst[1])]
        : monthFirst ? [monthFirst[3], month(monthFirst[1]), Number(monthFirst[2])] : [undefined, 0, 0];
  if (!m) return null;
  const day = y === undefined ? withoutYear(m, d, today) : dayAt(Number(y) + (y.length === 2 ? 2000 : 0), m, d);
  return day === undefined ? null : isoDay(day);
}

/** The value of a field as a day; undefined for none and for one that is no day of the calendar. */
export const dayOfValue = (value: string): number | undefined => dayNumber(value);
/** "24 Dec", with the year when it is not the one of `today` or when the text alone would be read as another day. */
export function shortDate(day: number, today: number): string {
  const [y, m, d] = parts(day);
  return `${d} ${MONTHS[m - 1]}${y === parts(today)[0] && withoutYear(m, d, today) === day ? '' : ` ${y}`}`;
}
