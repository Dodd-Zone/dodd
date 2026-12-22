import { copyLive, copyResult, type CopyState } from '../copy/tree.ts';
import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import { glyphTree } from '../status/glyphs.ts';
import { tipTree } from '../tooltip/tip.ts';
import { shortenPath } from './shorten.ts';

export interface PathOptions {
  /** The full path of a file or folder. It is the accessible name, the tooltip and what is copied. */
  path: string;
  /** False: the path is text, with no press. */
  copy?: boolean;
  /** The file or folder is not there. */
  missing?: boolean;
  state?: CopyState;
  className?: string;
}

/** Parts: control, full, text, lead, head, tail, missing, icon, result, tip, live. */
export function pathTree({ path, copy = true, missing = false, state = 'idle', className }: PathOptions): El {
  if (!path.trim()) throw new Error('a path cannot be empty');
  const shown = shortenPath(path);
  const inside = [
    // Assistive technology reads the full path; the eye gets its end.
    el('span', [['data-part', 'full']], path),
    el('span', [['data-part', 'text'], ['aria-hidden', 'true']], (['lead', 'head', 'tail'] as const).filter((p) => shown[p]).map((p) => el('span', [['data-part', p]], shown[p]))),
    ...(missing ? [el('span', [['data-part', 'missing']], [glyphTree('late'), el('span', [], 'Missing')])] : []),
  ];
  const control = copy
    ? el('button', [['type', 'button'], ['class', 'dodd-focus'], ['data-part', 'control'], ['aria-description', 'Copies the path'], ['data-copy', path]], [
        ...inside,
        state === 'idle' ? el('span', [['data-part', 'icon'], ['aria-hidden', 'true']], [iconTree('copy')]) : copyResult(state),
      ])
    : // Focusable without a role: keyboard focus is the only way to its tooltip without a pointer.
      el('span', [['class', 'dodd-focus'], ['data-part', 'control'], ['tabindex', '0']], inside);
  return el(
    'span',
    [['class', className ? `dodd-path ${className}` : 'dodd-path'], ['data-state', state], ...(missing ? ([['data-missing', 'true']] as const) : [])],
    [control, tipTree(path, { mono: true }), ...(copy ? [copyLive(state)] : [])],
  );
}

/** The path as plain HTML for the View Kit; pair it with path.css, copy.css and tooltip.css. Its press is the host's to handle. */
export function pathHtml(options: PathOptions): string {
  return toHtml(pathTree(options));
}
