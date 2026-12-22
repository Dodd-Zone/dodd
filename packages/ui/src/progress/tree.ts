import { el, toHtml, type El } from '../markup.ts';
import { glyphTree, STATUS_LABEL } from '../status/glyphs.ts';
import { isSafeHref } from '../text-link/tree.ts';

/** The states a bar shows, in the order it shows them; the rest is still to do. */
const STATES = ['done', 'running', 'waiting', 'blocked'] as const;

export interface ProgressOptions extends Partial<Record<(typeof STATES)[number], number>> {
  /** What is counted: "Checkpoints", or the name of a stream. */
  label: string;
  /** All of them, the ones to do included. Missing or unreadable: "–". */
  total: number | null | undefined;
  /** Shows the label before the bar; it is always read out. */
  showLabel?: boolean;
  /** The number beside the bar: "5/8" or "62%". */
  figure?: 'fraction' | 'percent';
  /** Says under the bar how many are in each state. */
  legend?: boolean;
  /** Makes the whole bar one link. Leave it out in a list whose rows are links already. */
  href?: string;
  className?: string;
}

const whole = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** Parts: label, bar, segment, figure, spoken (for assistive technology), legend, entry. */
export function progressTree({ label, total, showLabel = false, figure = 'fraction', legend = false, href, className, ...counts }: ProgressOptions): El {
  const known = typeof total === 'number' && Number.isFinite(total) && total >= 0;
  const parts: { state: (typeof STATES)[number] | 'todo'; count: number }[] = known ? STATES.map((state) => ({ state, count: whole(counts[state]) })) : [];
  const begun = parts.reduce((n, p) => n + p.count, 0);
  const all = Math.max(whole(total), begun);
  parts.push({ state: 'todo', count: all - begun });
  const shown = parts.filter((p) => p.count > 0);
  const done = known ? parts[0].count : 0;
  // Rounded down: 199 of 200 is not 100%.
  const text = !known || (figure === 'percent' && all === 0) ? '–' : figure === 'percent' ? `${Math.floor((100 * done) / all)}%` : `${done}/${all}`;
  const others = shown.filter((p) => p.state !== 'done').map((p) => `, ${p.count} ${STATUS_LABEL[p.state].toLowerCase()}`);
  const link = href !== undefined && isSafeHref(href);
  return el(
    link ? 'a' : 'span',
    [['class', ['dodd-progress', link && 'dodd-focus', className].filter(Boolean).join(' ')], ...(link ? ([['href', href]] as const) : [])],
    [
      ...(showLabel ? [el('span', [['data-part', 'label'], ['aria-hidden', 'true']], label)] : []),
      el('span', [['data-part', 'bar'], ['aria-hidden', 'true']], (shown.length ? shown : [{ state: 'todo', count: 1 }]).map((p) =>
        el('span', [['data-part', 'segment'], ['data-state', p.state], ['style', `flex-grow:${p.count}`]]))),
      el('span', [['data-part', 'figure'], ['aria-hidden', 'true']], text),
      el('span', [['data-part', 'spoken']], `${label}: ${known ? `${done} of ${all} done${others.join('')}` : 'progress unavailable'}`),
      ...(legend && shown.length
        ? [el('span', [['data-part', 'legend'], ['aria-hidden', 'true']], shown.map((p) =>
            el('span', [['data-part', 'entry'], ['data-state', p.state]], [glyphTree(p.state), el('span', [], `${STATUS_LABEL[p.state]} ${p.count}`)])))]
        : []),
    ],
  );
}

/** The bar as plain HTML for the View Kit; pair it with progress.css and focus.css. */
export function progressHtml(options: ProgressOptions): string {
  return toHtml(progressTree(options));
}
