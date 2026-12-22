import { el, toHtml, type El } from '../markup.ts';
import { NO_TEXT, textOf } from '../text.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { dayOf, isoDay, timeWords, type TimeInput } from '../time/words.ts';

export interface FlowDay {
  /** "2026-12-07". */
  date: string;
  /** Null when that day was not counted: it is marked in the chart, and is not a zero. */
  opened: number | null | undefined;
  closed: number | null | undefined;
}

export interface FlowChartOptions extends Pick<TimeInput, 'now' | 'timeZone'> {
  /** What is counted, for assistive technology: "Tasks opened and closed". */
  label: string;
  /** One a day; the chart is drawn for 14. A day left out between two others, or given twice, has no number. Null when they can't be read. */
  days: readonly FlowDay[] | null | undefined;
  /** The pages that list exactly what is counted, built by the host. */
  openedHref?: string | null;
  closedHref?: string | null;
  loading?: boolean;
  className?: string;
}

const SERIES = ['opened', 'closed'] as const;
const WORD = { opened: 'Opened', closed: 'Closed' } as const;
/** Days further apart than this are a mistake in a date, not a gap to fill. */
const MOST_DAYS = 366;
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

/** The distance between two lines of the axis: a round whole number, three of which hold the highest bar. */
function axisStep(highest: number): number {
  const third = highest / 3;
  if (third <= 1) return 1;
  const power = 10 ** Math.floor(Math.log10(third));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((n) => n * power).find((n) => n >= third)!;
}

/** Every day from the first to the last one given, in order. A query grouped by day leaves out the days on which nothing happened, or gives one twice. */
function everyDay(given: readonly (FlowDay | null | undefined)[], timeZone: string): { days: { day: number; opened?: number; closed?: number }[]; undated: number } {
  const known = new Map<number, FlowDay | undefined>();
  let undated = 0;
  for (const row of given) {
    const day = dayOf(textOf(row?.date), timeZone);
    if (day === undefined) undated += 1;
    else known.set(day, known.has(day) ? undefined : row!);
  }
  const [first, last] = [...known.keys()].reduce(([a, b], day) => [Math.min(a, day), Math.max(b, day)], [Infinity, -Infinity]);
  const length = last - first + 1;
  if (!(length > 0 && length <= MOST_DAYS)) return { days: [], undated };
  return {
    undated,
    days: Array.from({ length }, (_, i) => {
      const row = known.get(first + i);
      return { day: first + i, opened: isCount(row?.opened) ? row.opened : undefined, closed: isCount(row?.closed) ? row.closed : undefined };
    }),
  };
}

/** Parts: head, totals, total, period, legend, entry, swatch, body, axis, plot, line, bar, missing, empty, dates, list (for assistive technology). */
export function flowChartTree({ label, days, openedHref, closedHref, now, timeZone, loading = false, className }: FlowChartOptions): El {
  const given: readonly (FlowDay | null | undefined)[] = !loading && Array.isArray(days) ? Array.from(days) : [];
  const { days: known, undated } = everyDay(given, timeZone);
  const rows = known.map(({ day, ...row }) => ({ ...row, date: timeWords({ value: isoDay(day), now, timeZone, format: 'date' })?.text ?? NO_TEXT }));
  const counts = SERIES.map((name) => rows.map((row) => row[name]).filter(isCount));
  const drawn = counts.some((c) => c.length > 0);
  const step = axisStep(Math.max(0, ...counts.flat()));
  const share = (n: number) => `${Math.round((n / (3 * step)) * 1000) / 10}%`;
  const missing = rows.filter((row) => row.opened === undefined || row.closed === undefined).length;
  const period = [`in ${rows.length} ${rows.length === 1 ? 'day' : 'days'}`, missing && `${missing} without a number`, undated && `${undated} without a date`].filter(Boolean).join(' · ');

  const total = (name: (typeof SERIES)[number], href: unknown): El => {
    const known = counts[SERIES.indexOf(name)];
    const link = isSafeHref(href) && href !== '';
    return el(link ? 'a' : 'span', [...(link ? ([['class', 'dodd-focus'], ['href', href]] as const) : []), ['data-part', 'total'], ['data-series', name]],
      `${WORD[name]} ${known.length ? known.reduce((sum, n) => sum + n, 0) : NO_TEXT}`);
  };
  const bars = rows.flatMap((row, i) => {
    // The middle of the day's place; CSS puts one bar to the left of it and one to the right.
    const x = `${Math.round(((i + 0.5) / rows.length) * 10_000) / 100}%`;
    return SERIES.filter((name) => row[name] !== 0).map((name) => {
      const n = row[name];
      return el('rect', [['data-part', n === undefined ? 'missing' : 'bar'], ['data-series', name], ['x', x], ...(n === undefined ? [] : [['style', `--_share:${share(n)}`] as const])]);
    });
  });
  const line = (y: string) => el('line', [['data-part', 'line'], ['x1', '0'], ['x2', '100%'], ['y1', y], ['y2', y]]);

  return el('div', [['class', className ? `dodd-flow-chart ${className}` : 'dodd-flow-chart'], ['role', 'group'], ['aria-label', textOf(label) || NO_TEXT]], [
    el('div', [['data-part', 'head']], [
      el('span', [['data-part', 'totals']], [
        total('opened', openedHref),
        el('span', [['aria-hidden', 'true']], '·'),
        total('closed', closedHref),
        ...(rows.length ? [el('span', [['data-part', 'period']], period)] : []),
      ]),
      el('span', [['data-part', 'legend'], ['aria-hidden', 'true']], SERIES.map((name) => el('span', [['data-part', 'entry']], [el('span', [['data-part', 'swatch'], ['data-series', name]], []), el('span', [], WORD[name])]))),
    ]),
    el('div', [['data-part', 'body']], drawn
      ? [
          el('span', [['data-part', 'axis'], ['aria-hidden', 'true']], [3, 2, 1, 0].map((n) => el('span', [], String(n * step)))),
          el('span', [['data-part', 'plot']], [el('svg', [['width', '100%'], ['height', '100%'], ['aria-hidden', 'true'], ['focusable', 'false']], [...['0%', '33.33%', '66.67%'].map(line), ...bars])]),
        ]
      : [el('span', [['data-part', 'empty']], loading ? 'Loading…' : Array.isArray(days) && given.length === 0 ? 'No history yet' : 'Numbers unavailable')]),
    el('div', [['data-part', 'dates'], ['aria-hidden', 'true']], (drawn ? [rows[0], ...rows.slice(1).slice(-1)] : []).map((row) => el('span', [], row.date))),
    ...(drawn ? [el('ol', [['data-part', 'list'], ['role', 'list']], rows.map((row) => el('li', [], `${row.date}: ${SERIES.map((name) => `${name} ${row[name] ?? 'unknown'}`).join(', ')}`)))] : []),
  ]);
}

/** The chart as plain HTML for the View Kit; pair it with flow-chart.css and focus.css. */
export function flowChartHtml(options: FlowChartOptions): string {
  return toHtml(flowChartTree(options));
}
