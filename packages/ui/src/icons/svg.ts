import { el, toHtml, type Attrs, type El } from '../markup.ts';
import { iconNodes, type IconName } from './data.generated.ts';

export { iconNodes, tablerVersion, type IconName, type IconNode } from './data.generated.ts';
export const ICON_SIZES = [16, 20] as const;
export type IconSize = (typeof ICON_SIZES)[number];

/** The drawing grid; the stroke is 1.5 CSS px at every size (D36). */
const GRID = 24;
export const STROKE_PX = 1.5;

/** Stroke width in grid units that renders as 1.5 CSS px at `size`: 2.25 at 16, 1.8 at 20. */
export function strokeWidthFor(size: IconSize): string {
  return String(Math.round(((STROKE_PX * GRID) / size) * 1000) / 1000);
}

export function isIconName(name: string): name is IconName {
  return Object.hasOwn(iconNodes, name);
}

export interface IconOptions {
  size?: IconSize;
  /** Accessible name. Without it the icon is decorative and hidden from assistive technology. */
  label?: string;
  className?: string;
}

/** The icon's element tree: shared by the React `Icon` and `iconSvg`. */
export function iconTree(name: IconName, { size = 16, label, className }: IconOptions = {}): El {
  const nodes = iconNodes[name];
  if (!nodes) throw new Error(`unknown icon: ${String(name)}`);
  const attrs: Attrs = [
    ...(className ? ([['class', className]] as const) : []),
    ['width', String(size)],
    ['height', String(size)],
    ['viewBox', `0 0 ${GRID} ${GRID}`],
    ['fill', 'none'],
    ['stroke', 'currentColor'],
    ['stroke-width', strokeWidthFor(size)],
    ['stroke-linecap', 'round'],
    ['stroke-linejoin', 'round'],
    ...(label ? ([['role', 'img'], ['aria-label', label]] as const) : ([['aria-hidden', 'true']] as const)),
    ['focusable', 'false'],
  ];
  return el('svg', attrs, nodes.map(([tag, a]) => el(tag, Object.entries(a))));
}

/** The icon as an inline SVG string, for the View Kit and any plain HTML. No network, no script. */
export function iconSvg(name: IconName, options?: IconOptions): string {
  return toHtml(iconTree(name, options));
}
