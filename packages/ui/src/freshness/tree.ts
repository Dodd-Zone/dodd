import { spinnerTree } from '../button/spinner.ts';
import { el, toHtml, type El } from '../markup.ts';
import { glyphTree } from '../status/glyphs.ts';
import { timeTree } from '../time/tree.ts';
import { minutesSince, timeWords, type TimeInput } from '../time/words.ts';

export interface FreshnessOptions extends Omit<TimeInput, 'value' | 'format'> {
  /** The moment of the last refresh that worked. One that failed does not change it. */
  updatedAt: TimeInput['value'];
  /** From this many minutes on it is stale. Left out, it never is. */
  staleAfter?: number;
  /** A refresh is running. */
  refreshing?: boolean;
  /** False inside a link or a button, as for Time. */
  exact?: boolean;
  className?: string;
}

/** `time` is the place of the React component; without it the time is drawn plain. Parts: glyph, text. */
export function freshnessTree({ updatedAt, now, timeZone, staleAfter, refreshing = false, exact, className }: FreshnessOptions, time?: El): El {
  const age = minutesSince(updatedAt, now);
  const input = { value: updatedAt, now, timeZone, format: 'ago' } as const;
  // A limit that is no number counts as passed.
  const state = age === undefined || !timeWords(input) ? 'unknown' : staleAfter === undefined || age < staleAfter ? 'fresh' : 'stale';
  const said = (first: string): El[] => (state === 'unknown'
    ? [el('span', [], `${first}pdate time unknown`)]
    : [el('span', [], `${first}pdated `), time ?? timeTree({ ...input, exact }), ...(state === 'stale' ? [el('span', [], ' · stale')] : [])]);
  const glyph = refreshing ? [spinnerTree] : state === 'stale' ? [glyphTree('late')] : state === 'unknown' ? '?' : undefined;
  return el('span', [['class', className ? `dodd-freshness ${className}` : 'dodd-freshness'], ['data-state', state], ...(refreshing ? [['data-refreshing', ''] as const] : [])], [
    ...(glyph ? [el('span', [['data-part', 'glyph'], ['aria-hidden', 'true']], glyph)] : []),
    // A refresh that hangs must not hide that the data is old.
    el('span', [['data-part', 'text']], !refreshing ? said('U') : [el('span', [], state === 'fresh' ? 'Refreshing…' : 'Refreshing… · '), ...(state === 'fresh' ? [] : said('u'))]),
  ]);
}

/** The line as plain HTML for the View Kit; pair it with freshness.css, time.css, tooltip.css, focus.css and button.css (the spinner). */
export function freshnessHtml(options: FreshnessOptions): string {
  return toHtml(freshnessTree(options));
}
