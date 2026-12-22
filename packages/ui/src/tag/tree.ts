import { el, toHtml, type El } from '../markup.ts';

/** `runner` and `priority` are codes, so they are set in mono; the others are words. */
export const TAG_KINDS = ['label', 'kind', 'source', 'runner', 'priority'] as const;
export type TagKind = (typeof TAG_KINDS)[number];

export interface TagOptions {
  label: string;
  kind?: TagKind;
  /** A few words after the tag, such as "spends tokens" beside an agent runner. */
  note?: string;
  className?: string;
}

/** Parts: label, note. */
export function tagTree({ label, kind = 'label', note, className }: TagOptions): El {
  if (!TAG_KINDS.includes(kind)) throw new Error(`unknown tag kind: ${String(kind)}`);
  return el('span', [['class', className ? `dodd-tag ${className}` : 'dodd-tag'], ['data-kind', kind]], [
    el('span', [['data-part', 'label']], label.trim()),
    ...(note?.trim() ? [el('span', [['data-part', 'note']], note.trim())] : []),
  ]);
}

/** The tag as plain HTML for the View Kit; pair it with tag.css. */
export function tagHtml(options: TagOptions): string {
  return toHtml(tagTree(options));
}
