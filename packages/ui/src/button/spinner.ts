import { el, type El } from '../markup.ts';

/** Three quarters of a ring that turns while something is busy (button.css). Decorative: words say what is happening. */
export const spinnerTree: El = el(
  'svg',
  [
    ['class', 'dodd-spinner'], ['width', '14'], ['height', '14'], ['viewBox', '0 0 14 14'], ['fill', 'none'],
    ['stroke', 'currentColor'], ['stroke-width', '2'], ['aria-hidden', 'true'], ['focusable', 'false'],
  ],
  [el('circle', [['cx', '7'], ['cy', '7'], ['r', '6'], ['stroke-dasharray', '28.3 9.4']])],
);
