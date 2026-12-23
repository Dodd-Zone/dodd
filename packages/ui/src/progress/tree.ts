import { el, toHtml, type El } from '../markup.ts';
import { glyphTree, STATUS_LABEL } from '../status/glyphs.ts';
import { NO_TEXT, textOf } from '../text.ts';
import { isSafeHref } from '../text-link/tree.ts';

/** The states a bar shows, in the order it shows them; the rest is still to do. */
const STATES = ['done', 'running', 'waiting', 'blocked'] as const;
const FIGURES = ['fraction', 'percent', 'of'] as const;

/** A count left out is 0. When one that is given can't be read, or they exceed the total, the whole bar is unavailable. */
export interface ProgressOptions extends Partial<Record<(typeof STATES)[number], number | null>> {
  /** What is counted: "Checkpoints", or the name of a stream. */
  label: string;
  /** All of them, the ones to do included. Missing or unreadable: "–". */
  total: number | null | undefined;
  /** Shows the label before the bar; it is always read out. */
  showLabel?: boolean;
  /** The number beside the bar: "5/8", "62%" or, with `of`, "5 of 8". */
  figure?: (typeof FIGURES)[number];
  /** Says under the bar how many are in each state. */
  legend?: boolean;
  /** Makes the whole bar one link. Leave it out in a list whose rows are links already. */
  href?: string | null;
  className?: string;
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

/** The counts as they can be read, and the parts of the bar in its order. */
function counted({ total, ...counts }: Pick<ProgressOptions, 'total' | (typeof STATES)[number]>) {
  const given = STATES.map((state) => (counts[state] === undefined ? 0 : counts[state])).filter(isCount);
  const begun = given.reduce((sum, n) => sum + n, 0);
  const known = isCount(total) && given.length === STATES.length && begun <= total;
  const all = known ? total : 0;
  const done = known ? given[0] : 0;
  const shown = known ? [...STATES.map((state, i) => ({ state, count: given[i] })), { state: 'todo' as const, count: all - begun }].filter((p) => p.count > 0) : [];
  return { known, all, done, shown };
}

/** The counts with their words, in the order of the bar: "70 done · 12 running · 3 waiting · 247 to do". */
export function progressCounts(options: ProgressOptions): string {
  const { known, shown } = counted(options);
  if (!known) return 'Progress unavailable';
  return shown.map((p) => `${p.count} ${STATUS_LABEL[p.state].toLowerCase()}`).join(' · ') || '0 to do';
}

/** Parts: label, bar, segment, figure, spoken (for assistive technology), legend, entry. */
export function progressTree({ label, total, showLabel = false, figure = 'fraction', legend = false, href, className, ...counts }: ProgressOptions): El {
  if (!FIGURES.includes(figure)) throw new Error(`unknown progress figure: ${String(figure)}`);
  const { known, all, done, shown } = counted({ total, ...counts });
  const name = textOf(label) || NO_TEXT;
  // Rounded down: 199 of 200 is not 100%.
  const text = !known || (figure === 'percent' && all === 0) ? '–' : figure === 'percent' ? `${Math.floor((100 * done) / all)}%` : figure === 'of' ? `${done} of ${all}` : `${done}/${all}`;
  const others = shown.filter((p) => p.state !== 'done').map((p) => `, ${p.count} ${STATUS_LABEL[p.state].toLowerCase()}`);
  const link = isSafeHref(href);
  return el(
    link ? 'a' : 'span',
    [['class', ['dodd-progress', link && 'dodd-focus', className].filter(Boolean).join(' ')], ...(link ? ([['href', href]] as const) : [])],
    [
      ...(showLabel ? [el('span', [['data-part', 'label'], ['aria-hidden', 'true']], name)] : []),
      el('span', [['data-part', 'bar'], ['aria-hidden', 'true']], (shown.length ? shown : [{ state: 'todo' as const, count: 1 }]).map((p) =>
        el('span', [['data-part', 'segment'], ['data-state', p.state], ['style', `flex-grow:${p.count}`]]))),
      el('span', [['data-part', 'figure'], ['aria-hidden', 'true']], text),
      el('span', [['data-part', 'spoken']], `${name}: ${known ? `${done} of ${all} done${others.join('')}` : 'progress unavailable'}`),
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
