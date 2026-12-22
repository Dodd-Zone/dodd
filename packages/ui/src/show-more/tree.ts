import { buttonTree } from '../button/tree.ts';
import { el, toHtml, type El } from '../markup.ts';
import { countOf } from '../text.ts';

export const SHOW_MORE_STATES = ['idle', 'loading', 'end'] as const;
export type ShowMoreState = (typeof SHOW_MORE_STATES)[number];

export interface ShowMoreOptions {
  /** `end`: every record is shown. */
  state?: ShowMoreState;
  /** How many the next press brings: "Show 50 more". Without it, "Show more". */
  count?: number | null;
  className?: string;
}

export const LOADING = 'Loading…';
export const moreWords = (count: unknown): string => (countOf(count) ? `Show ${countOf(count)} more` : 'Show more');

/** Parts: end. The button is the package's own. */
export function showMoreTree({ state = 'idle', className }: ShowMoreOptions, button: El): El {
  if (!SHOW_MORE_STATES.includes(state)) throw new Error(`unknown state of Show more: ${String(state)}`);
  const end = state === 'end';
  return el('div', [['class', className ? `dodd-show-more ${className}` : 'dodd-show-more'], ['data-state', state]], [
    ...(end ? [] : [button]),
    // Always there, so that the end is announced. It takes focus from the button it replaces.
    el('span', [['class', 'dodd-focus'], ['data-part', 'end'], ['role', 'status'], ...(end ? ([['tabindex', '-1']] as const) : [])], end ? "That's everything" : ''),
  ]);
}

/** Show more as plain HTML for the View Kit; the host's script loads the rows. Pair it with show-more.css, button.css and focus.css. */
export function showMoreHtml(options: ShowMoreOptions = {}): string {
  return toHtml(showMoreTree(options, buttonTree(moreWords(options.count), { busy: options.state === 'loading', busyLabel: LOADING })));
}
