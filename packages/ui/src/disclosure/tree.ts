import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import { progressTree, type ProgressOptions } from '../progress/tree.ts';
import type { Plain } from '../row/tree.ts';
import { NO_TEXT, textOf, textOr } from '../text.ts';

/** `box` stands alone, `group` leads the rows of a list, `section` is the second level inside a group. */
export const DISCLOSURE_VARIANTS = ['box', 'group', 'section'] as const;
export type DisclosureVariant = (typeof DISCLOSURE_VARIANTS)[number];

/** `N` is what the end of the header may hold: any React node in React, `Plain` in the plain form. */
export interface DisclosureOptions<N = Plain> {
  /** Names the fold. A blank one is "Details". */
  label: string | number | null | undefined;
  /** How many are inside. `null` is a count that could not be read: "–", never 0. */
  count?: number | null;
  /** More may be inside than `count` says, because something could not be read: "2+". */
  atLeast?: boolean;
  /** A few words at the end of the header: "r4 · 2 files". No control: the whole header is one already. */
  detail?: N;
  /** The label is a code, such as a project's key. */
  mono?: boolean;
  /** What stands in it needs the owner: a larger label, and the count as a Count badge. Also needs count-badge.css. */
  urgent?: boolean;
  variant?: DisclosureVariant;
  /** Makes the label a heading of this level, so that a screen reader can jump to it. */
  level?: 2 | 3 | 4 | 5 | 6;
  className?: string;
}

/** A `<details>`, so the plain form folds without a script. Parts: header, chevron, label, detail, content. */
export function disclosureTree({ label, count, atLeast = false, detail, mono = false, urgent = false, variant = 'box', level, className }: DisclosureOptions, content: readonly El[], open: boolean): El {
  if (!DISCLOSURE_VARIANTS.includes(variant)) throw new Error(`unknown disclosure variant: ${String(variant)}`);
  if (level !== undefined && ![2, 3, 4, 5, 6].includes(level)) throw new Error(`unknown heading level: ${String(level)}`);
  const known = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
  const number = `${known ? count : NO_TEXT}${known && atLeast ? '+' : ''}`;
  const name = textOr(label, 'Details');
  const end = typeof detail === 'object' && detail !== null ? [detail] : textOf(detail);
  return el('details', [['class', className ? `dodd-disclosure ${className}` : 'dodd-disclosure'], ['data-variant', variant], ...(urgent ? [['data-urgent', ''] as const] : []), ...(open ? [['open', ''] as const] : [])], [
    el('summary', [['class', 'dodd-focus'], ['data-part', 'header']], [
      el('span', [['data-part', 'chevron'], ['aria-hidden', 'true']], [iconTree('chevron-right')]),
      el(level ? `h${level}` : 'span', [['data-part', 'label'], ...(mono ? [['data-mono', ''] as const] : [])], [
        el('span', [['dir', 'auto']], name),
        ...(count === undefined ? [] : urgent && known ? (count ? [el('span', [], ' '), el('span', [['class', 'dodd-count-badge']], number)] : []) : [el('span', [], ` · ${number}`)]),
      ]),
      ...(end.length ? [el('span', [['data-part', 'detail']], end)] : []),
    ]),
    el('div', [['data-part', 'content']], content),
  ]);
}

export interface GroupHeaderOptions<N = Plain> extends Omit<DisclosureOptions<N>, 'variant' | 'detail'> {
  /** How far the work of the group is; the total also counts what the list does not show. */
  progress?: Omit<ProgressOptions, 'label' | 'figure' | 'href' | 'showLabel' | 'legend' | 'className'> | null;
  /** In place of the progress: "read 4 min ago". */
  note?: string | null;
  /** The note needs attention, as "read in part" does: amber. */
  warns?: boolean;
  /** Second level inside another group. */
  nested?: boolean;
}

/** The disclosure options of a group header: progress or a note stands at its end. */
export function groupParts<N>({ progress, note, warns = false, nested = false, ...rest }: GroupHeaderOptions<N>): { options: Omit<DisclosureOptions<N>, 'detail'>; detail: Plain; unfinished: boolean } {
  const words = textOf(note);
  return {
    options: { ...rest, variant: nested ? 'section' : 'group' },
    detail: progress ? progressTree({ ...progress, label: 'Progress', figure: 'of' }) : words ? el('span', warns ? [['data-tone', 'attention']] : [], words) : undefined,
    // Finished work starts folded. Unknown progress counts as unfinished.
    unfinished: !(progress && typeof progress.total === 'number' && progress.done === progress.total),
  };
}

/** A fold as plain HTML for the View Kit; `content` is HTML the host has escaped. Pair it with disclosure.css and focus.css. */
export function disclosureHtml({ content, open = false, ...options }: DisclosureOptions & { content: string; open?: boolean }): string {
  return around(disclosureTree(options, [], open), content);
}

/** A group header with its rows as plain HTML; pair it with disclosure.css, progress.css, focus.css and what the rows need. */
export function groupHeaderHtml({ content, open, ...group }: GroupHeaderOptions & { content: string; open?: boolean }): string {
  const { options, detail, unfinished } = groupParts(group);
  return around(disclosureTree({ ...options, detail }, [], open ?? unfinished), content);
}

const END = '</div></details>';
const around = (tree: El, content: string) => `${toHtml(tree).slice(0, -END.length)}${content}${END}`;
