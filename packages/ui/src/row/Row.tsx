import type { ComponentPropsWithRef, ElementType, ReactElement, ReactNode } from 'react';
import { Icon } from '../icons/Icon.tsx';
import { progressCounts } from '../progress/tree.ts';
import { slot, toReact } from '../react.ts';
import { textOf } from '../text.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { TextTip } from '../tooltip/row-tip.tsx';
import { rowListTree, rowTree, type Plain, type RowListOptions, type RowOptions } from './tree.ts';

export interface RowProps extends RowOptions<ReactNode> {
  /** The host's router link, for the title and the progress. */
  as?: ElementType;
  /** More props for the link of the title: a `ref` to give focus back to it, `onClick`, `prefetch`. */
  linkProps?: Omit<ComponentPropsWithRef<'a'>, 'href' | 'children'> & Record<string, unknown>;
}

/**
 * Row: one record in a list. The whole row opens it; every control in a slot is a target of its own, because it stands beside the link.
 * Goes into a RowList. Style it with `row.css`, `key.css`, `status.css`, `progress.css`, `tooltip.css` and `focus.css`.
 */
export function Row({ as, linkProps, lead, tags, note, meta, actions, ...options }: RowProps): ReactElement {
  const slots: Record<string, ReactNode> = {};
  const hold = (name: string, node: ReactNode): Plain => {
    if (typeof node === 'string' || typeof node === 'number' || node === undefined) return node;
    if (node === null || typeof node === 'boolean') return null;
    slots[name] = node;
    return slot(name);
  };
  const { className, ...link } = linkProps ?? {};
  if (options.progress) slots['bar-tip'] = <TextTip text={progressCounts(options.progress)} />;
  const tree = rowTree(
    { ...options, lead: hold('lead', lead), tags: hold('tags', tags), note: hold('note', note), meta: meta?.map((cell, i) => hold(`cell-${i}`, cell)), actions: hold('actions', actions) },
    slot('bar-tip'),
  );
  return toReact(tree, { link: as, slots, parts: { title: { ...link, ...(className ? { className: `dodd-focus ${className}` } : undefined) } } });
}

export interface RowListProps extends RowListOptions {
  /** Rows. */
  children: ReactNode;
}

/** Row list: rows of one kind, with their columns in line. */
export function RowList({ children, ...options }: RowListProps): ReactElement {
  return toReact(rowListTree(options, [slot('rows')]), { slots: { rows: children } });
}

export interface RowFactProps {
  /** "9 open", "2 waiting". */
  text: string | number | null | undefined;
  /** The page that shows exactly this, built by the host. */
  href?: string | null;
  /** `attention` needs the owner: amber. `warning` is something that is wrong, but no status: amber with the triangle. `quiet` is nothing to look at. */
  tone?: 'normal' | 'attention' | 'warning' | 'quiet';
  /** What the words leave open: "At least 2: Questions can't be read". For assistive technology it stands behind them, for the mouse in a tip. */
  why?: string | null;
  as?: ElementType;
}

/** Row fact: a few words of metadata, with a link of their own if they have one. */
export function RowFact({ text, href, tone = 'normal', why, as: Link = 'a' }: RowFactProps): ReactElement | null {
  const words = textOf(text);
  if (!words) return null;
  const mark = tone === 'warning' && <Icon name="alert-triangle" />;
  const reason = textOf(why);
  const more = reason && <span data-part="why">{` (${reason})`}</span>;
  const fact = !href || !isSafeHref(href)
    ? <span data-part="fact" data-tone={tone}>{mark}{words}{more}</span>
    : <Link data-part="fact" data-tone={tone} className="dodd-focus" href={href}>{mark}{words}{more}</Link>;
  return reason ? <>{fact}<TextTip text={reason} /></> : fact;
}
