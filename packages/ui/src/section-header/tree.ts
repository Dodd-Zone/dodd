import { el, toHtml, type Attrs, type El } from '../markup.ts';
import type { Plain } from '../row/tree.ts';
import { NO_TEXT, textOf, textOr } from '../text.ts';
import { isSafeHref } from '../text-link/tree.ts';

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** `N` is what may stand at the end: any React node in React, `Plain` in the plain form. */
export interface SectionHeaderOptions<N = Plain> {
  /** A blank one is "Untitled". */
  title: string | null | undefined;
  /** The level of the title as a heading: 3 in a side panel, 2 on a page. */
  level?: HeadingLevel;
  /** The page that shows all of the section, for a title that is a link. */
  href?: string | null;
  /** How many records the section has. `null` is a count that could not be read: "–", never 0. */
  count?: number | string | null;
  /** One thing at the end: a Text link ("All missions"), a quiet Button ("Edit"), or a few words ("2 of 5"). */
  action?: N;
  className?: string;
}

/** `h1` to `h6`; any other level is a mistake of the host. */
export function headingTag(level: HeadingLevel): `h${HeadingLevel}` {
  if (![1, 2, 3, 4, 5, 6].includes(level)) throw new Error(`unknown heading level: ${String(level)}`);
  return `h${level}`;
}

/** Parts: title, name, count, action. `titleId` lets the section around it take its name from the title. */
export function sectionHeaderTree({ title, level = 3, href, count, action, className }: SectionHeaderOptions, titleId?: string): El {
  const name = textOr(title, 'Untitled');
  const link = isSafeHref(href) && href !== '';
  const words: Attrs = [['data-part', 'name'], ['dir', 'auto']];
  const end = typeof action === 'object' && action !== null ? [action] : textOf(action);
  return el('div', [['class', className ? `dodd-section-header ${className}` : 'dodd-section-header']], [
    el(headingTag(level), [['data-part', 'title'], ...(titleId ? [['id', titleId] as const] : [])], [
      link ? el('a', [...words, ['class', 'dodd-focus'], ['href', href]], name) : el('span', words, name),
    ]),
    ...(count === undefined ? [] : [el('span', [['data-part', 'count']], textOf(count) || NO_TEXT)]),
    ...(end.length ? [el('div', [['data-part', 'action']], end)] : []),
  ]);
}

/** A section header as plain HTML for the View Kit; pair it with section-header.css, focus.css and the CSS of its action. */
export const sectionHeaderHtml = (options: SectionHeaderOptions): string => toHtml(sectionHeaderTree(options));
