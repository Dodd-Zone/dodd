import { el, toHtml, type El } from '../markup.ts';
import { textOf } from '../text.ts';

/** `neutral` is grey; `muted` is for numbers that are out of date. */
export const SPARK_TONES = ['neutral', 'amber', 'emerald', 'blue', 'coral', 'muted'] as const;
export type SparkTone = (typeof SPARK_TONES)[number];

export interface SparklineOptions {
  /** One number a day, oldest first. A day without a number (null) leaves a gap. */
  values: readonly (number | null | undefined)[] | null | undefined;
  /** What the numbers count, for assistive technology. */
  label?: string;
  tone?: SparkTone;
  loading?: boolean;
  className?: string;
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Whether there is anything to draw. */
export const hasValues = (values: SparklineOptions['values']): boolean => Array.isArray(values) && values.some(isNumber);

/**
 * The line and its end dot in a 100 by 100 box that CSS stretches. A flat line of zeros lies on the floor, any other flat line in
 * the middle. A stretch of one day is a dot: a line of no length with round ends, which stays round when the box is stretched.
 */
function paths(values: readonly unknown[]): { line: string; dots: string; end: string } {
  const numbers = values.filter(isNumber);
  const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
  const round = (n: number) => Math.round(n * 10) / 10;
  const x = (i: number) => (values.length === 1 ? 100 : round((i / (values.length - 1)) * 100));
  // As shares of the largest one: the distance between two huge numbers is not a number any more, and between two tiny ones it is 0.
  const top = Math.max(Math.abs(low), Math.abs(high));
  const y = (v: number) => (low === high ? (low === 0 ? 100 : 50) : round(100 - ((v / top - low / top) / (high / top - low / top)) * 100));
  let line = '';
  let dots = '';
  let end = '';
  values.forEach((v, i) => {
    if (!isNumber(v)) return;
    end = `M${x(i)} ${y(v)}h0`;
    line += isNumber(values[i - 1]) ? `L${x(i)} ${y(v)}` : end;
    if (!isNumber(values[i - 1]) && !isNumber(values[i + 1])) dots += end;
  });
  return { line, dots: dots.endsWith(end) ? dots.slice(0, -end.length) : dots, end };
}

/** Its text equivalent: "Done, last 14 days: lowest 1, highest 5, latest 2 (3 days old), 4 days without a number". Parts: line, dot, end, empty. */
export function sparklineTree({ values, label, tone = 'neutral', loading = false, className }: SparklineOptions): El {
  if (!SPARK_TONES.includes(tone)) throw new Error(`unknown sparkline tone: ${String(tone)}`);
  const root = (attrs: [string, string][], children: El[]) =>
    el('span', [['class', className ? `dodd-sparkline ${className}` : 'dodd-sparkline'], ['data-tone', tone], ...attrs], children);
  if (loading || !values || !hasValues(values)) return root([], [el('span', [['data-part', 'empty']], loading ? 'Loading…' : 'No history yet')]);
  const numbers = values.filter(isNumber);
  const count = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const days = `last ${values.length === 1 ? 'day' : count(values.length)}`;
  const old = [...values].reverse().findIndex(isNumber);
  const missing = values.length - numbers.length;
  const name = textOf(label);
  const text = `${name ? `${name}, ${days}` : `L${days.slice(1)}`}: lowest ${Math.min(...numbers)}, highest ${Math.max(...numbers)}, latest ${numbers.at(-1)}${old ? ` (${count(old)} old)` : ''}${missing ? `, ${count(missing)} without a number` : ''}`;
  const { line, dots, end } = paths(values);
  return root(
    [['role', 'img'], ['aria-label', text]],
    [
      el('svg', [['viewBox', '0 0 100 100'], ['preserveAspectRatio', 'none'], ['aria-hidden', 'true'], ['focusable', 'false']], [
        el('path', [['data-part', 'line'], ['d', line]]),
        ...(dots ? [el('path', [['data-part', 'dot'], ['d', dots]])] : []),
        el('path', [['data-part', 'end'], ['d', end]]),
      ]),
    ],
  );
}

/** The sparkline as plain HTML for the View Kit; pair it with sparkline.css. */
export function sparklineHtml(options: SparklineOptions): string {
  return toHtml(sparklineTree(options));
}
