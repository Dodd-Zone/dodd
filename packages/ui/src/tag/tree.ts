import { el, toHtml, type El } from '../markup.ts';
import { NO_TEXT, textOf } from '../text.ts';

/** `runner` and `priority` are codes, so they are set in mono; the others are words. */
export const TAG_KINDS = ['label', 'kind', 'source', 'runner', 'priority'] as const;
export type TagKind = (typeof TAG_KINDS)[number];

export interface TagOptions {
  /** Missing: "–". */
  label: string | number | null | undefined;
  kind?: TagKind;
  /** A few words after the tag, such as "spends tokens" beside an agent runner. */
  note?: string | number | null;
  className?: string;
}

/** Parts: label, note. */
export function tagTree({ label, kind = 'label', note, className }: TagOptions): El {
  if (!TAG_KINDS.includes(kind)) throw new Error(`unknown tag kind: ${String(kind)}`);
  return el('span', [['class', className ? `dodd-tag ${className}` : 'dodd-tag'], ['data-kind', kind]], [
    el('span', [['data-part', 'label']], textOf(label) || NO_TEXT),
    ...(textOf(note) ? [el('span', [['data-part', 'note']], textOf(note))] : []),
  ]);
}

/** The tag as plain HTML for the View Kit; pair it with tag.css. */
export function tagHtml(options: TagOptions): string {
  return toHtml(tagTree(options));
}
