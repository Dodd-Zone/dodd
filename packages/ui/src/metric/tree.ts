import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import { hasValues, sparklineTree, type SparklineOptions } from '../sparkline/tree.ts';
import { NO_TEXT, textOf } from '../text.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { timeWords, type TimeInput } from '../time/words.ts';

/** The props with a fixed set of values; any other one is a mistake of the host. */
const FIXED = { tone: ['neutral', 'amber', 'emerald', 'blue', 'coral'], better: ['up', 'down'], layout: ['card', 'line'] } as const;

export interface MetricOptions {
  label: string;
  /** The number, or a short text such as "64%". Missing or unreadable: "–", never 0. */
  value: number | string | null | undefined;
  /** The page that lists exactly what is counted, built by the host. The whole metric is this one link. */
  href: string | null | undefined;
  /** What the number means now, decided by the host: `amber` needs attention, `emerald` good, `coral` failing, `blue` a plain fact. */
  tone?: (typeof FIXED.tone)[number];
  change?: {
    /** 2 for two more, -3 for three fewer. */
    by: number;
    /** "since yesterday". */
    since: string;
  };
  /** Which way is good. The change is then called better or worse, and `down` also shows "lower is better". */
  better?: (typeof FIXED.better)[number];
  note?: string | null;
  history?: SparklineOptions['values'];
  /** The number is out of date: when it was last read. */
  stale?: TimeInput | null;
  loading?: boolean;
  /** `line` is a plain linked count. Left out: a card when there is a change or a history, else a line. A line draws no history. */
  layout?: (typeof FIXED.layout)[number];
  className?: string;
}

/** Parts: label, figure, value, trend, since, spoken (for assistive technology), state, note. */
export function metricTree({ label, value, href, tone = 'neutral', change, better, note, history, stale, loading = false, layout, className }: MetricOptions): El {
  for (const [prop, given] of Object.entries({ tone, better, layout })) {
    if (given !== undefined && !(FIXED[prop as keyof typeof FIXED] as readonly unknown[]).includes(given)) throw new Error(`unknown metric ${prop}: ${String(given)}`);
  }
  const known = !loading && (typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && value.trim() !== '');
  const moved = change && Number.isFinite(change.by) ? change : undefined;
  const line = (layout ?? (moved || hasValues(history) || loading ? 'card' : 'line')) === 'line';
  const read = stale && timeWords({ ...stale, format: 'ago' });
  const state = loading ? 'loading' : !known ? 'unavailable' : stale ? 'stale' : 'ok';
  const words = {
    loading: 'Loading…',
    unavailable: 'unavailable',
    stale: `${read ? `updated ${read.text}` : 'update time unknown'} · stale`,
    ok: line && !moved && !hasValues(history) ? 'no history yet' : '',
  }[state];

  // Room for the line, also while there is no number to draw it for: the card keeps its size and its places.
  const room = !line && (hasValues(history) || (loading && layout !== 'card'));

  const trend: El[] = [];
  if (state === 'ok' && moved) {
    const { by } = moved;
    const since = textOf(moved.since);
    const verdict = by === 0 || !better ? '' : by > 0 === (better === 'up') ? ', better' : ', worse';
    trend.push(
      el('span', [['data-part', 'trend'], ['aria-hidden', 'true']], [
        ...(by === 0 ? [] : [iconTree(by > 0 ? 'trending-up' : 'trending-down')]),
        el('span', [], by === 0 ? 'no change' : String(Math.abs(by))),
        el('span', [['data-part', 'since']], since),
      ]),
      el('span', [['data-part', 'spoken']], `${by === 0 ? 'no change' : `${by > 0 ? 'up' : 'down'} ${Math.abs(by)}`} ${since}${verdict}`),
    );
  }
  const below = [better === 'down' ? 'lower is better' : '', textOf(note)].filter(Boolean).join(' · ');
  const link = isSafeHref(href);
  return el(
    link ? 'a' : 'span',
    [
      ['class', ['dodd-metric', link && 'dodd-focus', className].filter(Boolean).join(' ')], ['data-layout', line ? 'line' : 'card'], ['data-tone', tone], ['data-state', state],
      ...(link ? ([['href', href]] as const) : []),
    ],
    [
      el('span', [['data-part', 'label']], textOf(label) || NO_TEXT),
      el('span', [['data-part', 'figure']], [
        ...(loading ? [] : [el('span', [['data-part', 'value']], known ? String(value) : '–')]),
        ...trend,
        ...(words ? [el('span', [['data-part', 'state']], words)] : []),
      ]),
      ...(!room ? [] : known ? [sparklineTree({ values: history, tone: stale ? 'muted' : tone })] : [el('span', [['class', 'dodd-sparkline']], [])]),
      ...(below ? [el('span', [['data-part', 'note']], below)] : []),
    ],
  );
}

/** The metric as plain HTML for the View Kit; pair it with metric.css, sparkline.css and focus.css. */
export function metricHtml(options: MetricOptions): string {
  return toHtml(metricTree(options));
}
