import { el, toHtml, type El } from '../markup.ts';
import { tipTree } from '../tooltip/tip.ts';
import { timeWords, type TimeInput } from './words.ts';

export interface TimeOptions extends TimeInput {
  /**
   * False inside a link or a button, which cannot hold another control: only the text and `datetime` are drawn. `'row'` draws the same
   * and a tip with the exact time, which `Time` shows from the row around it.
   */
  exact?: boolean | 'row';
  className?: string;
}

/**
 * The text is a control that shows the exact time, so a keyboard and a finger reach it as well as a pointer. When the
 * text already is the exact time there is nothing to show, and no control or tip. Parts: control, text, exact, tip.
 */
export function timeTree({ exact = true, className, ...input }: TimeOptions): El {
  const words = timeWords(input);
  const root = (tone: string, children: El[]) => el('span', [['class', className ? `dodd-time ${className}` : 'dodd-time'], ['data-tone', tone]], children);
  if (!words) {
    return root('muted', [el('span', [['data-part', 'text'], ['aria-hidden', 'true']], '–'), el('span', [['data-part', 'exact']], 'Time unknown')]);
  }
  // React writes this attribute as `dateTime`; HTML does not mind the case, and both forms stay the same.
  const time = el('time', [['data-part', 'text'], ['dateTime', words.dateTime]], words.text);
  if (!exact || words.exact === words.text) return root(words.tone, [time]);
  if (exact === 'row') return root(words.tone, [time, tipTree(words.exact, { mono: true })]);
  return root(words.tone, [
    el('button', [['type', 'button'], ['class', 'dodd-focus'], ['data-part', 'control']], [time, el('span', [['data-part', 'exact']], ` (${words.exact})`)]),
    tipTree(words.exact, { mono: true }),
  ]);
}

/** The time as plain HTML for the View Kit; pair it with time.css, tooltip.css and focus.css. */
export function timeHtml(options: TimeOptions): string {
  // No script shows the tip of a row here.
  return toHtml(timeTree(options.exact === 'row' ? { ...options, exact: false } : options));
}
