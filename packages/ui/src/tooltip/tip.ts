import { el, type El } from '../markup.ts';

/**
 * The tooltip box, placed right after the control it belongs to. It is hidden from assistive technology on
 * purpose: it repeats, for the eye, what the control's own name already says, so it is never the only copy.
 */
export function tipTree(text: string | readonly El[], { mono = false }: { mono?: boolean } = {}): El {
  return el(
    'span',
    [['class', 'dodd-tip'], ['data-part', 'tip'], ...(mono ? ([['data-mono', 'true']] as const) : []), ['popover', 'manual'], ['aria-hidden', 'true']],
    text,
  );
}
