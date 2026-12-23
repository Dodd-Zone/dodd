import { copyLive, copyResult, type CopyState } from '../copy/tree.ts';
import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import { glyphTree } from '../status/glyphs.ts';
import { visible } from '../text.ts';
import { tipTree } from '../tooltip/tip.ts';
import { RIGHT_TO_LEFT, shortenPath } from './shorten.ts';

export interface PathOptions {
  /** The full path of a file or folder. It is the accessible name, the tooltip and, to the letter, what is copied. A blank one is shown as "No path". */
  path: string;
  /** False: the path is text, with no press. */
  copy?: boolean;
  /** The file or folder is not there. */
  missing?: boolean;
  state?: CopyState;
  className?: string;
}

export const isBlankPath = (path: string): boolean => !path.trim();

/** Text as it is shown. Beside a right-to-left name each part is isolated, or the parts would change places. */
function shownText(text: string): El[] | string {
  const seen = visible(text);
  if (!RIGHT_TO_LEFT.test(seen)) return seen;
  return seen.split(/([\\/]+)/).filter(Boolean).map((part) => (/^[\\/]/.test(part) ? el('span', [], part) : el('bdi', [['dir', 'ltr']], part)));
}

/** Parts: control, full, text, lead, head, tail, missing, icon, result, tip, live; none for a blank path. */
export function pathTree({ path, copy = true, missing = false, state = 'idle', className }: PathOptions): El {
  const rootClass = className ? `dodd-path ${className}` : 'dodd-path';
  if (isBlankPath(path)) return el('span', [['class', rootClass]], [el('span', [['data-part', 'none']], 'No path')]);
  const shown = shortenPath(path);
  const inside = [
    // Assistive technology reads the full path; the eye gets its end.
    el('span', [['data-part', 'full']], visible(path)),
    el('span', [['data-part', 'text'], ['aria-hidden', 'true']], (['lead', 'head', 'tail'] as const).filter((p) => shown[p]).map((p) => el('span', [['data-part', p]], shownText(shown[p])))),
    ...(missing ? [el('span', [['data-part', 'missing']], [glyphTree('late'), el('span', [], 'Missing')])] : []),
  ];
  const control = copy
    ? el('button', [['type', 'button'], ['class', 'dodd-focus'], ['data-part', 'control'], ['aria-description', 'Copies the path'], ['data-copy', path]], [
        ...inside,
        // The icon keeps its place under the words, so the line keeps its size.
        el('span', [['data-part', 'icon'], ['aria-hidden', 'true']], [iconTree('copy')]),
        ...(state === 'idle' ? [] : [copyResult(state)]),
      ])
    : // Focusable without a role: keyboard focus is the only way to its tooltip without a pointer.
      el('span', [['class', 'dodd-focus'], ['data-part', 'control'], ['tabindex', '0']], inside);
  return el(
    'span',
    [['class', rootClass], ['data-state', state], ...(missing ? ([['data-missing', 'true']] as const) : [])],
    [control, tipTree(shownText(path), { mono: true }), ...(copy ? [copyLive(state)] : [])],
  );
}

/** The path as plain HTML for the View Kit; pair it with path.css, copy.css and tooltip.css. Its press is the host's to handle. */
export function pathHtml(options: PathOptions): string {
  return toHtml(pathTree(options));
}
