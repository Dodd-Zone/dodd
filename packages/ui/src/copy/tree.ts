import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import { glyphTree } from '../status/glyphs.ts';
import { tipTree } from '../tooltip/tip.ts';

export const COPY_STATES = ['idle', 'copied', 'failed'] as const;
export type CopyState = (typeof COPY_STATES)[number];
export type CopyResult = Exclude<CopyState, 'idle'>;

/** What a press did, in words. A failure is said as loudly as a success. */
const WORDS: Record<CopyState, string> = { idle: '', copied: 'Copied', failed: 'Copy failed' };

/** The result in words, over the end of a Path. Hidden from assistive technology, which hears it from the live region. */
export function copyResult(state: CopyResult): El {
  return el('span', [['class', 'dodd-copy-result'], ['data-part', 'result'], ['data-result', state], ['aria-hidden', 'true']], [
    ...(state === 'copied' ? [glyphTree('done')] : []),
    el('span', [], WORDS[state]),
  ]);
}

/** Always present, so a change of its text is announced; it sits outside the button, whose content is not live. */
export function copyLive(state: CopyState): El {
  return el('span', [['class', 'dodd-copy-hidden'], ['data-part', 'live'], ['role', 'status']], WORDS[state]);
}

export interface CopyButtonOptions {
  /** The whole value that is copied. */
  value: string;
  /** The button's name and tooltip: "Copy path". */
  label?: string;
  /** Shows words beside the icon, in place of a tooltip, which a phone does not have: the label, or a short form of it ("Copy"). */
  words?: boolean | string;
  state?: CopyState;
  /** Plain form only: the box with the words ends at the button's right edge, for a button at the right end of its place. */
  align?: 'end';
  className?: string;
}

/**
 * Parts: control, label, words, glyph, result, tip, live. The button keeps its size: the words stand in a box under it, in the place of the tooltip.
 * There is no tip while they stand, so none can be taken as shown and use up an Escape. The value is in `data-copy`, where a plain host's script reads it.
 */
export function copyButtonTree({ value, label = 'Copy', words = false, state = 'idle', align, className }: CopyButtonOptions): El {
  const name = label.trim();
  if (!name) throw new Error('a copy button needs a label');
  const short = typeof words === 'string' ? words.trim() : '';
  // Who says what they see has to reach the button by it.
  if (!name.toLowerCase().includes(short.toLowerCase())) throw new Error(`the words of a copy button stand in its label: ${short}`);
  if (!COPY_STATES.includes(state)) throw new Error(`unknown copy state: ${String(state)}`);
  const marks = [...(align === 'end' ? [['data-align', 'end'] as const] : []), ...(words ? [['data-words', ''] as const] : [])];
  return el('span', [['class', className ? `dodd-copy ${className}` : 'dodd-copy'], ['data-state', state], ...marks], [
    el('button', [['type', 'button'], ['class', 'dodd-focus'], ['data-part', 'control'], ['data-copy', value]], [
      // The name is hidden text, so it stays the same while the result is shown.
      el('span', [...(words && !short ? [] : [['class', 'dodd-copy-hidden'] as const]), ['data-part', 'label']], name),
      ...(short ? [el('span', [['data-part', 'words'], ['aria-hidden', 'true']], short)] : []),
      state === 'idle' ? iconTree('copy') : el('span', [['data-part', 'glyph'], ['aria-hidden', 'true']], [glyphTree(state === 'copied' ? 'done' : 'failed')]),
    ]),
    ...(state !== 'idle' ? [el('span', [['class', 'dodd-tip'], ['data-part', 'result'], ['data-result', state], ['popover', 'manual'], ['aria-hidden', 'true']], WORDS[state])] : words ? [] : [tipTree(name)]),
    copyLive(state),
  ]);
}

/** The copy button as plain HTML for the View Kit; pair it with copy.css and tooltip.css. Its press is the host's to handle. */
export function copyButtonHtml(options: CopyButtonOptions): string {
  return toHtml(copyButtonTree(options));
}
